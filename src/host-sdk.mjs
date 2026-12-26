import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

// Where to find the host's Pi SDK when a normal import from this package finds none: a `pi install git:` or npm
// install of Agent Connect has no SDK of its own (it is a peer, and Pi installs packages with --legacy-peer-deps).
// Loaded only after that import failed (see loadSdk in supervisor.mjs). Nothing here writes to an SDK.
export const SDK_NAME='@earendil-works/pi-coding-agent';
// Set by the process that starts the supervisor, to the root of the SDK it loaded itself (supervisorEnv).
export const SDK_ROOT_ENV='PI_PASEO_SDK_ROOT';
const PI_WEB_NAME='@agegr/pi-web';

// {root, entry} when `dir` is a Pi SDK package: root is its real path, entry the file `import(SDK_NAME)` loads from it
// (the "import" condition of its "." export, as Node resolves it). Null otherwise.
function inspect(dir) {
 if(typeof dir!=='string'||!path.isAbsolute(dir))return null;
 try {
  const root=fs.realpathSync(dir);
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
  if(manifest?.name!==SDK_NAME)return null;
  const exported=manifest.exports?.['.']??manifest.exports;
  const relative=typeof exported==='string'?exported:exported?.import??exported?.default??manifest.main??'index.js';
  if(typeof relative!=='string')return null;
  const entry=path.resolve(root,relative),inside=path.relative(root,entry);
  if(!inside||inside.startsWith('..')||path.isAbsolute(inside)||!fs.statSync(entry).isFile())return null;
  return {root,entry};
 } catch {return null;}
}
/** The real path of a Pi SDK package root, or null when `dir` is not one. */
export function sdkPackageRoot(dir) {return inspect(dir)?.root??null;}
function npmGlobalRoot(env) {
 try {
  const out=execFileSync('npm',['root','-g'],{env,encoding:'utf8',timeout:15000,stdio:['ignore','pipe','ignore'],maxBuffer:64*1024}).trim();
  return path.isAbsolute(out)?out:null;
 } catch {return null;}
}
/** The places looked at, in order, after a normal import failed. `npm root -g` runs only when the earlier ones fail. */
export function* hostSdkCandidates({env=process.env,globalRoot=npmGlobalRoot}={}) {
 if(env[SDK_ROOT_ENV])yield {source:'env',dir:env[SDK_ROOT_ENV]};
 // The pi CLI's own global install, and the SDK inside a global Pi Web install (whose pi CLI uses it).
 const root=globalRoot(env);
 if(!root)return;
 yield {source:'npm-global',dir:path.join(root,SDK_NAME)};
 yield {source:'npm-global-pi-web',dir:path.join(root,PI_WEB_NAME,'node_modules',SDK_NAME)};
}
/** The first candidate that is a Pi SDK: {source, root, entry}, or null. */
export function findHostSdk(options) {
 for(const candidate of hostSdkCandidates(options)) {
  const found=inspect(candidate.dir);
  if(found)return {source:candidate.source,...found};
 }
 return null;
}
export async function importHostSdk(cause,options) {
 const found=findHostSdk(options);
 if(!found)throw Object.assign(new Error(`Pi SDK (${SDK_NAME}) not found: it is provided by Pi Web or the pi CLI. `+
  `Run Agent Connect from that host, install the pi CLI globally, or set ${SDK_ROOT_ENV} to the SDK package directory.`),
  {code:'PI_SDK_UNAVAILABLE',cause});
 return {sdk:await import(pathToFileURL(found.entry).href),root:found.root};
}
