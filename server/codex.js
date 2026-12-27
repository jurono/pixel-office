'use strict';
/**
 * codex.js — incremental parser for OpenAI Codex CLI session "rollouts"
 * (~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl). Emits the same session
 * summary shape as the Claude parser, tagged source:'codex', so Codex agents
 * appear in the same Pixel Office. Same-cwd Claude + Codex sessions share a pod.
 *
 * Public API: update(file) -> session summary (or null).
 */

const fs = require('fs');
const coco = require('./coco');

function basename(p) { return !p ? '' : p.replace(/[\\/]+$/, '').split(/[\\/]/).pop(); }
function firstWords(s, n) { return !s ? '' : String(s).replace(/\s+/g, ' ').trim().split(' ').slice(0, n).join(' '); }
function normKey(cwd) { return cwd ? cwd.toLowerCase().replace(/[\\/]+/g, '/').replace(/\/$/, '') : ''; }

function cat(name) {
  const n = (name || '').toLowerCase();
  if (/spawn_agent|send_input|wait_agent|task_assign|agent_spawn/.test(n)) return 'delegate';
  if (/apply_patch|edit|write|patch|str_replace|create/.test(n)) return 'code';
  if (/exec|shell|bash|command|\brun\b|powershell/.test(n)) return 'shell';
  if (/read|cat|view|grep|glob|search_file/.test(n)) return 'read';
  if (/web|fetch|browser|search/.test(n)) return 'web';
  return 'work';
}
function labelFor(c, name, input) {
  const s = typeof input === 'string' ? input : '';
  if (c === 'shell') {
    const m = /command:\s*"((?:[^"\\]|\\.)*)"/.exec(s);
    const cmd = m ? m[1].replace(/\\(.)/g, '$1') : '';
    return '$ ' + (firstWords(cmd, 6) || name || 'exec');
  }
  if (c === 'code') return 'editing files';
  if (c === 'read') return 'reading';
  if (c === 'web') return 'researching';
  return name || 'working…';
}

const states = new Map();
function freshCounters(s) {
  s.coco = null; s.inherited = false;
  s.cwd = ''; s.model = ''; s.metaId = '';
  s.firstTs = 0; s.lastTs = 0; s.userTurns = 0; s.msgCount = 0; s.sawAgent = false;
  s.inTok = 0; s.outTok = 0; s.cachedTok = 0; s.totalTok = 0; s.ctx = 0; s.ctxLimit = 0;
  s.pending = new Map(); s.lastMain = null; s.activity = []; s.rufloAgentId = ''; s.parentId = ''; s.nickname = ''; s.nativeSub = false; s.children=new Map(); s.spawnHints=new Map();
}
function newState(file) { const s = { file, offset: 0, buf: '', sessionId: basename(file).replace(/\.jsonl$/i, '') }; freshCounters(s); return s; }

