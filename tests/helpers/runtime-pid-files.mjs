import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {runtimeDirectory,PASEO_VERSION,LEGACY_PASEO_VERSION} from '../../src/runtime-layout.mjs';
import {applyPidLockPatch,patchPidLockSource,PID_LOCK_PATCH_ID,PID_LOCK_0112,PID_LOCK_COPIES} from '../../src/pid-lock-patch.mjs';
import {applyBrandIdentityPatch,patchBrandIdentitySource,BRAND_IDENTITY_PATCH_ID,BRAND_0112,BRAND_SERVER_PATH} from '../../src/brand-identity-patch.mjs';
import {applySmartTasksPatch,SMART_TASKS_PATCH_ID,SMART_TASKS_REGISTRY_PATH,SMART_TASKS_DIRECTORY} from '../../src/smart-tasks-patch.mjs';
import {createHash} from 'node:crypto';
const fixtures=path.join(path.dirname(fileURLToPath(import.meta.url)),'../fixtures');
// Frozen 0.11.2 lockfiles of the releases Agent Connect 0.1.4-0.1.23 installed.
export const LOCK_0112_HONO='4cf9d40940bf5b58301775cb8322866d3bcd605db341125d98bd5218b0dfefc0';
export const LOCK_0112='6d8dbe5154790bbbb0b1281e991871b6f354919022fb55a1235162e969779526';
// Frozen runtime/package-lock.json from Agent Connect 0.1.24 (0.17.4-r1).
export const LOCK_0174_R1='a651f42711da045b31e8a2b8993d9b82e7b7cbbef0cffcf48dfdcd5baf9d8530';
// Frozen 0.17.4-r1/r2 descriptors. r2 adds Tasks; r1 must remain the original no-Tasks release.
export const PID_0174=Object.freeze({original:'a4e8bc790b27c944847b7bb84694b38d0366d08d7d565409edbc63dd6462b8f7',patched:'194013b387417fb9b6d74b7a305173d8f28478ef268b7a4c073b9882af66bd1b',patchId:'1451c9714ffd86380ff04cbe0219b4a2b0d5a3cd39e152fa5e5fabc0d5403828',helperSha256:'37bdef75ee090452ce946bbf051d411352d51fda95d8121ff0c83a34680e3987'});
export const BRAND_0174=Object.freeze({original:'bfc79901aa7768a51b98385b6f729dac69a1098f4480a66fd3d2be1d6af06b4b',patched:'17ea88357d2f25caab81ad63d32804fe41158c1d70e8e4f549c4fc7173fe8d68',patchId:'20f860e40bfb9d654182fd996f4f1999f2b73fe2f2f924519bc344a5592e89f2',helperSha256:'036471982ccbbb5a7c3418631518025b245ac50e1c0b1a29c3824d16ba069733'});
export const TASKS_0174_R2=Object.freeze({registrySha256:'f20ea6c51acf595a72148998547ab6edc8623275f3a36f86eb2dc51415f2098e',provenanceSha256:'08a0cbe942bd3136d983e63f8c723f2b17e21f433d410bddb6faf4b5a1c802c8',patchId:'2250785f3f115705f092c3a0b45ae43386c57ef596a1c9afb65a02a38caeb485'});
export const LOCK_0175_R1='8664f2c3f8f58c15b8ec264fec9b69c3bc443192efd60365212e532c811f4ce2';
// Agent Connect 0.1.28 archive, including the exact installed 0.18.1 patch payload.
export const LOCK_0181_R1='5c179b2ea977401acd8f163bee501d743b6e5491b27d1721bf9e3c8ba908b779';
// Agent Connect 0.1.29-0.1.31-antigravity.0 archive (Native v0.2.22): the same 0.18.1 payload with cross-spawn 7.1.2.
export const LOCK_0181_ANTIGRAVITY='0eab31a359a7707f1162d2a328371876ba89346b39c1cc20c25e0c898d529c6a';
// Agent Connect 0.1.32-0.1.34-antigravity.0 archive: the same 0.18.1 payload with hono 4.13.28 and parse5 8.1.1.
export const LOCK_0181_HONO='650ff47586d46437f4c838fbd43af5b9c1b262109b1123ef0905ca5d3c3509d3';
export const BRAND_0181_R1=Object.freeze({original:'df1036143bbc96b15b2a84915bb7d0581a988bf5596d999cc076a39af25b8749',patched:'36aa84f51bd4cdce66d7b256efbf63c38df9cf292d7d3c9af8ec1c3e977db5bd',patchId:'c14144596cfe9040ad8ac9f30c186215f763896611adbb06772f3d036906d3a0',helperSha256:'036471982ccbbb5a7c3418631518025b245ac50e1c0b1a29c3824d16ba069733'});
export const TASKS_0181_R1=Object.freeze({registrySha256:'f20ea6c51acf595a72148998547ab6edc8623275f3a36f86eb2dc51415f2098e',provenanceSha256:'d99accbcccfe8edcc7809e71c89a5565fe0411944bff659181fd07b8bd860442',patchId:'5a40143b1d2a62f101d6e1497c71c85e9ec629aee6da33a78c878c776e1211a2'});
export const BRAND_0175_R1=Object.freeze({original:'a11dd0366089d25c57c71929c3d56d47dfef3d40cc272c010c4e08bc74d9ac19',patched:'4abdd2bc4f72d5865521b0d5adfca0743b6bd3a7cb8729df42f9b0baa635c523',patchId:'54f658b3f7885b521b6d664efbbd22b5f384c1878d36e45bb988de9ce9ac916b',helperSha256:'036471982ccbbb5a7c3418631518025b245ac50e1c0b1a29c3824d16ba069733'});
export const TASKS_0175_R2=Object.freeze({registrySha256:'f20ea6c51acf595a72148998547ab6edc8623275f3a36f86eb2dc51415f2098e',provenanceSha256:'370a20c236583c6d0780d6fa3bdffc6b4723fb0f2f12b612d56fc5a2af3fae95',patchId:'26edef83f851dbba2147fedc49380ebface9abb635c50f421582cb4886a233db'});
export const TASKS_0175_R3=Object.freeze({registrySha256:'f20ea6c51acf595a72148998547ab6edc8623275f3a36f86eb2dc51415f2098e',provenanceSha256:'c2041146accbca4096a40d1b13cce9a1337abe9d06c5a04c16b460bb175b9960',patchId:'d126c336c95a2b11a46054694a68edd3cc8028891c347a955532b8b0801a977f'});
// Agent Connect 0.1.27 (0.17.5-r4): its payload is frozen in fixtures/better-paseo-0175-r4-7e7337.json.gz.
export const TASKS_0175_R4=Object.freeze({registrySha256:'f20ea6c51acf595a72148998547ab6edc8623275f3a36f86eb2dc51415f2098e',provenanceSha256:'7e73379929b0c168f8328704bb800438b1c3c14266bbd2961b0d907aebe387e2',patchId:'c91f23fcdf2693e2de7897a1c4cccaab222c6c080605ad079e404daab5a95495'});
function seedReleasedTasks(root,release,{fixture='better-paseo-d00161.json.gz',source}={}) {
 // 0.1.28's payload is still shipped in this tree. Its frozen provenance
 // and every file are checked below; a later replacement fails closed.
 const frozen=source ? (()=>{
  const provenance=fs.readFileSync(path.join(source,'provenance.json'));
  if(createHash('sha256').update(provenance).digest('hex')!==release.provenanceSha256)throw new Error('frozen Tasks provenance changed');
  return Object.fromEntries([...Object.keys(JSON.parse(provenance).files),'provenance.json'].map(name=>[name,fs.readFileSync(path.join(source,name)).toString('base64')]));
 })() : JSON.parse(gunzipSync(fs.readFileSync(path.join(fixtures,fixture))));
 const dir=path.join(root,SMART_TASKS_DIRECTORY);
 for(const [name,value] of Object.entries(frozen)){
  const file=path.join(dir,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,Buffer.from(value,'base64'));
 }
 const provenance=fs.readFileSync(path.join(dir,'provenance.json'));
 if(createHash('sha256').update(provenance).digest('hex')!==release.provenanceSha256)throw new Error('frozen Tasks provenance changed');
 for(const [name,hash] of Object.entries(JSON.parse(provenance).files))if(createHash('sha256').update(fs.readFileSync(path.join(dir,name))).digest('hex')!==hash)throw new Error('frozen Tasks bytes changed');
 const registry=path.join(root,SMART_TASKS_REGISTRY_PATH);
 const registryBytes=fs.readFileSync(registry);
 fs.writeFileSync(registry,registryBytes.toString().replace('    \"antigravity-provider\",','    \"antigravity-provider\",\n    \"better-paseo\",'));
 if(createHash('sha256').update(fs.readFileSync(registry)).digest('hex')!==release.registrySha256)throw new Error('frozen registry changed');
}

