import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {installPersistedConfig} from './helpers/paseo-config.mjs';
import {configureProviders} from '../src/provider-launchers.mjs';

test('explicit Antigravity HOME survives activation and is reversible without changing other provider homes', async t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'paseo-agy-home-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const scoped=path.join(root,'daemon-home'), session=path.join(root,'session-home'), configHome=path.join(root,'config');
  for(const dir of [scoped,session,configHome])fs.mkdirSync(dir,{mode:0o700});
  fs.writeFileSync(path.join(scoped,'marker'),'scoped',{mode:0o600});
  fs.writeFileSync(path.join(session,'marker'),'session',{mode:0o600});
  const persisted=await import(pathToFileURL(installPersistedConfig('0.18.1',root)).href);
  const launchModule=path.join(root,'node_modules/@getpaseo/server/dist/server/server/agent/provider-launch-config.js');
  const {createProviderEnv}=await import(pathToFileURL(launchModule).href);
  const loc={home:scoped,agentDir:path.join(root,'agent')};
  const launchers=Object.fromEntries(['claude','codex','pi'].map(name=>[name,{startup:'missing',command:null}]));
  const initial=configureProviders({},launchers,loc,{});
  const originalOthers=structuredClone(initial);
  initial.antigravity={env:{HOME:session,CUSTOM:'keep'},enabled:true};
  persisted.savePersistedConfig(configHome,{agents:{providers:initial}});
  let config=persisted.readPersistedConfig(configHome);
  const activated=configureProviders(config.agents.providers,launchers,loc,{});
  assert.deepEqual(activated.antigravity,initial.antigravity,'existing explicit HOME must not be overwritten');
  for(const name of ['claude','codex','pi'])assert.deepEqual(activated[name],originalOthers[name]);
  const baseEnv={HOME:scoped,PATH:'/usr/bin:/bin'};
  const childHome = settings => {
    const env=createProviderEnv({baseEnv,runtimeSettings:settings});
    return JSON.parse(execFileSync(process.execPath,['-e',
      "const fs=require('node:fs');const path=require('node:path');process.stdout.write(JSON.stringify({home:process.env.HOME,marker:fs.readFileSync(path.join(process.env.HOME,'marker'),'utf8')}))"],{env,encoding:'utf8'}));
  };
  assert.deepEqual(childHome({env:activated.antigravity.env}),{home:session,marker:'session'});
  for(const name of ['claude','codex','pi'])assert.deepEqual(childHome({env:activated[name].env}),{home:scoped,marker:'scoped'});
    await t.test('pinned upstream ACP provider passes the configured HOME to a fake agy', {timeout:15000}, async st => {
    const modulePath=process.env.PI_PASEO_TEST_AGY_PROVIDER;
    if(!modulePath){st.skip('Set PI_PASEO_TEST_AGY_PROVIDER to the pinned upstream provider bundle');return;}
    const {createAntigravityProvider}=await import(pathToFileURL(modulePath));
    const fake=path.join(root,'fake-agy.cjs'), capture=path.join(root,'capture.json');
    fs.writeFileSync(fake,`
const fs=require('node:fs');
fs.writeFileSync(process.env.CAPTURE,JSON.stringify({home:process.env.HOME,argv:process.argv.slice(2)}));
const send=x=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...x})+'\\n');
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const {id,method}=JSON.parse(line);
 if(method==='initialize')send({id,result:{protocolVersion:1,agentCapabilities:{}}});
 else if(method==='session/new'){
  send({id,result:{sessionId:'fake',modes:{currentModeId:'default',availableModes:[{id:'default',name:'Default'}]}}});
  send({method:'session/update',params:{sessionId:'fake',update:{sessionUpdate:'available_commands_update',availableCommands:[]}}});
 }
 else if(method==='session/set_mode')send({id,result:{}});
 else if(method==='session/close')send({id,result:{}});
});
`,{mode:0o600});
    const env=createProviderEnv({baseEnv:{...baseEnv,CAPTURE:capture},runtimeSettings:{env:activated.antigravity.env}});
    const connection=await createAntigravityProvider().connect({launch:{command:process.execPath,args:[fake,'acp'],env},versions:[1],capabilities:['permission','prompt.message']});
    try {
      const events=[];connection.onEvent(event=>events.push(event));
      await connection.send({type:'session.open',requestId:'open',sessionId:'fixture',history:'skip',config:{cwd:root,mode:'default',env:{},mcpServers:{},settings:{},persist:false}});
      const deadline=Date.now()+8000;
      while(!events.some(event=>event.type==='session.ready')&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,20));
      assert.ok(events.some(event=>event.type==='session.ready'),'fake ACP session did not start');
      assert.deepEqual(JSON.parse(fs.readFileSync(capture,'utf8')),{home:session,argv:['acp']});
    } finally { await connection.close(); }
  });
  // User opts out by removing only HOME; unrelated provider settings survive.
  delete config.agents.providers.antigravity.env.HOME;
  persisted.savePersistedConfig(configHome,config);
  config=persisted.readPersistedConfig(configHome);
  assert.equal(config.agents.providers.antigravity.env.CUSTOM,'keep');
  assert.deepEqual(childHome({env:config.agents.providers.antigravity.env}),{home:scoped,marker:'scoped'});
  assert.equal(fs.readFileSync(path.join(scoped,'marker'),'utf8'),'scoped');
  assert.equal(fs.readFileSync(path.join(session,'marker'),'utf8'),'session');
});
