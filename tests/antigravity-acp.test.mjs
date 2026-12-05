import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Optional exact npm 0.18.1 provider + SDK fixture. The subprocess is an ACP
// test double; it does not perform an agy login, turn, or real tool execution.
test('pinned upstream ACP provider prompts in default mode but auto-allows its unset default', { timeout: 20000 }, async t => {
  const modulePath = process.env.PI_PASEO_TEST_AGY_PROVIDER;
  if (!modulePath) { t.skip('Set PI_PASEO_TEST_AGY_PROVIDER to a bundle of the pinned upstream provider'); return; }
  const { createAntigravityProvider } = await import(pathToFileURL(modulePath));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paseo-agy-acp-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const agent = path.join(dir, 'fake-agy.cjs');
  fs.writeFileSync(agent, `
const {createInterface}=require('node:readline');
const {appendFileSync,writeFileSync}=require('node:fs');
writeFileSync(process.env.CAPTURE+'.argv',JSON.stringify({argv:process.argv.slice(2),home:process.env.HOME}));
const send=(msg)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...msg})+'\\n');
let pending;
createInterface({input:process.stdin}).on('line', line=>{
 appendFileSync(process.env.CAPTURE,line+'\\n');
 const {id,method,params,result}=JSON.parse(line);
 if(method==='initialize') send({id,result:{protocolVersion:1,agentCapabilities:{}}});
 else if(method==='session/new') {
  send({id,result:{sessionId:'native',modes:{currentModeId:'default',availableModes:[{id:'default',name:'Default'}]}}});
  send({method:'session/update',params:{sessionId:'native',update:{sessionUpdate:'available_commands_update',availableCommands:[]}}});
 } else if(method==='session/set_mode') { send({id,result:{}});
 } else if(method==='session/prompt') {
  pending=id;
  send({id:99,method:'session/request_permission',params:{sessionId:'native',toolCall:{toolCallId:'fixture',title:'Write fixture',kind:'edit',status:'pending'},options:[{optionId:'allow-once',name:'Allow once',kind:'allow_once'},{optionId:'deny',name:'Deny',kind:'reject_once'}]}});
 } else if(id===99 && result) { send({id:pending,result:{stopReason:'end_turn'}}); }
 else if(method==='session/close') send({id,result:{}});
});
`);
  const provider = createAntigravityProvider();
  assert.deepEqual(provider.command, ['agy', 'acp']);
  for (const mode of ['default', undefined]) {
    const capture = path.join(dir, mode || 'upstream-default');
    const connection = await provider.connect({ launch: { command: process.execPath, args: [agent, 'acp'], env: { CAPTURE: capture, HOME: dir } }, versions: [1], capabilities: ['permission', 'prompt.message'] });
    const events = []; connection.onEvent(event => events.push(event));
    const wait = async predicate => {
      const end = Date.now() + 8000;
      while (Date.now() < end) { const event = events.find(predicate); if (event) return event; await new Promise(r => setTimeout(r, 20)); }
      throw new Error('Timed out: ' + JSON.stringify(events));
    };
    try {
      await connection.send({ type: 'session.open', requestId: 'open', sessionId: 'test', history: 'skip',
        config: { cwd: dir, ...(mode ? { mode } : {}), env: {}, mcpServers: { pi_shared_runtime: { type: 'stdio', command: '/fixture/node', args: ['/fixture/bridge.mjs'], env: { PI_SHARED_DATA_DIR: '/fixture/pi' } } }, settings: {}, persist: false } });
      await wait(e => e.type === 'session.ready');
      await connection.send({ type: 'session.prompt', sessionId: 'test', prompt: { clientMessageId: 'prompt', delivery: 'auto', input: { type: 'message', content: [{ type: 'text', text: 'fixture' }] } } });
      if (mode) {
        const event = await wait(e => e.type === 'session.permission');
        assert.equal(event.request.actions.some(action => action.behavior === 'allow'), true);
        assert.equal(event.request.actions.some(action => action.behavior === 'deny'), true);
        await connection.send({ type: 'session.permission', sessionId: 'test', permissionId: event.request.id, response: { behavior: 'deny', selectedActionId: 'deny' } });
      }
      await wait(e => e.type === 'session.turn' && e.state === 'completed');
      const requests = fs.readFileSync(capture, 'utf8').trim().split('\n').map(line => JSON.parse(line));
      const newSession = requests.find(line => line.method === 'session/new');
      assert.equal(newSession.params.mcpServers[0].name, 'pi_shared_runtime');
      assert.equal(newSession.params.mcpServers[0].command, '/fixture/node');
      assert.deepEqual(JSON.parse(fs.readFileSync(capture + '.argv')), { argv: ['acp'], home: dir });
      const response = requests.find(line => line.id === 99);
      assert.ok(response, JSON.stringify(events) + ' ' + fs.readFileSync(capture, 'utf8'));
      assert.equal(response.result.outcome.optionId, mode ? 'deny' : 'allow-once');
      assert.equal(events.some(e => e.type === 'session.permission'), !!mode);
    } finally { await connection.close(); }
  }
});
