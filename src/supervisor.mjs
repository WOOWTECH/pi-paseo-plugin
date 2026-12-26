import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import * as runtime from './runtime.mjs';
import {SUPERVISOR_STOP_TIMEOUT_MS} from './lifecycle-timeouts.mjs';
import {processIdentity, assertSafePath} from './state.mjs';
import { readRecord, writeRecord, withLock } from './onboarding.mjs';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// A supervisor keeps running the code it was started with. After an in-place upgrade (the same
// packageRoot) one recorded under another plugin version, or under none (0.1.23 and earlier), would
// still call its own activate() when the daemon exits, and start the release it shipped with.
const VERSION=(()=>{try{const version=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version;return typeof version==='string'?version:null;}catch{return null;}})();
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// The Pi SDK belongs to the host (Pi Web or the pi CLI) and is only a peer of this package: Pi 1.11's resource loader
// warns about a host-provided package listed in "dependencies". Only the Pi package lookup below needs it, so it is
// loaded on first use, and postinstall, status, health and diagnose run without any SDK. In order:
//  1. the SDK the extension hands over (startSupervisor's `sdk`): Pi's extension loader resolves the extension's own
//     import to the host's SDK, also when this package has none (a `pi install git:` or npm install);
//  2. a normal import (Native and the containers link the plugin's node_modules to Pi Web's; scripts/install.sh
//     installs the development copy);
//  3. host-sdk.mjs: PI_PASEO_SDK_ROOT, which a host sets for the supervisor it starts, then `npm root -g`. It is
//     loaded only after the import failed, because hosts load this module with a fixed dependency list.
const SDK='@earendil-works/pi-coding-agent';
const isSdk=sdk=>typeof sdk?.DefaultPackageManager==='function'&&typeof sdk?.SettingsManager?.create==='function';
let sdkLoad,sdkRoot;
function loadSdk() {
 sdkLoad??=import(SDK).then(sdk=>({sdk}),async error=>{
  if(error?.code!=='ERR_MODULE_NOT_FOUND'&&error?.code!=='MODULE_NOT_FOUND')throw error;
  const {importHostSdk}=await import('./host-sdk.mjs');
  return importHostSdk(error);
 }).then(({sdk,root})=>{sdkRoot=root;return sdk;}).catch(error=>{sdkLoad=undefined;throw error;});
 return sdkLoad;
}
// The supervisor is a separate Node process that resolves the SDK on its own. Hand it the root of the SDK this process
// loaded, so it uses the same host SDK when its own lookup finds none (a git or npm install has no SDK of its own).
async function supervisorEnv() {
 const sdk=await loadSdk();
 let root=sdkRoot;
 if(root===undefined&&typeof sdk.getPackageDir==='function') {
  const {sdkPackageRoot}=await import('./host-sdk.mjs');
  root=sdkPackageRoot(sdk.getPackageDir());
 }
 return root?{...process.env,PI_PASEO_SDK_ROOT:root}:process.env;
}
function alive(pid) {try{process.kill(pid,0);return true;}catch{return false;}}
function sameProcess(record) {
 if (!Number.isInteger(record.pid)||record.pid<=1||typeof record.packageRoot!=='string'||!path.isAbsolute(record.packageRoot)||!alive(record.pid)||!record.identity||processIdentity(record.pid)!==record.identity) return false;
 try {
  const args=fs.readFileSync('/proc/'+record.pid+'/cmdline','utf8').split('\0');
  return args.includes(path.join(record.packageRoot,'bin/cli.mjs'))&&args.includes('supervise');
 } catch{return process.platform!=='linux'&&record.packageRoot===root;}
}
/** Signals the supervisor that `record` names, if that process is still that supervisor, and waits for it to end.
 * True when it was one that had to be stopped. */
