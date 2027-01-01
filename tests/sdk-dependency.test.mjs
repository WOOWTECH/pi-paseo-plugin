import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {repairSdkDependency} from '../bin/repair-sdk-dependency.mjs';
const write=(file,content)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof content==='string'?content:JSON.stringify(content));};
const versionAt=dir=>JSON.parse(fs.readFileSync(path.join(dir,'package.json'))).version;
function fixture(t,version='5.0.9') {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'pi-paseo-sdk-patch-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const sdk=path.join(root,'node_modules/@earendil-works/pi-coding-agent');
 const target=path.join(sdk,'node_modules/brace-expansion');const source=path.join(root,'node_modules/brace-expansion');
 const targetUndici=path.join(sdk,'node_modules/undici');const sourceUndici=path.join(root,'node_modules/undici');
 const minimatch=path.join(sdk,'node_modules/minimatch');
 for(const d of [target,source,targetUndici,sourceUndici,minimatch])fs.mkdirSync(d,{recursive:true});
 fs.writeFileSync(path.join(root,'package.json'),'{}');fs.writeFileSync(path.join(sdk,'package.json'),'{"name":"@earendil-works/pi-coding-agent"}');
 fs.writeFileSync(path.join(target,'package.json'),JSON.stringify({name:'brace-expansion',version,main:'index.cjs'}));fs.writeFileSync(path.join(target,'index.cjs'),'exports.expand=()=>["old"];');
 fs.writeFileSync(path.join(source,'package.json'),'{"name":"brace-expansion","version":"5.0.12","main":"index.cjs"}');fs.writeFileSync(path.join(source,'index.cjs'),'exports.expand=()=>["a","b"];');
 fs.writeFileSync(path.join(targetUndici,'package.json'),'{"name":"undici","version":"8.10.2","main":"index.cjs"}');fs.writeFileSync(path.join(targetUndici,'index.cjs'),'exports.version="8.10.2";');
 fs.writeFileSync(path.join(sourceUndici,'package.json'),'{"name":"undici","version":"8.12.3","main":"index.cjs"}');fs.writeFileSync(path.join(sourceUndici,'index.cjs'),'exports.version="8.12.3";');
 fs.writeFileSync(path.join(minimatch,'package.json'),'{"main":"index.cjs"}');fs.writeFileSync(path.join(minimatch,'index.cjs'),'exports.braceExpand=require("brace-expansion").expand;');
 return {root,target,source,targetUndici,sourceUndici,sdk,minimatch};
}
// The plugin pins minimatch 11.0.31 (and the brace-expansion 5.1.6 it needs) beside Pi 1.0.0's private 10.2.6. With
// `nested`, npm put the plugin's copy and its new dependency under the plugin, below a consumer that holds the SDK.
function minimatchFixture(t,{sdkVersion='10.2.6',nested=false}={}) {
 const f=fixture(t),plugin=nested?path.join(f.root,'node_modules/@woowtech/pi-paseo'):f.root;
 write(path.join(plugin,'package.json'),{name:'@woowtech/pi-paseo',dependencies:{'brace-expansion':'5.1.6',minimatch:'11.0.31'}});
 write(path.join(f.source,'package.json'),{name:'brace-expansion',version:'5.1.6',main:'index.cjs'});
 write(path.join(f.minimatch,'package.json'),{name:'minimatch',version:sdkVersion,main:'index.cjs'});
 write(path.join(f.minimatch,'index.cjs'),`exports.version=${JSON.stringify(sdkVersion)};exports.braceExpand=require("brace-expansion").expand;`);
 const source=path.join(plugin,'node_modules/minimatch'),glob=path.join(plugin,'node_modules/@isaacs/nonrecursive-glob-match');
 write(path.join(source,'package.json'),{name:'minimatch',version:'11.0.31',main:'index.cjs',dependencies:{'@isaacs/nonrecursive-glob-match':'^1.1.14','brace-expansion':'^5.1.6'}});
 write(path.join(source,'index.cjs'),'const {Matcher}=require("@isaacs/nonrecursive-glob-match");exports.version="11.0.31";exports.braceExpand=require("brace-expansion").expand;exports.minimatch=(p,pattern)=>new Matcher(pattern).match(p);');
 write(path.join(glob,'package.json'),{name:'@isaacs/nonrecursive-glob-match',version:'1.1.14',main:'index.cjs'});
 write(path.join(glob,'index.cjs'),'exports.Matcher=class{constructor(p){this.p=p}match(s){return this.p==="*"||this.p===s}};');
 return {...f,plugin,glob};
}
test('repairs the shrinkwrapped private SDK dependency before a fresh import and is idempotent',t=>{
 const f=fixture(t);assert.deepEqual(repairSdkDependency(f.root),{patched:true});
 const require=createRequire(path.join(f.sdk,'package.json'));assert.deepEqual(require('minimatch').braceExpand('{a,b}'),['a','b']);
 assert.equal(JSON.parse(fs.readFileSync(path.join(f.targetUndici,'package.json'))).version,'8.12.3');
 assert.equal(require('undici').version,'8.12.3');
 assert.equal(JSON.parse(fs.readFileSync(path.join(f.target,'package.json'))).version,'5.0.12');
 assert.deepEqual(repairSdkDependency(f.root),{patched:true});
 assert.deepEqual(fs.readdirSync(path.dirname(f.target)).sort(),['brace-expansion','minimatch','undici']);
});
test('unknown dependency versions fail closed without replacing existing files',t=>{
 const f=fixture(t,'6.0.0');assert.throws(()=>repairSdkDependency(f.root),/SDK_DEPENDENCY_UNSUPPORTED/);
 assert.equal(JSON.parse(fs.readFileSync(path.join(f.target,'package.json'))).version,'6.0.0');
});
test('current SDK fixed dependency updates are retained without replacement or downgrade',t=>{
 const f=fixture(t,'5.0.13');
 write(path.join(f.targetUndici,'package.json'),{name:'undici',version:'8.12.4',main:'index.cjs'});
 const before=[f.target,f.targetUndici].map(p=>fs.statSync(p).ino);
 assert.deepEqual(repairSdkDependency(f.root),{patched:true});
 assert.equal(versionAt(f.target),'5.0.13');assert.equal(versionAt(f.targetUndici),'8.12.4');
 assert.deepEqual([f.target,f.targetUndici].map(p=>fs.statSync(p).ino),before);
 for(const version of ['8.12.2','9.0.0','8.12.4-beta.1']){
  write(path.join(f.targetUndici,'package.json'),{name:'undici',version,main:'index.cjs'});
  assert.throws(()=>repairSdkDependency(f.root),/SDK_DEPENDENCY_UNSUPPORTED/);
  assert.equal(versionAt(f.targetUndici),version);
 }
});
test('a redirected repair target cannot replace external files',t=>{
 const f=fixture(t);fs.rmSync(f.target,{recursive:true});fs.symlinkSync(f.source,f.target,'dir');
 // A version already patched is harmless and requires no replacement.
 fs.writeFileSync(path.join(f.source,'package.json'),'{"name":"brace-expansion","version":"5.0.9","main":"index.cjs"}');
 assert.throws(()=>repairSdkDependency(f.root),/SDK_PATCH_SOURCE_INVALID|SDK_PATCH_PATH_INVALID/);
 assert.equal(fs.lstatSync(f.target).isSymbolicLink(),true);
});
test('replaces the private minimatch 10 with the pinned 11.0.31, whose new dependency resolves from the SDK',t=>{
 const f=minimatchFixture(t);assert.deepEqual(repairSdkDependency(f.plugin),{patched:true});
 const require=createRequire(path.join(f.sdk,'package.json')),minimatch=require('minimatch');
 assert.equal(minimatch.version,'11.0.31');assert.equal(versionAt(f.minimatch),'11.0.31');
 assert.equal(versionAt(f.target),'5.1.6','minimatch 11.0.31 loads the brace-expansion 5.1.6 the package pins');
 assert.equal(minimatch.minimatch('extensions/keep.ts','*'),true);assert.deepEqual(minimatch.braceExpand('{a,b}'),['a','b']);
 assert.deepEqual(repairSdkDependency(f.plugin),{patched:true});
 assert.deepEqual(fs.readdirSync(path.dirname(f.minimatch)).sort(),['brace-expansion','minimatch','undici']);
});
// Every file, link and mode below dir, to show that nothing there changed.
function snapshot(dir) {
 return fs.readdirSync(dir,{recursive:true}).map(String).sort().map(name=>{
  const file=path.join(dir,name),entry=fs.lstatSync(file);
  return [name,entry.mode,entry.isSymbolicLink()?fs.readlinkSync(file):entry.isFile()?fs.readFileSync(file,'utf8'):null];
 });
}
test('an SDK that npm hoisted beside this package into a consumer is the consumer\'s and is not changed',t=>{
 // 0.1.29 replaced this SDK's private minimatch once npm had hoisted the new dependency.
 const f=minimatchFixture(t,{nested:true}),before=snapshot(f.root);
 assert.deepEqual(repairSdkDependency(f.plugin),{skipped:true});
 fs.renameSync(path.dirname(f.glob),path.join(f.root,'node_modules/@isaacs'));
 const hoisted=snapshot(f.root);
 assert.deepEqual(repairSdkDependency(f.plugin),{skipped:true});
 assert.deepEqual(snapshot(f.root),hoisted);
 assert.equal(versionAt(f.minimatch),'10.2.6');assert.equal(versionAt(f.target),'5.0.9');assert.equal(versionAt(f.targetUndici),'8.10.2');
 assert.notDeepEqual(before,hoisted);
});
test('a later Pi with patched minimatch is kept and unknown minimatch versions fail closed',t=>{
 // 11.0.0-11.0.24 are affected by the 12-30/12-31 advisories: the earlier pin 11.0.10 is no longer kept.
 for(const [sdkVersion,error] of [['11.0.25',null],['11.0.32',null],['11.0.24',/SDK_DEPENDENCY_UNSUPPORTED/],['11.0.10',/SDK_DEPENDENCY_UNSUPPORTED/],['11.0.3',/SDK_DEPENDENCY_UNSUPPORTED/],['12.0.0',null],['10.2.5',/SDK_DEPENDENCY_UNSUPPORTED/],['11.0.0',/SDK_DEPENDENCY_UNSUPPORTED/]]) {
  const f=minimatchFixture(t,{sdkVersion});
  if(error)assert.throws(()=>repairSdkDependency(f.plugin),error);else assert.deepEqual(repairSdkDependency(f.plugin),{patched:true});
  assert.equal(createRequire(path.join(f.sdk,'package.json'))('minimatch').version,sdkVersion);
 }
});
test('a root that does not pin minimatch, like the Pi Web host, keeps the SDK copy it shipped',t=>{
 const f=fixture(t);write(path.join(f.minimatch,'package.json'),{name:'minimatch',version:'10.2.6',main:'index.cjs'});
 assert.deepEqual(repairSdkDependency(f.root),{patched:true});
 assert.equal(versionAt(f.minimatch),'10.2.6');assert.equal(versionAt(f.target),'5.0.12');assert.equal(versionAt(f.targetUndici),'8.12.3');
});
test('ws 8.21.0 in an owned SDK is replaced with the pinned 8.23.4; 8.23.1 and other unknown versions fail closed',t=>{
 for(const [sdkVersion,expected] of [['8.21.0','8.23.4'],['8.23.4','8.23.4'],['8.24.0','8.24.0'],['8.23.1',/SDK_DEPENDENCY_UNSUPPORTED/],['8.20.0',/SDK_DEPENDENCY_UNSUPPORTED/]]) {
  const f=fixture(t),source=path.join(f.root,'node_modules/ws'),target=path.join(f.sdk,'node_modules/ws');
  write(path.join(f.root,'package.json'),{dependencies:{ws:'8.23.4'}});
  write(path.join(source,'package.json'),{name:'ws',version:'8.23.4'});
  write(path.join(target,'package.json'),{name:'ws',version:sdkVersion});
  if(expected instanceof RegExp){assert.throws(()=>repairSdkDependency(f.root),expected);assert.equal(versionAt(target),sdkVersion);}
  else {assert.deepEqual(repairSdkDependency(f.root),{patched:true});assert.equal(versionAt(target),expected);}
 }
 const f=fixture(t),source=path.join(f.root,'node_modules/ws');
 write(path.join(f.root,'package.json'),{dependencies:{ws:'8.23.4'}});
 write(path.join(source,'package.json'),{name:'ws',version:'8.23.1'});
 write(path.join(f.sdk,'node_modules/ws/package.json'),{name:'ws',version:'8.21.0'});
 assert.throws(()=>repairSdkDependency(f.root),/SDK_PATCH_SOURCE_INVALID/,'the replacement must be exactly 8.23.4');
});
test('brace-expansion: a package pinning 5.1.6 must supply 5.1.6; a host that pins nothing keeps supplying 5.0.12',t=>{
 const f=fixture(t);
 write(path.join(f.root,'package.json'),{dependencies:{'brace-expansion':'5.1.6'}});
 assert.throws(()=>repairSdkDependency(f.root),/SDK_PATCH_SOURCE_INVALID/,'source is 5.0.12');
 assert.equal(versionAt(f.target),'5.0.9');
 write(path.join(f.source,'package.json'),{name:'brace-expansion',version:'5.1.6',main:'index.cjs'});
 assert.deepEqual(repairSdkDependency(f.root),{patched:true});assert.equal(versionAt(f.target),'5.1.6');
 // A host SDK that already carries 5.0.12 (Pi Web 0.25/0.26) is left alone even when this package pins 5.1.6.
 const g=fixture(t,'5.0.12');
 write(path.join(g.root,'package.json'),{dependencies:{'brace-expansion':'5.1.6'}});
 const before=fs.statSync(g.target).ino;
 assert.deepEqual(repairSdkDependency(g.root),{patched:true});
 assert.equal(versionAt(g.target),'5.0.12');assert.equal(fs.statSync(g.target).ino,before);
});
function semverFixture(t,version,pin='7.8.6') {
 const f=fixture(t);
 const source=path.join(f.root,'node_modules/semver'),target=path.join(f.sdk,'node_modules/semver');
 write(path.join(f.root,'package.json'),{dependencies:{semver:pin}});
 fs.cpSync(path.dirname(createRequire(import.meta.url).resolve('semver/package.json')),source,{recursive:true});
 if(pin!=='7.8.6')write(path.join(source,'package.json'),{name:'semver',version:pin});
 write(path.join(target,'package.json'),{name:'semver',version});
 write(path.join(target,'index.js'),'module.exports="original"');
 return {...f,source,target,load:()=>createRequire(path.join(f.sdk,'package.json'))('semver')};
}
test('semver repair replaces 7.8.5 once and retains later stable 7.x releases',t=>{
 for(const version of ['7.8.5','7.8.6','7.8.7','7.10.0','7.8.6+build.1']) {
  const f=semverFixture(t,version);
  repairSdkDependency(f.root);
  if(version==='7.8.5')assert.equal(f.load().satisfies('7.8.6','^7.8.6'),true);
  else assert.equal(f.load(),'original');
  assert.equal(versionAt(f.target),version==='7.8.5'?'7.8.6':version);
  const before=fs.statSync(f.target).ino;
  repairSdkDependency(f.root);
  assert.equal(fs.statSync(f.target).ino,before);
 }
});
test('semver repair refuses unknown versions and a mismatched replacement',t=>{
 for(const version of ['7.8.4','7.8.7-beta.1','8.0.0','7.08.6']) {
  const f=semverFixture(t,version);
  assert.throws(()=>repairSdkDependency(f.root),/SDK_DEPENDENCY_UNSUPPORTED/);
  assert.equal(f.load(),'original');
 }
 const f=semverFixture(t,'7.8.5');
 write(path.join(f.source,'package.json'),{name:'semver',version:'7.8.5'});
 assert.throws(()=>repairSdkDependency(f.root),/SDK_PATCH_SOURCE_INVALID/);
 assert.equal(f.load(),'original');
});
function inheritedSemver(t) {
 const f=fixture(t),plugin=path.join(f.root,'node_modules/@woowtech/pi-paseo');
 const parent=path.join(f.root,'node_modules/semver'),target=path.join(f.sdk,'node_modules/semver');
 write(path.join(f.root,'package.json'),{dependencies:{semver:'7.8.5'}});
 write(path.join(parent,'package.json'),{name:'semver',version:'7.8.5'});
 write(path.join(parent,'index.js'),'module.exports="parent"');
 write(path.join(plugin,'package.json'),{dependencies:{semver:'7.8.6'}});
 const source=path.join(plugin,'node_modules/semver');
 fs.cpSync(path.dirname(createRequire(import.meta.url).resolve('semver/package.json')),source,{recursive:true});
 const scoped=path.join(f.sdk,'dist/node_modules/semver');
 write(path.join(f.sdk,'dist/core/package-manager.js'),'');
 write(path.join(f.sdk,'dist/utils/version-check.js'),'');
 return {...f,plugin,parent,target,source,scoped};
}
test('a consumer\'s SDK that inherits its semver 7.8.5 is not given a copy: nothing outside this package changes',t=>{
 // 0.1.29 added dist/node_modules/semver to this SDK; since 0.1.30 the SDK is the consumer's.
 const f=inheritedSemver(t),before=snapshot(f.root);
 assert.deepEqual(repairSdkDependency(f.plugin),{skipped:true});
 assert.deepEqual(snapshot(f.root),before);
 assert.equal(fs.existsSync(f.scoped),false);
 assert.equal(createRequire(path.join(f.sdk,'dist/core/package-manager.js'))('semver'),'parent');
});
test('a semver 7.8.5 the owned SDK loads from anywhere but its own node_modules/semver is refused, not replaced',t=>{
 const f=semverFixture(t,'7.8.6'),other=path.join(f.sdk,'dist/node_modules/semver');
 repairSdkDependency(f.root); // Settle the unrelated repairs first.
 write(path.join(other,'package.json'),{name:'semver',version:'7.8.5'});
 const before=snapshot(f.sdk);
 assert.throws(()=>repairSdkDependency(f.root),/SDK_PATCH_PATH_INVALID/);
 assert.deepEqual(snapshot(f.sdk),before);
});
test('an SDK reached through a linked node_modules, as Native and the containers link Pi Web\'s, is never changed',t=>{
 const host=fixture(t),plugin=fs.mkdtempSync(path.join(os.tmpdir(),'pi-paseo-linked-'));t.after(()=>fs.rmSync(plugin,{recursive:true,force:true}));
 write(path.join(plugin,'package.json'),{name:'@woowtech/pi-paseo',dependencies:{'brace-expansion':'5.1.6',minimatch:'11.0.31',semver:'7.8.6'}});
 fs.symlinkSync(path.join(host.root,'node_modules'),path.join(plugin,'node_modules'),'dir');
 const before=snapshot(host.root);
 assert.deepEqual(repairSdkDependency(plugin),{skipped:true});
 assert.deepEqual(snapshot(host.root),before);
 assert.equal(versionAt(host.target),'5.0.9');
});
test('an SDK directory, or its scope, that is a link is not this package\'s copy',t=>{
 for(const kind of ['sdk','scope']) {
  const host=fixture(t),plugin=fs.mkdtempSync(path.join(os.tmpdir(),'pi-paseo-linked-sdk-'));t.after(()=>fs.rmSync(plugin,{recursive:true,force:true}));
  write(path.join(plugin,'package.json'),{name:'@woowtech/pi-paseo'});
  fs.mkdirSync(path.join(plugin,'node_modules',kind==='sdk'?'@earendil-works':''),{recursive:true});
  if(kind==='sdk')fs.symlinkSync(host.sdk,path.join(plugin,'node_modules/@earendil-works/pi-coding-agent'),'dir');
  else fs.symlinkSync(path.dirname(host.sdk),path.join(plugin,'node_modules/@earendil-works'),'dir');
  const before=snapshot(host.root);
  assert.deepEqual(repairSdkDependency(plugin),{skipped:true},kind);
  assert.deepEqual(snapshot(host.root),before,kind);
 }
});
test('an older Pi Web with its own 7.8.5 pin does not supply a semver repair',t=>{
 const f=semverFixture(t,'7.8.5','7.8.5');
 repairSdkDependency(f.root);
 assert.equal(f.load(),'original');
});
test('the installed Pi package manager loads the pinned semver after npm ci',()=>{
 const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
 const sdk='node_modules/@earendil-works/pi-coding-agent';
 const manager=path.join(repo,sdk,'dist/core/package-manager.js');
 assert.ok(fs.statSync(manager).isFile());
 const fromSdk=createRequire(manager);
 const semver=fromSdk('semver');
 assert.equal(fromSdk('semver/package.json').version,'7.8.6');
 assert.equal(semver.maxSatisfying(['1.0.0','1.2.3','2.0.0'],'^1.0.0'),'1.2.3');
 const lock=JSON.parse(fs.readFileSync(path.join(repo,'package-lock.json'))).packages;
 assert.equal(JSON.parse(fs.readFileSync(path.join(repo,'package.json'))).dependencies.semver,'7.8.6');
 assert.equal(lock[''].dependencies.semver,'7.8.6');
 const fromPlugin=createRequire(import.meta.url);
 assert.equal(fromPlugin('semver/package.json').version,'7.8.6');
 assert.equal(lock['node_modules/semver'].version,'7.8.6');
 assert.equal(lock[sdk+'/node_modules/semver'].version,'7.8.6');
 // A version-only change to the nested manifest would still load the old code.
 const pinned=path.dirname(fromPlugin.resolve('semver/package.json'));
 const loaded=path.dirname(fromSdk.resolve('semver/package.json'));
 assert.equal(fromSdk.resolve('semver'),path.join(loaded,'index.js'));
 for(const file of fs.readdirSync(pinned,{recursive:true})) {
  if(!file.endsWith('.js'))continue;
  const expected=fs.readFileSync(path.join(pinned,file));
  assert.ok(expected.equals(fs.readFileSync(path.join(loaded,file))),file);
 }
});
test('the installed Pi SDK matches globs with the minimatch 11 that the lockfile records',async t=>{
 // npm ci installs Pi 1.0.0's shrinkwrapped copies; its postinstall must leave the tree npm audit reads.
 const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
 const lock=JSON.parse(fs.readFileSync(path.join(repo,'package-lock.json'))).packages;
 const sdk=path.join(repo,'node_modules/@earendil-works/pi-coding-agent');
 for(const name of ['minimatch','brace-expansion','undici','cross-spawn','ws']) {
  const key=`node_modules/@earendil-works/pi-coding-agent/node_modules/${name}`;
  assert.equal(versionAt(path.join(repo,key)),lock[key].version,key);
 }
 assert.equal(lock['node_modules/@earendil-works/pi-coding-agent/node_modules/minimatch'].version,'11.0.31');
 const glob=createRequire(path.join(sdk,'node_modules/minimatch/package.json')).resolve('@isaacs/nonrecursive-glob-match');
 assert.equal(path.relative(path.join(repo,'node_modules/@isaacs/nonrecursive-glob-match'),glob).startsWith('..'),false);
 assert.equal(versionAt(path.join(repo,'node_modules/@isaacs/nonrecursive-glob-match')),lock['node_modules/@isaacs/nonrecursive-glob-match'].version);
 const load=file=>import(pathToFileURL(path.join(sdk,'dist/core',file)).href);
 const [{DefaultPackageManager},{SettingsManager},{resolveModelScopeFromModels}]=await Promise.all(['package-manager.js','settings-manager.js','model-resolver.js'].map(load));
 const models=[{provider:'anthropic',id:'claude-sonnet-4-5'},{provider:'anthropic',id:'claude-opus-4-1'},{provider:'openai',id:'gpt-5.1-codex'},{provider:'openai',id:'gpt-5.1'}];
 const scope=resolveModelScopeFromModels(['anthropic/*SONNET*','*codex*:high','openai/gpt-5.?','none/*'],models);
 assert.deepEqual(scope.scopedModels.map(s=>`${s.model.provider}/${s.model.id}${s.thinkingLevel?':'+s.thinkingLevel:''}`),
  ['anthropic/claude-sonnet-4-5','openai/gpt-5.1-codex:high','openai/gpt-5.1']);
 assert.deepEqual(scope.diagnostics.map(d=>d.pattern),['none/*']);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pi-paseo-sdk-glob-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const agentDir=path.join(dir,'agent'),cwd=path.join(dir,'work'),pkg=path.join(dir,'pkg');fs.mkdirSync(agentDir);fs.mkdirSync(cwd);
 for(const file of ['extensions/keep.ts','extensions/skip.ts','extensions/nested/index.ts'])write(path.join(pkg,file),'export default function () {}\n');
 for(const skill of ['alpha','beta'])write(path.join(pkg,'skills',skill,'SKILL.md'),`---\nname: ${skill}\ndescription: Fixture skill ${skill}\n---\n`);
 write(path.join(pkg,'package.json'),{name:'glob-fixture',version:'1.0.0',pi:{extensions:['./extensions'],skills:['./skills']}});
 write(path.join(agentDir,'settings.json'),{packages:[{source:pkg,extensions:['extensions/*.ts','!**/skip.ts'],skills:['!skills/b*']}]});
 const resolved=await new DefaultPackageManager({cwd,agentDir,settingsManager:SettingsManager.create(cwd,agentDir)}).resolve();
 // The SDK also discovers this machine's user skills. Check the fixture package's
 // glob results without treating unrelated user resources as package members.
 const enabled=type=>resolved[type].filter(r=>!path.relative(pkg,r.path).startsWith('..'+path.sep)).map(r=>[path.relative(pkg,r.path),r.enabled]);
 assert.deepEqual(enabled('extensions'),[['extensions/keep.ts',true],['extensions/nested/index.ts',false],['extensions/skip.ts',false]]);
 assert.deepEqual(enabled('skills'),[['skills/alpha/SKILL.md',true],['skills/beta/SKILL.md',false]]);
});