function processLine(s, line) {
  let o; try { o = JSON.parse(line); } catch { return; }
  const t = o.timestamp ? Date.parse(o.timestamp) : 0;
  if (t) { s.lastTs = Math.max(s.lastTs, t); if (!s.firstTs) s.firstTs = t; }
  const p = o.payload || {}, pt = p.type;

  if (o.type === 'session_meta') {
    // Fork rollouts can replay the parent transcript, including its session_meta.
    if (s.metaId && p.id && p.id !== s.metaId) {
      if (s.nativeSub && s.coco) s.inherited = true;
      return;
    }
    if (p.id) s.metaId = p.id;
    if (p.cwd) s.cwd = p.cwd;
    const sub = p.source?.subagent?.thread_spawn;
    s.nativeSub = !!sub || p.thread_source === 'subagent';
    if (sub) {
      s.parentId = sub.parent_thread_id || '';
      s.nickname = String(sub.agent_nickname || sub.agent_path || '').slice(0,70);
    }
    if (!s.coco) coco.init(s, p, sub);
    return;
  }
  if (s.inherited) {
    if (pt === 'turn_aborted' || pt === 'agent_message' && p.recipient ||
        pt === 'message' && p.role === 'developer' && p.content?.[0]?.text?.startsWith('You are now a newly spawned child agent')) {
      s.inherited = false;
      if (pt === 'turn_aborted') return;
    } else return;
  }
  if (o.type === 'response_item' || o.type === 'event_msg') coco.observe(s, p, t);
  if (o.type === 'turn_context') { if (p.cwd) s.cwd = p.cwd; if (p.model) s.model = p.model; }
  else if (o.type === 'event_msg') {
    if(pt==='sub_agent_activity' && typeof p.agent_thread_id==='string') { const old=s.children.get(p.agent_thread_id)||{};const kind=String(p.kind||'').slice(0,40);const hint=s.spawnHints.get(p.event_id)||{};s.children.set(p.agent_thread_id,{id:p.agent_thread_id,name:String(p.agent_path||old.name||hint.name||'worker').split('/').pop().slice(0,70),kind,lastActivity:t,rufloAgentId:hint.rufloAgentId||old.rufloAgentId||''}); }
    if (pt === 'task_started') { if (p.model_context_window) s.ctxLimit = p.model_context_window; s.lastMain={kind:'assistant',endTurn:false,ts:t}; if(s.nativeSub)s.sawAgent=true; }
    else if (pt === 'token_count') {
      const info = p.info || p;
      if (info.model_context_window) s.ctxLimit = info.model_context_window;
      const tu = info.total_token_usage, lu = info.last_token_usage;
      if (tu) { s.inTok = tu.input_tokens || 0; s.cachedTok = tu.cached_input_tokens || 0; s.outTok = tu.output_tokens || 0; s.totalTok = tu.total_tokens || (s.inTok + s.outTok); }
      if (lu) s.ctx = lu.input_tokens || 0;
    }
    else if (pt === 'user_message') { if (!s.rufloAgentId && typeof p.message==='string') { const m=/\[RUFLO_AGENT_ID=([a-zA-Z0-9._:@/-]{1,180})\]/.exec(p.message); if(m)s.rufloAgentId=m[1]; } s.userTurns++; s.msgCount++; s.lastMain = { kind: 'user', hasPrompt: true, endTurn: false, ts: t }; }
    else if (pt === 'agent_message') { s.msgCount++; s.sawAgent = true; s.lastMain = { kind: 'assistant', endTurn: false, ts: t }; }
    else if (pt === 'task_complete' || pt === 'turn_aborted') { s.pending.clear(); s.lastMain = { kind: 'assistant', endTurn: true, ts: t }; }
  } else if (o.type === 'response_item') {
    if (pt === 'custom_tool_call' || pt === 'function_call') { const id=p.call_id||p.id; const name=[p.namespace,p.name].filter(Boolean).join('.') || 'tool'; if(p.name==='spawn_agent' && id){try{const a=typeof p.arguments==='string'?JSON.parse(p.arguments):p.arguments||{};const marker=typeof a.message==='string'?/\[RUFLO_AGENT_ID=([a-zA-Z0-9._:@/-]{1,180})\]/.exec(a.message):null;s.spawnHints.set(id,{name:String(a.task_name||'').slice(0,70),rufloAgentId:marker?.[1]||''});if(s.spawnHints.size>1000)s.spawnHints.delete(s.spawnHints.keys().next().value);}catch{}} const safeName=String(name).replace(/[^a-zA-Z0-9_.:-]/g,'_').slice(0,140); if(id){s.pending.set(id,{name:safeName,ts:t}); s.activity.push({tool:safeName,phase:'called',at:t});} s.msgCount++;s.sawAgent=true; }
    else if (pt === 'custom_tool_call_output' || pt === 'function_call_output') {const id=p.call_id||p.id; const pending=s.pending.get(id); if(pending){s.activity.push({tool:pending.name,phase:'returned',at:t,durationMs:Math.max(0,t-pending.ts)});s.pending.delete(id);} }
    else if (pt === 'message' && p.role==='assistant') {s.sawAgent=true;s.lastMain={kind:'assistant',endTurn:false,ts:t};}
    else if (pt === 'reasoning' && !s.pending.size) s.lastMain = { kind: 'assistant', endTurn: false, think: true, ts: t };
  }
  if(s.activity.length>30)s.activity.splice(0,s.activity.length-30);
}

