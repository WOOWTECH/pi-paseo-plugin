import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const repo=fileURLToPath(new URL('../',import.meta.url));

test('candidate CLI accepts only the reviewed Antigravity exception alongside the existing RC gate', {skip:process.platform!=='linux'}, t => {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ac-candidate-gate-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const pkg=path.join(temp,'package'),script=path.join(pkg,'scripts/candidate.mjs');
  fs.mkdirSync(path.dirname(script),{recursive:true});
  fs.copyFileSync(path.join(repo,'scripts/candidate.mjs'),script);
  fs.symlinkSync(path.join(repo,'src'),path.join(pkg,'src'),'dir');
  const setVersion=version=>fs.writeFileSync(path.join(pkg,'package.json'),JSON.stringify({version}));
  const call=(action,root,...args)=>{
    const child=spawnSync(process.execPath,[script,action,root,...args],{encoding:'utf8',timeout:10000,env:{HOME:temp,PATH:'/usr/bin:/bin'}});
    assert.equal(child.status,1,child.stderr||child.error?.message);
    return JSON.parse(child.stderr).code;
  };
  const absent=path.join(temp,'absent');
  for(const version of ['0.1.35-antigravity.0','0.1.28-rc.1']){
    setVersion(version);
    assert.equal(call('status',absent),'CANDIDATE_PREPARE_REQUIRED');
    assert.equal(fs.existsSync(absent),false);
  }
  for(const version of ['0.1.31','0.1.31-antigravity.1','0.1.31-antigravity.0.1','0.1.29-antigravity.0','0.1.30-antigravity.0','0.1.31-antigravity.0','0.1.32-antigravity.0','0.1.33-antigravity.0','0.1.34-antigravity.0','0.1.36-antigravity.0','0.1.31-beta.1','0.1.31-antigravity.0+build']){
    setVersion(version);
    assert.equal(call('prepare',absent),'CANDIDATE_REQUIRES_PRERELEASE',version);
    assert.equal(fs.existsSync(absent),false);
  }
  setVersion('0.1.35-antigravity.0');
  const nonempty=path.join(temp,'nonempty');fs.mkdirSync(nonempty);fs.writeFileSync(path.join(nonempty,'keep'),'sentinel');
  assert.equal(call('prepare',nonempty),'CANDIDATE_DIRECTORY_NOT_EMPTY');
  assert.equal(fs.readFileSync(path.join(nonempty,'keep'),'utf8'),'sentinel');
  const markerRoot=path.join(temp,'marker');fs.mkdirSync(markerRoot);
  fs.writeFileSync(path.join(markerRoot,'.agent-connect-candidate.json'),JSON.stringify({kind:'agent-connect-isolated-candidate',root:markerRoot,packageVersion:'0.1.28-rc.1',port:12345}));
  assert.equal(call('status',markerRoot),'CANDIDATE_MARKER_MISMATCH');
  assert.equal(call('pair',markerRoot),'CANDIDATE_PRIVATE_PAIR_REQUIRES_REVEAL');
  assert.equal(call('target',markerRoot,'unknown'),'CANDIDATE_TARGET_REQUIRED');
  const link=path.join(temp,'link');fs.symlinkSync(nonempty,link,'dir');
  assert.equal(call('prepare',link),'UNSAFE_SYMLINK');
  const occupied=path.join(temp,'occupied'),bin=path.join(occupied,'bin');fs.mkdirSync(bin,{recursive:true});
  fs.writeFileSync(path.join(occupied,'.agent-connect-candidate.json'),JSON.stringify({kind:'agent-connect-isolated-candidate',root:occupied,packageVersion:'0.1.35-antigravity.0',port:12345}));
  const touched=path.join(temp,'agy-was-run');
  fs.writeFileSync(path.join(bin,'agy'),`#!/bin/sh\ntouch '${touched}'\nexit 0\n`,{mode:0o700});
  assert.equal(call('start',occupied),'CANDIDATE_AGY_ON_PATH');
  assert.equal(fs.existsSync(touched),false,'candidate must not probe the real or fixture agy');
});
