import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {findHostSdk,hostSdkCandidates,importHostSdk,sdkPackageRoot,SDK_ROOT_ENV} from '../src/host-sdk.mjs';

// 0.1.34-antigravity.0: the Pi SDK is a peer that the host provides, no longer a dependency (Pi 1.11 warns about a
// host-provided package in "dependencies"). These tests run the plugin with no SDK it could resolve by itself.
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const devSdk=fs.realpathSync(path.join(repo,'node_modules/@earendil-works/pi-coding-agent'));
const write=(file,content)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof content==='string'?content:JSON.stringify(content));};
const temp=t=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pi-paseo-host-sdk-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;};
function fakeSdk(dir,{name='@earendil-works/pi-coding-agent',entry='dist/index.js',exports={'.':{types:'./dist/index.d.ts',import:'./dist/index.js'}}}={}) {
 write(path.join(dir,'package.json'),{name,version:'9.9.9',type:'module',exports});
 if(entry)write(path.join(dir,entry),'export const fake=true;\n');
 return dir;
}

test('the supervisor has no static SDK import, and its fallbacks load only after a failed import',()=>{
 const source=fs.readFileSync(path.join(repo,'src/supervisor.mjs'),'utf8');
 assert.equal(/^import[^;]*@earendil-works\/pi-coding-agent/m.test(source),false);
 assert.equal(/^import[^;]*host-sdk/m.test(source),false);
 const manifest=JSON.parse(fs.readFileSync(path.join(repo,'package.json'),'utf8'));
 assert.equal(manifest.dependencies['@earendil-works/pi-coding-agent'],undefined,'a host-provided package is never a dependency');
 assert.equal(manifest.optionalDependencies?.['@earendil-works/pi-coding-agent'],undefined);
 assert.equal(manifest.peerDependencies['@earendil-works/pi-coding-agent'],'*');
 assert.ok(manifest.devDependencies['@earendil-works/pi-coding-agent'],'the tests still get an SDK');
});

test('an SDK root is a directory whose package.json names the SDK and whose import entry exists inside it',t=>{
 const dir=temp(t);
 assert.equal(sdkPackageRoot(fakeSdk(path.join(dir,'ok'))),fs.realpathSync(path.join(dir,'ok')));
 fs.symlinkSync(path.join(dir,'ok'),path.join(dir,'link'));
 assert.equal(sdkPackageRoot(path.join(dir,'link')),fs.realpathSync(path.join(dir,'ok')),'a link resolves to its real path');
 assert.equal(sdkPackageRoot(fakeSdk(path.join(dir,'other'),{name:'@earendil-works/pi-ai'})),null);
 assert.equal(sdkPackageRoot(fakeSdk(path.join(dir,'noentry'),{entry:null})),null);
 assert.equal(sdkPackageRoot(fakeSdk(path.join(dir,'escape'),{exports:{'.':{import:'../ok/dist/index.js'}}})),null);
 assert.equal(sdkPackageRoot('relative/path'),null);
 assert.equal(sdkPackageRoot(path.join(dir,'missing')),null);
 assert.equal(sdkPackageRoot(undefined),null);
 assert.equal(sdkPackageRoot(devSdk),devSdk);
});

test('the fallbacks are tried in order: the host-provided root, then the global npm root, lazily',t=>{
 const dir=temp(t),global=path.join(dir,'global');
 const piCli=fakeSdk(path.join(global,'@earendil-works/pi-coding-agent'));
 const piWeb=fakeSdk(path.join(global,'@agegr/pi-web/node_modules/@earendil-works/pi-coding-agent'));
 const host=fakeSdk(path.join(dir,'host-sdk'));
 let asked=0;const globalRoot=()=>{asked++;return global;};
 assert.deepEqual(findHostSdk({env:{[SDK_ROOT_ENV]:host},globalRoot}),{source:'env',root:fs.realpathSync(host),entry:path.join(fs.realpathSync(host),'dist/index.js')});
 assert.equal(asked,0,'npm root -g is not run when the host-provided root is valid');
 assert.equal(findHostSdk({env:{[SDK_ROOT_ENV]:path.join(dir,'missing')},globalRoot}).source,'npm-global');
 assert.equal(findHostSdk({env:{},globalRoot}).root,fs.realpathSync(piCli));
 fs.rmSync(piCli,{recursive:true});
 assert.equal(findHostSdk({env:{},globalRoot}).root,fs.realpathSync(piWeb),'the SDK of a global Pi Web install');
 fs.rmSync(path.join(global,'@agegr'),{recursive:true});
 assert.equal(findHostSdk({env:{},globalRoot}),null);
 assert.equal(findHostSdk({env:{},globalRoot:()=>null}),null);
 assert.deepEqual([...hostSdkCandidates({env:{},globalRoot:()=>null})],[]);
});

