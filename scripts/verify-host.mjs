#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {readAdapter,runCommand} from '../bin/install-host.mjs';
import {repairSdkDependency} from '../bin/repair-sdk-dependency.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
// The browser regression's own output (one line per viewport, or the failed assertion) goes to stderr, the log: it
// holds only mocked Agent Connect data, and without it a browser failure reads as nothing but stage "browser"; stdout
// keeps only this script's JSON verdict. Like runCommand, the runner gets its own process group, and the whole group
// (the Chromium and next server it started) is stopped on timeout, on interruption and after it exits.
function runVisible(command,commandArgs,{cwd,env,timeoutMs}) {
 return new Promise((resolve,reject)=>{
  const child=spawn(command,commandArgs,{cwd,env,stdio:['ignore',2,2],detached:process.platform!=='win32'});
  let failure=null,killTimer,finished=false;
  const signal=name=>{try{if(process.platform!=='win32'&&child.pid)process.kill(-child.pid,name);else child.kill(name);}catch{}};
  const stop=code=>{if(failure)return;failure=code;signal('SIGTERM');killTimer=setTimeout(()=>signal('SIGKILL'),5000);};
  const interrupted=()=>stop('COMMAND_INTERRUPTED');
  const timer=setTimeout(()=>stop('COMMAND_TIMEOUT'),timeoutMs);
  for(const name of ['SIGINT','SIGTERM'])process.on(name,interrupted);
  const done=code=>{
   if(finished)return;finished=true;
   clearTimeout(timer);clearTimeout(killTimer);
   for(const name of ['SIGINT','SIGTERM'])process.off(name,interrupted);
   signal('SIGKILL');
   if(code)reject(new Error(code));else resolve();
  };
  child.once('error',()=>done('COMMAND_UNAVAILABLE'));
  child.once('exit',code=>done(failure||(code!==0?'COMMAND_FAILED':null)));
 });
}
const args=process.argv.slice(2);let temp,host,stage='input',probePrepared=false,productionHttp='skipped-checkout-mode';
try {
 if(args.length&&!(args.length===2&&args[0]==='--checkout'))throw new Error('Invalid arguments');
 const meta=readAdapter(root);
 const env={...process.env,PI_PASEO_SKIP_POSTINSTALL:'1',PI_PASEO_DISCOVERY_ONLY:'1',PI_PASEO_PLUGIN_ROOT:root,NEXT_TELEMETRY_DISABLED:'1',CIRCLE_NODE_TOTAL:'3',NODE_OPTIONS:'--max-old-space-size=3072',npm_config_production:'false',NPM_CONFIG_PRODUCTION:'false'};
 if(args.length) {
  host=fs.realpathSync(path.resolve(args[1]));stage='checkout';
  if(await runCommand('git',['rev-parse','HEAD'],{cwd:host,env})!==meta.baseCommit)throw new Error('Wrong base');
  await runCommand('git',['apply','--reverse','--check',meta.patchFile],{cwd:host,env});
 } else {
  temp=fs.mkdtempSync(path.join(os.tmpdir(),'pi-paseo-host-check-'));host=temp;stage='checkout';
  await runCommand('git',['init','--quiet'],{cwd:host,env});
  await runCommand('git',['fetch','--quiet','--depth=1',meta.repository,meta.baseCommit],{cwd:host,env});
  await runCommand('git',['checkout','--quiet','--detach','FETCH_HEAD'],{cwd:host,env});
  await runCommand('git',['apply','--check',meta.patchFile],{cwd:host,env});
  await runCommand('git',['apply',meta.patchFile],{cwd:host,env});
 }
 if(!fs.existsSync(path.join(host,'node_modules/next/dist/bin/next'))) {
  stage='dependencies';await runCommand('npm',['ci','--include=dev','--no-audit','--no-fund'],{cwd:host,env:{...env,NODE_ENV:'development'}});
 }
 // Check the installation before repairSdkDependency can conceal a bad lock.
 stage='semver';
 const semverTest=await runCommand(process.execPath,['--test','--test-reporter=tap',path.join(root,'scripts/host-semver.test.mjs')],{cwd:host,env});
 if(!/^# pass 1$/m.test(semverTest)||!/^# fail 0$/m.test(semverTest))throw new Error('Host semver verification failed');
 stage='tests';
 repairSdkDependency(host);
 if(temp) {
  stage='production-http-prepare';
  await runCommand(process.execPath,['scripts/production-json-http-regression.mjs','prepare',host],{cwd:root,env});
  probePrepared=true;
 }
 const tests=fs.readdirSync(path.join(host,'lib')).filter(x=>/^paseo.*\.test\.mjs$/.test(x)).map(x=>'lib/'+x);
 for(const file of ['app/api/plugins/route.test.mjs','app/api/plugin-paseo/route.test.mjs','components/PaseoPluginPanel.behavior.test.mjs','lib/json-request.test.mjs','lib/request-security.test.mjs','proxy.test.mjs'])if(fs.existsSync(path.join(host,file)))tests.push(file);
 const output=await runCommand(process.execPath,['--experimental-strip-types','--test',...tests],{cwd:host,env});
 const count=Number(output.match(/^# pass (\d+)$/m)?.[1]);
 if(!count||!/^# fail 0$/m.test(output))throw new Error('Host tests failed');
 stage='build';await runCommand('npm',['run','build'],{cwd:host,env:{...env,NODE_ENV:'production'}});
 if(!fs.readFileSync(path.join(host,'.next/BUILD_ID'),'utf8').trim())throw new Error('Missing build');
 if(probePrepared) {
  stage='production-http';
  productionHttp=await runCommand(process.execPath,['scripts/production-json-http-regression.mjs','verify',host],{cwd:root,env});
  await runCommand(process.execPath,['scripts/production-json-http-regression.mjs','cleanup',host],{cwd:root,env});
  probePrepared=false;
 }
 if(process.env.PI_WEB_SCROLL_E2E==='1') {
  stage='browser';
  if(!process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)await runCommand(process.execPath,['node_modules/playwright/cli.js','install','--with-deps','chromium'],{cwd:host,env});
  await runVisible(process.execPath,['e2e/paseo-mobile-scroll-runner.mjs'],{cwd:host,env,timeoutMs:900000});
 }
 console.log(JSON.stringify({passed:true,tests:count+1,build:'production',productionHttp,base:meta.baseCommit,patchSha256:meta.patchSha256}));
} catch {
 console.error(JSON.stringify({passed:false,stage,code:'HOST_VERIFICATION_FAILED'}));process.exitCode=1;
} finally {
 if(probePrepared&&host) {
  try { await runCommand(process.execPath,['scripts/production-json-http-regression.mjs','cleanup',host],{cwd:root,env:{...process.env,PI_PASEO_PLUGIN_ROOT:root}}); } catch {}
 }
 if(temp)fs.rmSync(temp,{recursive:true,force:true});
}
