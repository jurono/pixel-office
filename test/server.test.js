'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
const {spawn,execFileSync}=require('node:child_process');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
test('HTTP server streams fresh registry updates and rejects foreign origins and writes',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pixel-http-'));
  const bind=net.createServer();await new Promise(r=>bind.listen(0,'127.0.0.1',r));const port=bind.address().port;await new Promise(r=>bind.close(r));
  const file=path.join(root,'.claude-flow/agents/store.json');fs.mkdirSync(path.dirname(file),{recursive:true});
  const put=agents=>fs.writeFileSync(file,JSON.stringify({agents}));
  put({a:{agentId:'a',name:'Synthetic QA',status:'idle'}});
  const worker=spawn(process.execPath,['server/index.js'],{cwd:path.resolve(__dirname,'..'),env:{...process.env,XDG_STATE_HOME:root,PIXEL_RUFLO_ROOTS:root,PIXEL_PORT:String(port),PIXEL_CODEX:path.join(root,'codex'),PIXEL_CLAUDE:path.join(root,'claude'),PIXEL_NO_OPEN:'1'},stdio:'ignore'});
  t.after(()=>{worker.kill();fs.rmSync(root,{recursive:true,force:true});});
  const url='http://127.0.0.1:'+port;let response;
  for(let i=0;i<50;i++){try{response=await fetch(url+'/api/world');break;}catch{await delay(60);}}
  assert.equal(response?.status,200);assert.equal((await response.json()).ruflo.agents,1);
  assert.equal((await fetch(url+'/api/world',{headers:{Origin:'https://example.test'}})).status,403);
  assert.equal((await fetch(url+'/api/world',{method:'POST'})).status,405);
  const abort=new AbortController();t.after(()=>abort.abort());
  const stream=await fetch(url+'/events',{signal:abort.signal});const reader=stream.body.getReader();
  const first=new TextDecoder().decode((await reader.read()).value);assert.match(first,/Synthetic QA/);
  put({a:{agentId:'a',name:'Synthetic QA',status:'busy'},b:{agentId:'b',name:'Synthetic Backend',status:'idle'}});
  execFileSync(process.execPath,[path.resolve('scripts/log-message.js'),'a','b'],{cwd:root,input:'private note'});
  const timeout=setTimeout(()=>abort.abort(),6000);t.after(()=>clearTimeout(timeout));
  let seen='';while(!seen.includes('Synthetic Backend') || !seen.includes('Content hidden')){const item=await reader.read();if(item.done)break;seen+=new TextDecoder().decode(item.value);}
  assert.match(seen,/"from":"a","to":"b"/);assert.doesNotMatch(seen,/private note/);
  assert.match(seen,/Synthetic Backend/);assert.match(seen,/busy \(registry\)/);await reader.cancel();clearTimeout(timeout);
});

test('stream scopes messages to known nodes and results to matching task IDs', t => {
  const {traffic} = require('../server/traffic');
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'pixel-feed-'));
  t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  const write = (file,data) => fs.writeFileSync(path.join(root,file),data);
  const event = to => JSON.stringify({at:new Date().toISOString(),from:'a',to,message:'hello'});
  write('pixel-messages.jsonl', ['bad',event('other'),event('b'),event('b')].join('\n'));
  write('worker.id','t1\n');
  write('worker.result','done');
  const read = previews => traffic(root,[{id:'t1',assignedTo:['a']}],new Set(['a','b']),previews);
  assert.deepEqual(read(true).map(e=>e.text).sort(),['done','hello']);
  assert.deepEqual(read(false).map(e=>e.text).sort(),['Content hidden','t1']);
  write('worker.id','other');
  assert.equal(read(true).length,1);
});