async function stopOwnedSupervisor(record,timeoutMs) {
 if(!sameProcess(record))return false;
 try {process.kill(record.pid,'SIGTERM');} catch(error) {if(error.code!=='ESRCH')throw error;}
 const deadline=Date.now()+timeoutMs;
 while(sameProcess(record)) {
  if(Date.now()>=deadline)throw new Error('Plugin supervisor is still stopping');
  await delay(Math.min(100,Math.max(1,deadline-Date.now())));
 }
 return true;
}
// How a supervisor's own stop of the daemon went. The host that signals it for a disable only waits for the process
// to end and cannot see an error thrown inside it, so a failed stop is written down (stopSupervisor reads it).
const stopFile=loc=>path.join(loc.stateDir,'supervisor-stop.json');
const safeCode=value=>/^[A-Z][A-Z0-9_]{0,63}$/.test(value||'')?value:null;
function recordStop(loc,outcome) {
 try {writeRecord(stopFile(loc),{pid:process.pid,at:new Date().toISOString(),...outcome});} catch { /* the stop is what counts, not its record */ }
}
async function stopDaemon(loc) {
 try {const result=await runtime.deactivate();recordStop(loc,{ok:true});return result;}
 catch(error) {recordStop(loc,{ok:false,code:safeCode(error?.code)||'OPERATION_FAILED'});throw error;}
}
function sameRoot(installedPath) {
 if(typeof installedPath!=='string')return false;
 try{return fs.realpathSync(installedPath)===fs.realpathSync(root);}catch{return false;}
}
// #29: the off Agent Connect 0.1.4-0.1.23 kept only in state.json (see legacyStateOff in host-api.mjs, same rule).
function legacyStateOff(loc) {
 try{const state=readRecord(path.join(loc.stateDir,'state.json'));return state.desiredEnabled===false&&state.installedVersion==='0.11.2';}
 catch{return false;}
}
export async function packageEnabled(loc=runtime.locations(),{cwd}={}) {
 const registration=readRecord(path.join(loc.stateDir,'host-registration.json'));
 // Service stop is independent of whether Pi still has the package enabled.
 if(registration.enabled===false)return false;
 // #29: a pre-0.1.24 off kept only in state.json is still an off, also for a supervisor that starts first, until a
 // lifecycle of this release has carried it over or an explicit enable replaced it.
 if(registration.legacyOffResolved!==true&&legacyStateOff(loc))return false;
 cwd=cwd||registration.cwd||process.cwd();
 const {DefaultPackageManager,SettingsManager}=await loadSdk();
 const settings=SettingsManager.create(cwd,loc.agentDir);
 const manager=new DefaultPackageManager({cwd,agentDir:loc.agentDir,settingsManager:settings});
 const scopes={user:settings.getGlobalSettings(),project:settings.getProjectSettings()};
 return manager.listConfiguredPackages().some(pkg=>{
  if(!sameRoot(pkg.installedPath))return false;
  const entry=(scopes[pkg.scope].packages||[]).find(p=>(typeof p==='string'?p:p.source)===pkg.source);
  return typeof entry==='string'||!!entry&&(!Array.isArray(entry.extensions)||entry.extensions.length>0);
 });
}
// Does this exit mean "the user wants Paseo off"? Only the host knows, and it records
// its intent in host-registration.json before it signals:
//   * enabled === false  -> a real disable; finish it even if the host's waiter died.
//   * packageRoot is some OTHER root -> this supervisor is being REPLACED by one under
//     that root (a plugin-source swap, e.g. repinning a git tag to the image bundle).
//     packageEnabled() would say false here only because Pi no longer configures *our*
//     root, which is not a user disable.
//   * otherwise -> Pi itself no longer has the package enabled, so disable.
// BOTH exits have to ask this: the signal path in finally, and the loop below when it
// finds Pi no longer configuring our root. 0.1.14 guarded only the signal path, so a
// source swap the loop noticed by itself still persisted a disable -- the very outcome
// this reasoning exists to prevent (#13).
// Reading Pi's settings or the record can throw; an exit path must not mask the real
// error, and "cannot tell" has to mean "leave the user's choice alone".
async function shouldDeactivate(loc) {
 try {
  const registration=readRecord(path.join(loc.stateDir,'host-registration.json'));
  if(registration.enabled===false)return true;
  if(typeof registration.packageRoot==='string'&&!sameRoot(registration.packageRoot))return false;
  return !await packageEnabled(loc);
 } catch {return false;}
}
/** @param {{cwd?: string, sdk?: object}} [options] `sdk`: the Pi SDK module the host loaded the extension with. */
export async function startSupervisor({cwd,sdk}={}) {
 if(isSdk(sdk)){sdkLoad=Promise.resolve(sdk);sdkRoot=undefined;}
 const loc=runtime.locations(),file=path.join(loc.stateDir,'supervisor.json');
 return withLock(path.join(loc.stateDir,'supervisor-start.lock'),async()=>{
  if(!await packageEnabled(loc,{cwd}))return {running:false};
  const old=readRecord(file);
  if(sameProcess(old)) {
   // Kept only when it runs this root at this version. A version this module cannot read leaves the
   // previous rule (same root) in place. Replacement goes through the same ownership checks.
   if(old.packageRoot===root&&(VERSION===null||old.version===VERSION))return {running:true,pid:old.pid};
   await stopOwnedSupervisor(old,SUPERVISOR_STOP_TIMEOUT_MS);
  }
  const env=await supervisorEnv();
  const logFile=path.join(loc.stateDir,'supervisor.log');
  assertSafePath(logFile);
  const log=fs.openSync(logFile,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_APPEND|fs.constants.O_NOFOLLOW,0o600);
  let child;
  try {
   fs.fchmodSync(log,0o600);
   child=spawn(process.execPath,[path.join(root,'bin/cli.mjs'),'supervise'],{cwd:cwd||readRecord(path.join(loc.stateDir,'host-registration.json')).cwd||process.cwd(),detached:true,stdio:['ignore',log,log],env});
  } finally {fs.closeSync(log);}
  await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
  writeRecord(file,{pid:child.pid,identity:processIdentity(child.pid),packageRoot:root,...(VERSION===null?{}:{version:VERSION}),startedAt:new Date().toISOString()});child.unref();
  return {running:true,pid:child.pid};
 });
}
/** Stops the plugin supervisor. When it ends for a disable it stops the daemon itself; if that failed, the result
 * carries the failure ({stopped: true, failed: {code, at}}) so the caller does not wait out the same budget again. */