test('without any SDK the error says where the SDK comes from and how to point at it',async t=>{
 const cause=new Error('not found');
 await assert.rejects(importHostSdk(cause,{env:{},globalRoot:()=>null}),error=>
  error.code==='PI_SDK_UNAVAILABLE'&&error.cause===cause&&/Pi Web or the pi CLI/.test(error.message)&&error.message.includes(SDK_ROOT_ENV));
 const found=await importHostSdk(cause,{env:{[SDK_ROOT_ENV]:fakeSdk(path.join(temp(t),'sdk'))},globalRoot:()=>null});
 assert.equal(found.sdk.fake,true);
});

// A copy of the package with no node_modules at all, like a `pi install git:` checkout without an SDK. `npm root -g`
// points at an empty prefix and PATH holds only node and npm, so no host SDK on this machine can be found by accident.
function bareInstall(t) {
 const dir=temp(t),pkg=path.join(dir,'pkg'),bin=path.join(dir,'bin'),prefix=path.join(dir,'prefix'),home=path.join(dir,'home');
 for(const part of ['bin','src','extensions','runtime/package.json','runtime/package-lock.json','package.json'])fs.cpSync(path.join(repo,part),path.join(pkg,part),{recursive:true});
 for(const d of [bin,path.join(prefix,'lib/node_modules'),path.join(home,'agent')])fs.mkdirSync(d,{recursive:true});
 fs.symlinkSync(process.execPath,path.join(bin,'node'));
 // flock and ps are runtime requirements (README "相容版本"); npm is needed for `npm root -g`.
 const tools={};
 for(const tool of ['npm','flock','ps']) {
  const found=spawnSync('sh',['-c',`command -v ${tool}`],{encoding:'utf8'}).stdout.trim();
  if(found){fs.symlinkSync(fs.realpathSync(found),path.join(bin,tool));tools[tool]=true;}
 }
 write(path.join(home,'agent/settings.json'),{packages:[]});
 const env={PATH:bin,HOME:home,npm_config_prefix:prefix,npm_config_cache:path.join(dir,'npm-cache'),npm_config_update_notifier:'false',
  PI_CODING_AGENT_DIR:path.join(home,'agent'),PI_AGENT_DATA_DIR:path.join(home,'agent'),PI_PASEO_STATE_DIR:path.join(home,'state'),
  PI_PASEO_RUNTIME_DIR:path.join(home,'runtime'),PI_PASEO_SKIP_POSTINSTALL:'1',PI_PASEO_DISCOVERY_ONLY:'1',NODE_ENV:'production'};
 const cli=(action,extra={})=>spawnSync(process.execPath,[path.join(pkg,'bin/cli.mjs'),action],{cwd:home,env:{...env,...extra},encoding:'utf8',timeout:60000});
 return {dir,pkg,prefix,home,env,cli,tools};
}

test('postinstall, status, health and diagnose run with no Pi SDK anywhere',t=>{
 const f=bareInstall(t);
 assert.equal(fs.existsSync(path.join(f.pkg,'node_modules')),false);
 const postinstall=f.cli('postinstall');
 assert.equal(postinstall.status,0,postinstall.stderr);
 for(const action of ['status','diagnose']) {
  const run=f.cli(action);
  assert.equal(run.status,0,action+': '+run.stderr);
  assert.equal(JSON.parse(run.stdout).daemon.running,false,action);
 }
 const health=f.cli('health');
 assert.equal(health.stderr,'');
 assert.equal(JSON.parse(health.stdout).ready,false,'health reports, and exits 1 only because nothing is running');
});

test('a supervisor start with no Pi SDK anywhere fails with PI_SDK_UNAVAILABLE and its hint',t=>{
 const f=bareInstall(t);
 for(const action of ['supervisor','supervise']) {
  const run=f.cli(action);
  assert.equal(run.status,1,action);
  const error=JSON.parse(run.stderr);
  assert.equal(error.code,'PI_SDK_UNAVAILABLE',action);
  assert.match(error.message,/PI_PASEO_SDK_ROOT/);
 }
});

test('the supervisor uses the SDK root its host passes, or the global npm install',t=>{
 const f=bareInstall(t);
 const viaEnv=f.cli('supervisor',{[SDK_ROOT_ENV]:devSdk});
 assert.equal(viaEnv.status,0,viaEnv.stderr);
 assert.deepEqual(JSON.parse(viaEnv.stdout),{running:false},'the SDK answered: Pi does not list this package');
 if(!f.tools.npm)return t.skip('npm is not on PATH');
 fs.mkdirSync(path.join(f.prefix,'lib/node_modules/@earendil-works'),{recursive:true});
 fs.symlinkSync(devSdk,path.join(f.prefix,'lib/node_modules/@earendil-works/pi-coding-agent'));
 const viaGlobal=f.cli('supervisor');
 assert.equal(viaGlobal.status,0,viaGlobal.stderr);
 assert.deepEqual(JSON.parse(viaGlobal.stdout),{running:false});
});
