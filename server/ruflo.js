'use strict';
/** Read-only adapter for Ruflo's project-local registry (verified against upstream 3.88.x).
 * Registry assignment is not execution evidence. Never start, mutate, or stop Ruflo.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { traffic } = require('./traffic');
const FILES = {
  agents: '.claude-flow/agents/store.json', hive: '.claude-flow/agents.json',
  tasks: '.claude-flow/tasks/store.json', swarms: '.claude-flow/swarm/swarm-state.json',
};
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_ROOTS = 64;
const ageLimit = 45 * 60 * 1000;
const asObject = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {};
const entries = v => Object.entries(asObject(v)).filter(([, x]) => x && typeof x === 'object' && !Array.isArray(x));
const str = (v, max=180) => typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max) : '';
const time = v => typeof v === 'string' ? Date.parse(v) || 0 : typeof v === 'number' && Number.isFinite(v) ? v : 0;
const array = v => Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
const hash = v => crypto.createHash('sha256').update(v).digest('hex').slice(0, 12);
const clean = v => str(v, 120).replace(/[^a-zA-Z0-9._:@/-]/g, '_');
const rootKey = root => 'rf-' + hash(root);
const normalize = (v, aliases) => {const k=str(v).toLowerCase();return Object.hasOwn(aliases,k)?aliases[k]:k||'unknown';};
const taskStatus = v => normalize(v,{running:'in_progress','in-progress':'in_progress',inprogress:'in_progress',done:'completed',complete:'completed',canceled:'cancelled'});
const activeTask = t => t.status === 'pending' || t.status === 'in_progress' || t.status === 'blocked';
const agentStatus = v => normalize(v,{working:'busy',running:'busy',active:'busy',ready:'idle',waiting:'idle',stopped:'terminated',offline:'terminated',inactive:'terminated'});

// Avoid exposing raw store records, prompt/result content, config or credentials.
// Task descriptions are off until the operator explicitly enables them.
function taskRow(key, raw, showDescriptions) {
  const id = str(raw.taskId || key, 180);
  return { id, title: showDescriptions ? str(raw.description, 500) || id : str(raw.type, 100) ? `${str(raw.type,100)} · ${id}` : id,
    status: taskStatus(raw.status), priority: str(raw.priority, 32), progress: typeof raw.progress === 'number' && Number.isFinite(raw.progress) ? Math.min(100, Math.max(0, raw.progress)) : null,
    assignedTo: array(raw.assignedTo).map(x => str(x)), swarmId: str(raw.swarmId), createdAt: time(raw.createdAt), startedAt: time(raw.startedAt), completedAt: time(raw.completedAt) };
}
function rootCandidates(configured, sessions, cwd, stateHome) {
  const roots = new Set();
  function add(p) { if (!p || typeof p !== 'string' || roots.size >= MAX_ROOTS) return; try { const real = fs.realpathSync(path.resolve(p)); if (fs.statSync(real).isDirectory()) roots.add(real); } catch {} }
  for (const p of configured) add(p);
  // Auto-discover only actual store directories on ancestors of observed cwd.
  for (const p of [cwd, ...sessions.map(s => s.cwd)]) {
    if (!p || typeof p !== 'string' || !path.isAbsolute(p)) continue;
    let candidate = p;
    for (let i=0; i<12; i++) {
      if (fs.existsSync(path.join(candidate, '.claude-flow'))) add(candidate);
      // Worktree .git file provides the real shared repo root; no shell command.
      try {
        const gitFile=path.join(candidate,'.git');
        if (fs.statSync(gitFile).isFile() && fs.statSync(gitFile).size < 4096) {
          const match=/^gitdir:\s*(.+)$/m.exec(fs.readFileSync(gitFile,'utf8'));
          if (match) { const commonFile=path.join(path.resolve(candidate,match[1].trim()),'commondir');
            if (fs.statSync(commonFile).size < 4096) { const common=path.resolve(path.dirname(commonFile),fs.readFileSync(commonFile,'utf8').trim()); const base=path.dirname(common); if(path.basename(common)==='.git' && fs.existsSync(path.join(base,'.claude-flow'))) add(base); }
          }
        }
      } catch {}
      const parent=path.dirname(candidate); if(parent===candidate) break; candidate=parent;
    }
  }
  // Check immediate state directories only. Ignore unrelated apps and symlinks.
  if (stateHome) {
    let children = [];
    try { children = fs.readdirSync(stateHome, {withFileTypes:true}); } catch {}
    for (const child of children) {
      if (roots.size >= MAX_ROOTS) break;
      if (!child.isDirectory()) continue;
      const root = path.join(stateHome, child.name);
      try {
        if (!fs.lstatSync(path.join(root, '.claude-flow')).isDirectory()) continue;
        if (Object.values(FILES).some(file => fs.existsSync(path.join(root, file)))) add(root);
      } catch {} // Registry removed or inaccessible during discovery.
    }
  }
  return [...roots];
}
class RufloSource {
  constructor(options={}) { this.previews=!!options.previews; this.stateHome=options.stateHome; this.configured=options.roots || []; this.showDescriptions=!!options.showDescriptions; this.linksFile=options.linksFile; this.cwd=options.cwd || process.cwd(); this.cache=new Map(); }
  read(root, rel, field) {
    const filename=path.join(root,rel); let mtime=0;
    try {
      const stat=fs.statSync(filename); mtime=stat.mtimeMs;
      if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('size or type');
      const prev=this.cache.get(filename);
      if(prev && prev.mtime===mtime && prev.size===stat.size) return {rows:prev.rows,mtime,found:true};
      const doc=JSON.parse(fs.readFileSync(filename,'utf8'));
      if(!doc || typeof doc[field]!=='object' || doc[field]===null || Array.isArray(doc[field])) throw new Error('invalid schema');
      const rows=entries(doc[field]); this.cache.set(filename,{rows,mtime,size:stat.size}); return {rows,mtime,found:true};
    } catch (e) {
      if (e.code==='ENOENT') { this.cache.delete(filename); return {rows:[],mtime:0,found:false}; }
      const prev=this.cache.get(filename); return {rows:prev?.rows || [],mtime:prev?.mtime || mtime,found:true,error:true};
    }
  }
  getLinks() {
    if(!this.linksFile) return [];
    try { if(fs.statSync(this.linksFile).size>1024*1024) return []; const value=JSON.parse(fs.readFileSync(this.linksFile,'utf8')); return Array.isArray(value.links)?value.links:[]; } catch {return [];}
  }
  scan(sessions=[],now=Date.now()) {
    const roots=rootCandidates(this.configured,sessions,this.cwd,this.stateHome); const links=this.getLinks();
    const events=[], agents=[], tasks=[], swarms=[], sources=[], consumed=new Set();
    for (const root of roots) {
      const reg=this.read(root,FILES.agents,'agents'), hive=this.read(root,FILES.hive,'agents'), t=this.read(root,FILES.tasks,'tasks'), w=this.read(root,FILES.swarms,'swarms');
      const key=rootKey(root), project=path.basename(root), bad=[reg,hive,t,w].some(s=>s.error), found=[reg,hive,t,w].some(s=>s.found);
      sources.push({id:key,project,available:found,stale:bad,lastRead:now});
      const localTasks=t.rows.map(([id,r])=>({...taskRow(id,r,this.showDescriptions),project,projectId:key})); tasks.push(...localTasks);
      const localSwarms=w.rows.map(([id,r])=>({id:str(r.swarmId||id),project,projectId:key,status:str(r.status)||'unknown',topology:str(r.topology),members:array(r.agents),updatedAt:time(r.updatedAt),maxAgents:typeof r.maxAgents==='number'?r.maxAgents:null})); swarms.push(...localSwarms);
      const merged=new Map([...hive.rows,...reg.rows]);
      const ids = new Set([...merged].map(([id,r]) => str(r.agentId || id)));
      if (found) {
        for (const event of traffic(root, localTasks, ids, this.previews)) {
          events.push({ ...event, project, projectId:key });
        }
      }
      for(const [id,r] of merged) {
        const agentId=str(r.agentId||id), status=agentStatus(r.status);
        const assigned=localTasks.filter(x=>x.assignedTo.includes(agentId)||x.id===r.currentTask);
        const current=assigned.find(x=>x.id===r.currentTask&&activeTask(x))||assigned.find(x=>x.status==='in_progress')||assigned.find(activeTask);
        const swarm=localSwarms.find(x=>x.id===current?.swarmId)||localSwarms.find(x=>x.members.includes(agentId));
        const inRoot=s=>s.cwd && path.isAbsolute(s.cwd) && (path.resolve(s.cwd)===root || path.resolve(s.cwd).startsWith(root+path.sep));
        const explicit=links.filter(l=>l&&l.agentId===agentId&&(typeof l.projectRoot==='string'&&path.resolve(l.projectRoot)===root));
        const matches=sessions.filter(s=>s.source==='codex'&&now-s.lastActivity<=ageLimit&&!consumed.has(s.id)&&(
          explicit.some(l=>l.sessionId===s.rawSessionId||l.sessionId===s.id) || (s.rufloAgentId===agentId && inRoot(s))));
        // Never guess a link based on role, timestamp or task description.
        const linked=matches.length===1?matches[0]:null;
        if(linked) consumed.add(linked.id);
        const work=!linked?.lifecycleOnly && linked?.act && linked.act!=='idle' && now-linked.lastActivity<30000;
        const registryState=status==='terminated'?'terminated':current?.status==='in_progress'?'assigned / in progress':current?'assigned / queued':status==='busy'?'busy (registry)':status==='idle'?'registered / idle':status;
        const state=bad?'registry stale':registryState;
        const latest=Array.isArray(r.executionHistory)?r.executionHistory.at(-1):null;
        agents.push({ id:`${key}:${agentId}`,source:'ruflo', name:str(r.name||r.agentType||agentId,70), agentId, role:str(r.agentType,70), project,projectKey:swarm?`${key}:${swarm.id}`:key,swarmId:swarm?.id||'',model:str(r.modelId||r.model,100),pinned:true,
          registryStatus:status,state,stale:bad,act:work?linked.act:linked?.act==='idle'?'idle':'idle',tool:work?linked.tool:null,label:work?linked.label:linked?linked.lifecycleOnly?linked.label:'session idle / paused':current?current.status==='in_progress'?'task in progress':'task queued':status==='busy'?'registry busy':'registered',
          lastActivity:linked?.lastActivity||Math.max(time(r.updatedAt),time(latest?.at),time(r.createdAt)), startedAt:time(r.createdAt), observed:!!linked,observedActive:!!work, sessionId:linked?.id||null, evidence:linked?linked.evidence||'Codex transcript':'Ruflo registry only',usage:linked?.usage||null,activity:linked?.activity||[],currentTask:current?.id||null,tasks:assigned, lastExecution:latest&&typeof latest.success==='boolean'?{at:time(latest.at),success:latest.success,durationMs:typeof latest.durationMs==='number'?latest.durationMs:null}:null,subAgents:[] });
      }
    }
    return {agents,tasks,swarms,sources,events:events.sort((a,b)=>b.at-a.at).slice(0,100),unlinkedSessions:sessions.filter(s=>!consumed.has(s.id))};
  }
}
module.exports={RufloSource,rootCandidates,taskRow,agentStatus};
