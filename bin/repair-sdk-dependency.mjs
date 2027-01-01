import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

// Pi 1.0.0 publishes npm-shrinkwrap.json; npm ignores consumer overrides for
// its nested dependencies. Repair the fixed versions before loading Pi.
// Preserve newer stable fixes in the same major; do not downgrade modern SDKs.
// Since 0.1.30 the SDK is a peer dependency: the host's SDK is the host's. Only
// a copy inside this package's own node_modules (a development checkout, or an
// npm install that put the peer there) is repaired; an SDK reached through a
// link (Pi Web links node_modules to its own) or above this package (npm
// hoisted it into a consumer) is never changed.
const readJson=file=>JSON.parse(fs.readFileSync(file));
// Search node_modules like Node does, without depending on a package's exports map.
const packageDir=(from,name)=>(createRequire(path.join(from,'package.json')).resolve.paths(name)||[])
 .map(dir=>path.join(dir,name)).find(dir=>fs.existsSync(path.join(dir,'package.json')));
// The staged copy must load each dependency at the version its source copy uses,
// for example minimatch 11's hoisted @isaacs/nonrecursive-glob-match.
function dependenciesResolve(source,stage,dependencies={}) {
 return Object.keys(dependencies).every(name=>{
  const expected=packageDir(source,name),actual=packageDir(stage,name);
  if(!expected||!actual)return false;
  const want=readJson(path.join(expected,'package.json')),have=readJson(path.join(actual,'package.json'));
  return have.name===name&&have.version===want.version;
 });
}
function atLeast(version,minimum) {
 const parts=/^(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number),floor=minimum.split('.').map(Number);
 if(!parts)return false;
 for(let i=0;i<3;i++)if(parts[i]!==floor[i])return parts[i]>floor[i];
 return true;
}
function replaceNestedDependency(source, target, name, unsafe, safe, sdk, patched=version=>version.split('.')[0]===safe.split('.')[0]&&atLeast(version,safe)) {
 const manifest=readJson(path.join(target,'package.json'));
 if(manifest.name!==name)throw new Error('SDK_PATCH_PATH_INVALID');
 if(patched(manifest.version))return;
 if(manifest.version!==unsafe)throw new Error('SDK_DEPENDENCY_UNSUPPORTED');
 const sourceManifest=readJson(path.join(source,'package.json'));
 if(sourceManifest.name!==name||sourceManifest.version!==safe)throw new Error('SDK_PATCH_SOURCE_INVALID');
 if(fs.lstatSync(target).isSymbolicLink()||fs.lstatSync(source).isSymbolicLink()||
    path.relative(sdk,target).startsWith('..')||target===source)throw new Error('SDK_PATCH_PATH_INVALID');
 const stage=target+'.'+randomUUID(),backup=stage+'.old';
 try {
  fs.cpSync(source,stage,{recursive:true});
  if(!dependenciesResolve(source,stage,sourceManifest.dependencies))throw new Error('SDK_PATCH_DEPENDENCY_UNRESOLVED');
  fs.renameSync(target,backup);
  try {fs.renameSync(stage,target);}catch(error){fs.renameSync(backup,target);throw error;}
  fs.rmSync(backup,{recursive:true});
 } finally {fs.rmSync(stage,{recursive:true,force:true});}
}
function repairSemver(require,sdk) {
 const source=path.dirname(require.resolve('semver/package.json'));
 const supplied=readJson(path.join(source,'package.json'));
 if(supplied.name!=='semver'||supplied.version!=='7.8.6')throw new Error('SDK_PATCH_SOURCE_INVALID');
 const modules=path.join(sdk,'node_modules'),target=path.join(modules,'semver');
 // Look up the current layout on disk. Node may cache a parent's resolution
 // across two invocations in the same process.
 const dist=path.join(sdk,'dist'),privateModules=path.join(dist,'node_modules');
 const scoped=path.join(privateModules,'semver');
 const resolved=packageDir(dist,'semver');
 if(!resolved)throw new Error('SDK_DEPENDENCY_UNSUPPORTED');
 const current=readJson(path.join(resolved,'package.json'));
 if(current.name!=='semver')throw new Error('SDK_PATCH_PATH_INVALID');
 if(require('semver').satisfies(current.version,'^7.8.6'))return;
 if(current.version!=='7.8.5')throw new Error('SDK_DEPENDENCY_UNSUPPORTED');
 for(const dir of [path.dirname(sdk),sdk,modules,target,dist,privateModules,scoped,resolved]) {
  const entry=fs.lstatSync(dir,{throwIfNoEntry:false});
  if(entry&&!entry.isDirectory())throw new Error('SDK_PATCH_PATH_INVALID');
 }
 // 0.1.29 also gave an SDK that inherited 7.8.5 from a consumer its own copy
 // under dist. An SDK this package owns sits in its node_modules, beside the
 // pinned 7.8.6, so it never inherits 7.8.5; only its own nested copy is replaced.
 if(resolved!==target)throw new Error('SDK_PATCH_PATH_INVALID');
 replaceNestedDependency(source,target,'semver','7.8.5','7.8.6',sdk);
}
// <root>/node_modules/@earendil-works/pi-coding-agent when every directory on
// the way is a real one (no link) and it resolves inside root; otherwise null.
export function ownedSdk(root) {
 const real=fs.realpathSync(root),sdk=path.join(root,'node_modules','@earendil-works','pi-coding-agent');
 for(const dir of [path.join(root,'node_modules'),path.join(root,'node_modules','@earendil-works'),sdk]) {
  const entry=fs.lstatSync(dir,{throwIfNoEntry:false});
  if(!entry?.isDirectory())return null;
 }
 if(fs.realpathSync(sdk)!==path.join(real,'node_modules','@earendil-works','pi-coding-agent')||
    !fs.lstatSync(path.join(sdk,'package.json'),{throwIfNoEntry:false})?.isFile())return null;
 return sdk;
}
export function repairSdkDependency(root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')) {
 root=path.resolve(root);
 const require=createRequire(path.join(root,'package.json'));
 const sdk=ownedSdk(root);
 if(!sdk)return {skipped:true};
 if(readJson(path.join(sdk,'package.json')).name!=='@earendil-works/pi-coding-agent')throw new Error('SDK_PATCH_PATH_INVALID');
 const sdkRequire=createRequire(path.join(sdk,'package.json'));
 const minimatchFile=sdkRequire.resolve('minimatch');
 const minimatchRequire=createRequire(minimatchFile);
 // Pi's shrinkwrap can override the consumer lock at install time. Repair only
 // when this root supplies the pinned replacements; other hosts need their own pins.
 const pins=readJson(path.join(root,'package.json')).dependencies;
 // minimatch 11.0.25 and later need brace-expansion ^5.1.6, so this package pins 5.1.6 and supplies it. A host
 // (Pi Web) that pins nothing still supplies 5.0.12. Either way 5.0.12 and later 5.x stay in place.
 const braceExpansion=pins?.['brace-expansion']==='5.1.6'?'5.1.6':'5.0.12';
 replaceNestedDependency(path.dirname(require.resolve('brace-expansion/package.json')),
  path.dirname(minimatchRequire.resolve('brace-expansion/package.json')),'brace-expansion','5.0.9',braceExpansion,sdk,
  version=>version.split('.')[0]==='5'&&atLeast(version,'5.0.12'));
 replaceNestedDependency(path.dirname(require.resolve('undici/package.json')),
  path.dirname(sdkRequire.resolve('undici/package.json')),'undici','8.10.2','8.12.3',sdk);
 // minimatch 11.0.0-11.0.24 and @isaacs/nonrecursive-glob-match 1.0.1-1.1.10 are affected by the 12-30/12-31
 // advisories (GHSA-p9q2-3w37-w9wr, GHSA-69rp-mmxg-f33g and others); 11.0.25 and later require a fixed glob match.
 if(pins?.minimatch)
  replaceNestedDependency(path.dirname(require.resolve('minimatch/package.json')),
   path.dirname(sdkRequire.resolve('minimatch/package.json')),'minimatch','10.2.6','11.0.31',sdk,version=>atLeast(version,'11.0.25'));
 // ws 8.0.0-8.23.3: GHSA-rx28-c24h-x234, GHSA-w7p6-25gg-jppr, GHSA-8862-65x6-997w, GHSA-25qv-j4h4-x525.
 for(const [name,unsafe,safe] of [['cross-spawn','7.0.6','7.1.2'],['ws','8.21.0','8.23.4']]) {
  if(pins?.[name])
   replaceNestedDependency(path.dirname(require.resolve(`${name}/package.json`)),
    path.dirname(sdkRequire.resolve(`${name}/package.json`)),name,unsafe,safe,sdk);
 }
 // Older Pi Web builds pin semver 7.8.5 and cannot supply this repair.
 if(pins?.semver==='7.8.6')repairSemver(require,sdk);
 return {patched:true};
}