function seedServer(root,version,{patched=false}={}) {
 const fixture=path.join(fixtures,'paseo-'+version);
 const server=path.join(root,'node_modules/@getpaseo/server');
 for(const relative of PID_LOCK_COPIES){
  const directory=path.join(server,relative);fs.mkdirSync(directory,{recursive:true});
  for(const file of ['pid-lock.js','private-files.js','host-name.js'])fs.copyFileSync(path.join(fixture,file),path.join(directory,file));
  if(patched){
   fs.writeFileSync(path.join(directory,'pid-lock.js'),patchPidLockSource(fs.readFileSync(path.join(fixture,'pid-lock.js'),'utf8'),PID_LOCK_0112));
   fs.copyFileSync(fileURLToPath(new URL('../../src/pid-transition.mjs',import.meta.url)),path.join(directory,'pi-paseo-pid-transition.mjs'));
  }
 }
 fs.writeFileSync(path.join(server,'dist/server/server/websocket-server.js'),gunzipSync(fs.readFileSync(path.join(fixture,'websocket-server.js.gz'))));
 if(fs.existsSync(path.join(fixture,'builtin-index.js'))){
  const builtin=path.join(server,'dist/server/server/plugins/builtin');fs.mkdirSync(builtin,{recursive:true});
  fs.copyFileSync(path.join(fixture,'builtin-index.js'),path.join(builtin,'index.js'));
 }
 fs.writeFileSync(path.join(server,'package.json'),JSON.stringify({type:'module',version}));
 const zod=path.join(root,'node_modules/zod');
 if(!fs.existsSync(zod))fs.symlinkSync(path.dirname(createRequire(import.meta.url).resolve('zod/package.json')),zod,'dir');
 return server;
}
/** The current release's official writer and server sources, ready for markRuntimeReady. */
export function seedPidFiles(loc) {
 return seedServer(runtimeDirectory(loc),PASEO_VERSION);
}
/** A verified earlier release as Agent Connect left it. 0.17.4-r1 has PID-lock and brand patches but no
 * Smart Tasks. For 0.11.2, r3/r4 have patched writers, r2 has the original ones, and r4 also has branding. */