export async function stopSupervisor({timeoutMs=SUPERVISOR_STOP_TIMEOUT_MS}={}) {
 const loc=runtime.locations(),began=Date.now();
 return withLock(path.join(loc.stateDir,'supervisor-start.lock'),async()=>{
  const record=readRecord(path.join(loc.stateDir,'supervisor.json'));
  if(!await stopOwnedSupervisor(record,timeoutMs))return {stopped:true};
  let outcome;try {outcome=readRecord(stopFile(loc));} catch {outcome={};}
  // Its own record: this supervisor's, written during this stop.
  const failed=outcome.ok===false&&outcome.pid===record.pid&&Date.parse(outcome.at)>=began;
  return failed?{stopped:true,failed:{code:safeCode(outcome.code)||'OPERATION_FAILED',at:outcome.at}}:{stopped:true};
 });
}
export async function supervise() {
 const loc=runtime.locations();
 let stop=false,initialized=false,retries=0,wake,refreshing,stateBefore=null;
 const shutdown=()=>{stop=true;runtime.abortPruning();wake?.();};
 const wait=ms=>new Promise(resolve=>{
  if(stop){resolve();return;}
  const timer=setTimeout(done,ms);
  function done(){clearTimeout(timer);wake=undefined;resolve();}
  wake=done;
 });
 process.once('SIGTERM',shutdown);process.once('SIGINT',shutdown);
 // Pi no longer configuring our root always ends this supervisor -- but ending and leaving
 // Paseo disabled are two decisions, so only the first one is settled here.
 const unconfigured=async()=>{
  if(await packageEnabled(loc))return false;
  if(await shouldDeactivate(loc))await stopDaemon(loc);
  return true;
 };
 try {
  while(!stop) {
   if(await unconfigured())break;
   try {
    // The PID lock and /proc only: answering a daemon status request makes Paseo run every provider's --version.
    const running=await runtime.daemonRunning();
    if(stop)break;
    if(await unconfigured())break;
    if(!initialized||!running) {
     // What state.json said before this start: a write by anyone after it (activate() recording its own failure, or a
     // start from the settings page) is newer than a failure caught below and is never replaced by it.
     try {stateBefore=runtime.readState().updatedAt??null;} catch {stateBefore=null;}
     await runtime.activate({status:false});initialized=true;
    }
    // Not awaited: the daemon finishes a Pi catalog refresh on its own, so it must not hold up this loop or a stop.
    else refreshing??=runtime.refreshPiCatalogIfChanged().catch(()=>false).finally(()=>{refreshing=undefined;});
    if(stop)break;
    if(await unconfigured())break;
    retries=0;
   } catch(e) {
    // Keep only an error class and a code; providers and pairing output can carry credentials.
    const code=safeCode(e?.code)||'SUPERVISOR_FAILED',at=new Date().toISOString();
    writeRecord(path.join(loc.stateDir,'supervisor-error.json'),{kind:e?.name||'Error',code,at,retry:++retries});
    // activate() records its own failures in state.lastError; one that failed before it got there (or outside it) left
    // the page showing "starting" with no reason. Never let this record replace the error itself.
    // The comparison and the write happen under the state lock (expectUpdatedAt), so a start the page began meanwhile keeps its phase.
    try {if(runtime.readState().lastError?.code!==code)runtime.updateState({phase:'error',lastError:{code,at}},{expectUpdatedAt:stateBefore});} catch { /* the retry below still runs */ }
   }
   await wait(Math.min(15000*Math.max(retries,1),60000));
  }
 } finally {
  process.removeListener('SIGTERM',shutdown);process.removeListener('SIGINT',shutdown);
  // However this supervisor ends, a delete of old releases it started must not keep the process alive: only the success path
  // of `supervise` in bin/cli.mjs calls process.exit, and one that ends on a failed stop below would otherwise wait for it.
  runtime.abortPruning();
  // A signal only means this process must end; whether Paseo should be left disabled
  // is a separate question (see shouldDeactivate). Deactivating on every stop
  // persisted "the user wants Paseo off" for a container shutdown or a source swap.
  if(stop&&await shouldDeactivate(loc))await stopDaemon(loc);
 }
}
