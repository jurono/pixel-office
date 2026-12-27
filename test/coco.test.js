'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const codex = require('../server/codex');

test('Coco keeps distinct fork identities, live handoffs and safe activity', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'coco-test-'));
  t.after(() => fs.rmSync(temp, { recursive:true, force:true }));
  const cwd = process.env.PIXEL_COCO || path.join(os.homedir(),'ai-stuff','coco');
  const add = (file, type, payload) => fs.appendFileSync(file, JSON.stringify({
    timestamp: new Date().toISOString(), type, payload,
  })+'\n');
  const main = path.join(temp,'main'), child = path.join(temp,'child');
  add(main,'session_meta',{id:'main',cwd});
  add(main,'response_item',{type:'message',role:'user',content:[{text:'# AGENTS.md /SI-Ignore'}]});
  add(main,'response_item',{type:'message',role:'user',content:[{text:'Run SI-Decide --deep confidential'}]});
  add(main,'event_msg',{type:'task_started'});
  add(child,'session_meta',{id:'research',cwd,source:{subagent:{thread_spawn:{
    agent_path:'/root/research',parent_thread_id:'main',agent_nickname:'Hilbert',
  }}}});
  add(child,'session_meta',{id:'main',cwd});
  add(child,'response_item',{type:'function_call',name:'spawn_agent',call_id:'old'});
  add(child,'event_msg',{type:'turn_aborted'});
  add(child,'event_msg',{type:'task_started'});
  add(child,'response_item',{type:'agent_message',author:'/root',recipient:'/root/research',
    content:[{text:'Message Type: NEW_TASK\nPayload: confidential'}]});
  const read=()=>codex.expandChildren([codex.update(child),codex.update(main)]);
  const [worker,lead]=read();
  assert.equal(lead.name,'Coordinator');
  assert.equal(worker.id,'cx-research');
  assert.equal(worker.parentSessionId,'main');
  assert.equal(worker.name,'research');
  assert.equal(worker.coco.workflow,'SI-Decide');
  assert.equal(worker.coco.events.length,1);
  assert.equal(worker.coco.events[0].from,'Coordinator');
  assert.equal(worker.coco.events[0].to,'research');
  assert.equal(worker.tool,null);
  add(child,'response_item',{type:'custom_tool_call',name:'exec',call_id:'new',input:'tools.web__run("confidential")'});
  assert.equal(read()[0].label,'Web research');
  assert.doesNotMatch(JSON.stringify(read()),/confidential|SI-Ignore|spawn_agent/);
  add(child,'event_msg',{type:'task_complete'});
  assert.equal(read()[0].act,'idle');
  assert.equal(read()[0].coco.events.length,3);
  const other=path.join(temp,'other');
  add(other,'session_meta',{id:'other',cwd:temp});
  add(other,'event_msg',{type:'user_message',message:'SI-Decide'});
  assert.equal(codex.update(other).coco,undefined);
});