export function seedPriorRelease(loc,{generation='r4',version=generation==='r1'?'0.17.4':LEGACY_PASEO_VERSION,lockSha256=(version==='0.18.1'?LOCK_0181_R1:version==='0.17.5'?LOCK_0175_R1:version==='0.17.4'?LOCK_0174_R1:generation==='r2'?LOCK_0112:LOCK_0112_HONO),patched=generation!=='r2'}={}) {
 if((version==='0.18.1'&&generation==='r1')||(version==='0.17.4'&&(generation==='r1'||generation==='r2'))||(version==='0.17.5'&&['r1','r2','r3','r4'].includes(generation))){
  const brand=version==='0.18.1'?BRAND_0181_R1:version==='0.17.5'?BRAND_0175_R1:BRAND_0174;
  const hasTasks=version==='0.18.1'||version==='0.17.5'||generation==='r2';
  const tasks=version==='0.18.1'?TASKS_0181_R1:version==='0.17.5'&&generation==='r4'?TASKS_0175_R4:version==='0.17.5'&&generation==='r3'?TASKS_0175_R3:version==='0.17.5'&&generation==='r2'?TASKS_0175_R2:TASKS_0174_R2;
  const revision=version+'-'+generation+'-'+lockSha256.slice(0,12);
  const root=path.join(loc.runtimeDir,'releases',revision);
  seedServer(root,version);
  const pidHelper=fs.readFileSync(new URL('../../src/pid-transition.mjs',import.meta.url));
  const brandHelper=fs.readFileSync(new URL('../../src/brand-identity.mjs',import.meta.url));
  if(createHash('sha256').update(pidHelper).digest('hex')!==PID_0174.helperSha256||createHash('sha256').update(brandHelper).digest('hex')!==brand.helperSha256)throw new Error('0.17.4 patch helper bytes changed');
  const serverRoot=path.join(root,'node_modules/@getpaseo/server');
  for(const relative of PID_LOCK_COPIES){
   const dir=path.join(serverRoot,relative),file=path.join(dir,'pid-lock.js');
   fs.writeFileSync(file,patchPidLockSource(fs.readFileSync(file,'utf8'),PID_0174));
   fs.writeFileSync(path.join(dir,'pi-paseo-pid-transition.mjs'),pidHelper);
  }
  const brandFile=path.join(root,BRAND_SERVER_PATH);
  fs.writeFileSync(brandFile,patchBrandIdentitySource(fs.readFileSync(brandFile,'utf8'),brand));
  fs.writeFileSync(path.join(path.dirname(brandFile),'pi-paseo-brand-identity.mjs'),brandHelper);
  if(hasTasks)seedReleasedTasks(root,tasks,version==='0.18.1'?{source:fileURLToPath(new URL('../../runtime/better-paseo/',import.meta.url))}:version==='0.17.5'&&generation==='r4'?{fixture:'better-paseo-0175-r4-7e7337.json.gz'}:version==='0.17.5'&&generation==='r3'?{fixture:'better-paseo-0175-r3-2b.json.gz'}:version==='0.17.5'&&generation==='r2'?{fixture:'better-paseo-0175-r2-a61.json.gz'}:{});
  if(version==='0.18.1'){
   const fixture=lockSha256===LOCK_0181_HONO?'runtime-lock-0.1.34-antigravity.0.json.gz':lockSha256===LOCK_0181_ANTIGRAVITY?'runtime-lock-0.1.31-antigravity.0.json.gz':'runtime-lock-0.1.28.json.gz';
   const lock=gunzipSync(fs.readFileSync(path.join(fixtures,'paseo-0.18.1',fixture)));
   if(createHash('sha256').update(lock).digest('hex')!==lockSha256)throw new Error(fixture+' changed');
   fs.writeFileSync(path.join(root,'package-lock.json'),lock);
  }
  const cli=path.join(root,'node_modules/@getpaseo/cli');fs.mkdirSync(cli,{recursive:true});
  fs.writeFileSync(path.join(cli,'package.json'),JSON.stringify({version}));
  fs.mkdirSync(path.join(root,'node_modules/@getpaseo/server/dist/server/web-ui'),{recursive:true});
  fs.writeFileSync(path.join(serverRoot,'dist/server/web-ui/index.html'),'fixture');
  fs.writeFileSync(path.join(root,'.pi-paseo-runtime.json'),JSON.stringify({lockSha256,revision,pidLockPatchId:PID_0174.patchId,brandIdentityPatchId:brand.patchId,...(hasTasks?{smartTasksPatchId:tasks.patchId}:{})}));
  return root;
 }
 const revision=LEGACY_PASEO_VERSION+'-'+generation+'-'+lockSha256.slice(0,12);
 const root=path.join(loc.runtimeDir,'releases',revision);
 seedServer(root,LEGACY_PASEO_VERSION,{patched});
 if(generation==='r4'){
  // The 0.1.23 helper bytes are frozen in BRAND_0112; this repository's copy has not changed since.
  const helper=fs.readFileSync(new URL('../../src/brand-identity.mjs',import.meta.url));
  if(createHash('sha256').update(helper).digest('hex')!==BRAND_0112.helperSha256)throw new Error('brand helper changed since 0.1.23: freeze its bytes here');
  const server=path.join(root,BRAND_SERVER_PATH);
  fs.writeFileSync(server,patchBrandIdentitySource(fs.readFileSync(server,'utf8'),BRAND_0112));
  fs.writeFileSync(path.join(path.dirname(server),'pi-paseo-brand-identity.mjs'),helper);
 }
 const cli=path.join(root,'node_modules/@getpaseo/cli');fs.mkdirSync(cli,{recursive:true});
 fs.writeFileSync(path.join(cli,'package.json'),JSON.stringify({version:LEGACY_PASEO_VERSION}));
 fs.mkdirSync(path.join(root,'node_modules/@getpaseo/server/dist/server/web-ui'),{recursive:true});
 fs.writeFileSync(path.join(root,'node_modules/@getpaseo/server/dist/server/web-ui/index.html'),'fixture');
 const receipt={lockSha256,revision,...(patched?{pidLockPatchId:PID_LOCK_0112.patchId}:{})};
 if(generation==='r4')receipt.brandIdentityPatchId=BRAND_0112.patchId;
 fs.writeFileSync(path.join(root,'.pi-paseo-runtime.json'),JSON.stringify(receipt));
 return root;
}