function ingest(s) {
  let fd; try { fd = fs.openSync(s.file, 'r'); } catch { return; }
  try {
    const size = fs.fstatSync(fd).size;
    if (size < s.offset) { freshCounters(s); s.offset = 0; s.buf = ''; }
    if (size === s.offset) return;
    const len = size - s.offset, b = Buffer.allocUnsafe(len);
    fs.readSync(fd, b, 0, len, s.offset); s.offset = size;
    const lines = (s.buf + b.toString('utf8')).split('\n');
    s.buf = lines.pop();
    for (const ln of lines) if (ln) processLine(s, ln);
  } catch {} finally { fs.closeSync(fd); }
}

function summarize(s) {
  if (!s.lastTs) return null;
  if (!s.userTurns && !s.pending.size && !s.sawAgent && !(s.coco && s.lastMain)) return null;

  const mp = [...s.pending.values()].sort((a, b) => b.ts - a.ts);
  let c, tool, label;
  if (mp.length) { tool = mp[0].name; c = cat(tool); label = tool; }
  else if (s.lastMain && s.lastMain.endTurn) { c = 'idle'; label = 'idle'; }
  else if (s.lastMain && s.lastMain.hasPrompt) { c = 'think'; label = 'got a new task…'; }
  else { c = 'think'; label = 'thinking…'; }

  const ctxLimit = s.ctxLimit || 400000;
  const total = s.totalTok || (s.inTok + s.outTok);
  return {
    id: 'cx-' + (s.metaId || s.sessionId), rawSessionId: s.metaId || s.sessionId, source: 'codex',
    ...(s.coco ? { coco: { ...s.coco, events: s.coco.events.slice() } } : {}),
    name: s.nickname || undefined, nativeSub: s.nativeSub, parentSessionId: s.parentId, rufloAgentId: s.rufloAgentId, activity: s.activity.slice(), childEvents:[...s.children.values()], evidence: 'Codex transcript',
    project: basename(s.cwd) || 'codex', projectKey: normKey(s.cwd) || ('cx:' + s.sessionId),
    cwd: s.cwd, branch: '', model: s.model || 'gpt', version: '',
    act: c, tool: tool || null, label, lastActivity: s.lastTs, startedAt: s.firstTs,
    turns: s.userTurns, hasSidechain: false, subAgents: [],
    usage: {
      input: s.inTok, output: s.outTok, cacheRead: s.cachedTok, cacheCreate: 0,
      total, requests: Math.max(s.userTurns, s.sawAgent ? 1 : 0), cost: null,
      ctx: s.ctx, ctxLimit, ctxPct: ctxLimit ? Math.min(1, s.ctx / ctxLimit) : 0,
    },
  };
}

function update(file) {
  let s = states.get(file);
  if (!s) { s = newState(file); states.set(file, s); }
  ingest(s);
  return summarize(s);
}

function expandChildren(sessions) {
  const byId=new Map(sessions.filter(s=>s.source==='codex').map(s=>[s.rawSessionId,s]));
  const output=sessions.map(s=>({...s,childEvents:undefined}));
  for(const parent of sessions) for(const child of parent.childEvents||[]) {
    const existing=byId.get(child.id);
    if(existing) {const copy=output.find(s=>s.id===existing.id);if(copy&&!copy.rufloAgentId)copy.rufloAgentId=child.rufloAgentId;continue;}
    if(byId.has(child.id))continue;
    const inactive=/complete|finish|done|closed|error|fail|abort|interrupt|cancel|stop|terminat/i.test(child.kind);
    const row={id:'cx-'+child.id,rawSessionId:child.id,source:'codex',name:child.name,project:parent.project,projectKey:parent.projectKey,cwd:parent.cwd,nativeSub:true,parentSessionId:parent.rawSessionId,rufloAgentId:child.rufloAgentId,act:'idle',label:'Lifecycle: '+(child.kind||'unknown')+' (no worker transcript)',evidence:'Codex lifecycle only',lifecycleOnly:true,lastActivity:child.lastActivity,startedAt:child.lastActivity,lifecycleStatus:inactive?'ended':'reported active',usage:null,activity:[],subAgents:[]};output.push(row);byId.set(child.id,row);
  }
  return coco.decorate(output);
}
module.exports = { update, expandChildren };
