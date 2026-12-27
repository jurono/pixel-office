// Renders only allow-listed server fields using textContent (never raw HTML).
const el = (tag, cls, value) => {const e=document.createElement(tag); if(cls)e.className=cls;if(value!==undefined)e.textContent=String(value);return e;};
const time = ms => ms ? new Date(ms).toLocaleTimeString() : '—';
const statusText = s => s.source==='ruflo' ? s.state : s.act==='idle'?'Idle':s.tool?'Tool: '+s.tool:'Session '+s.act;
export function createSwarmPanel(onSelect) {
  const panel=document.getElementById('swarm-panel'); if(!panel)return {update(){},select(){}};
  const roster=document.getElementById('roster'), details=document.getElementById('agent-details'), search=document.getElementById('agent-search'), finished=document.getElementById('show-terminated');
  let snapshot={sessions:[],ruflo:{tasks:[],sources:[],swarms:[]}}, selected=null, signature='';
  const messagesOnly = document.getElementById('messages-only');
  const feed = document.getElementById('traffic-list');
  const cocoPanel = document.getElementById('coco-panel');
  function drawCoco() {
    if (!cocoPanel) return;
    const team = snapshot.sessions.filter(s => s.coco);
    cocoPanel.hidden = !team.length;
    const workflows = [...new Set(team.map(s => s.coco.workflow).filter(Boolean))];
    document.getElementById('coco-summary').textContent = [...workflows, team.length+' sessions'].join(' · ');
    const box = document.getElementById('coco-team');
    const scroll = box.scrollTop;
    box.replaceChildren(...team.sort((a,b) => Number(a.nativeSub)-Number(b.nativeSub) || a.name.localeCompare(b.name)).map(s => {
      const row = el('button','coco-member');
      row.type = 'button';
      row.setAttribute('aria-pressed',String(selected===s.id));
      const recent = snapshot.now - s.lastActivity < 30000;
      const state = s.act==='idle' ? 'Idle' : !recent ? 'Quiet' : s.tool ? s.label : 'Working';
      row.classList.toggle('live',recent && s.act!=='idle');
      const last = s.coco.events.at(-1);
      row.append(el('b','',s.name),el('span','',state),
        el('small','',last ? time(last.at)+' · '+last.text+(last.to?' from '+last.from:'') : 'Session started'));
      row.onclick = () => select(s.id);
      return row;
    }));
    box.scrollTop = scroll;
  }
  let lastFeed = '';
  function drawTraffic() {
    const query = search.value.trim().toLowerCase();
    const cocoEvents = snapshot.sessions.flatMap(s => s.coco ? s.coco.events.map(e => ({
      ...e, project: ['Coco',s.coco.workflow].filter(Boolean).join(' · ')
    })) : []);
    const rows = [...cocoEvents, ...(snapshot.ruflo?.events || [])].sort((a,b)=>b.at-a.at).filter(e =>
      (!messagesOnly.checked || e.to) &&
      [e.project,e.from,e.to,e.text,e.kind].some(v => v?.toLowerCase().includes(query)));
    const key = JSON.stringify([messagesOnly.checked,query,rows]);
    if (key === lastFeed) return;
    lastFeed = key;
    const offset = feed.scrollTop, height = feed.scrollHeight;
    feed.replaceChildren(...rows.map(e => {
      const row = el('article', e.to ? 'message' : '');
      const stamp = new Date(e.at);
      row.title = stamp.toLocaleString();
      row.append(el('div','agent-sub', time(e.at)+' · '+e.project+' · '+e.kind),
        el('b','',e.to ? e.from+' → '+e.to : e.from), el('div','',e.text));
      return row;
    }));
    if (!rows.length) feed.append(el('div','agent-sub',query ? 'No matching events' :
      messagesOnly.checked ? 'No node messages logged yet' : 'Waiting for swarm activity'));
    feed.scrollTop = offset && !query ? offset + feed.scrollHeight - height : 0;
  }
  messagesOnly.addEventListener('change',drawTraffic);
  const taskItem=t=>{const box=el('div','task-item');box.append(el('div','source-details',[t.project,t.swarmId].filter(Boolean).join(' · ')),el('b','',t.title||t.id),el('div','agent-sub',`${t.status} · ${t.priority||'normal'}${t.assignedTo?.length?' · '+t.assignedTo.join(', '):' · unassigned'}`));if(t.progress!==null&&t.progress!==undefined){const bar=el('div','progress');const fill=el('span');fill.style.width=`${Math.max(0,Math.min(100,t.progress))}%`;bar.append(fill);box.append(bar);}return box;};
  function field(label,value){const f=el('div');f.append(el('div','detail-label',label),el('div','detail-value',value??'—'));details.append(f);}
  function drawDetail(){details.replaceChildren();const s=snapshot.sessions.find(x=>x.id===selected);if(!s){details.append(el('div','agent-sub','Select a character or agent to inspect its evidence.'));return;}
    details.append(el('h2','',s.name||s.project||s.id));
    field('Execution evidence',s.source==='ruflo'?s.evidence+(s.stale?' · stale registry':''):s.evidence||'Local '+s.source+' transcript');
    field('Status',statusText(s));field('Current activity',s.tool||s.label||'Unknown');field('Last recorded activity',time(s.lastActivity));
    if(s.source==='ruflo'){field('Agent ID',s.agentId);field('Swarm',s.swarmId||'Not assigned');field('Linked session',s.sessionId||'No verified worker link');if(s.lastExecution)field('Last Ruflo execution',`${s.lastExecution.success?'Succeeded':'Failed'} · ${time(s.lastExecution.at)}`);}
    if(s.coco){
      field('Coco workflow',s.coco.workflow || 'Unspecified');
      field('Role',s.coco.role);
      const history=el('div','timeline');
      for(const e of s.coco.events.slice().reverse()) history.append(el('div','event-item',time(e.at)+' · '+e.text+(e.to?' from '+e.from:'')));
      details.append(history);
    }
    if(s.parentSessionId)field('Parent session',s.parentSessionId);
    if(s.tasks?.length){details.append(el('div','detail-label','Assigned tasks'));for(const t of s.tasks)details.append(taskItem(t));}
    if(s.activity?.length){details.append(el('div','detail-label','Observed tool activity'));const timeline=el('div','timeline');for(const a of s.activity.slice(-15).reverse()){timeline.append(el('div','event-item',`${time(a.at)} · ${a.phase} · ${a.tool}${a.durationMs!=null?' · '+a.durationMs+' ms':''}`));}details.append(timeline);}
  }
  function draw(){drawCoco();drawTraffic();const rf=snapshot.ruflo||{agents:0,tasks:[],sources:[],swarms:[]};const sessions=snapshot.sessions||[];const registered=sessions.filter(s=>s.source==='ruflo');const observed=registered.filter(s=>s.observedActive).length;
    const summary=document.getElementById('swarm-summary');summary.replaceChildren();for(const [v,k] of [[registered.length,'REGISTERED'],[observed,'OBSERVED ACTIVE'],[rf.tasks.length,'TASKS']]){const m=el('div','metric');m.append(el('b','',v),el('span','',k));summary.append(m);}
    const sources=rf.sources||[];const sourceState=document.getElementById('source-state');const healthy=sources.some(x=>x.available)&&!sources.some(x=>x.stale);sourceState.textContent=healthy?'Registry connected':sources.some(x=>x.stale)?'Registry stale':'No Ruflo store';sourceState.className='source-state'+(healthy?'':' warn');
    document.getElementById('source-details').textContent=sources.length?sources.map(x=>`${x.project}: ${x.stale?'stale read':x.available?'registry found':'no registry files'}`).join(' · ')+' · Read-only. Registry status is not execution evidence.':'Configure PIXEL_RUFLO_ROOTS to point at the project containing .claude-flow. Local sessions remain visible.';
    const swarms=rf.swarms||[];
    document.getElementById('swarm-list').replaceChildren(...swarms.map(w=>{
      const row=el('div','swarm-entry');
      row.append(el('b','',w.project+' · '+w.id),
        el('div','',[w.topology,w.status,w.members.length+' members'].filter(Boolean).join(' · ')));
      return row;
    }));
    const q=search.value.toLowerCase();const matching=sessions.filter(s=>(finished.checked||s.registryStatus!=='terminated')&&(!q||[s.name,s.project,s.swarmId,s.agentId,s.role,s.state,s.coco?.workflow,...(s.tasks||[]).map(t=>t.title)].some(v=>String(v||'').toLowerCase().includes(q))));
    const previousScroll=roster.scrollTop;roster.replaceChildren();for(const s of matching){const b=el('button','agent-row');b.type='button';b.setAttribute('aria-pressed',String(selected===s.id));b.dataset.agentId=s.id;const top=el('div','row-top');top.append(el('span','agent-name',s.name||s.project||s.id),el('span','state-pill'+(s.observedActive?' live':''),statusText(s)));b.append(top,el('div','agent-sub',`${s.project||'session'}${s.swarmId?' · '+s.swarmId:''} · ${s.role||s.source} · ${s.source==='ruflo'?s.evidence:'transcript'}`));if(s.tasks?.length){const current=s.tasks.find(t=>t.id===s.currentTask)||s.tasks[0];b.append(el('div','agent-sub',current.title));}b.addEventListener('click',()=>select(s.id));roster.append(b);}roster.scrollTop=previousScroll;
    document.getElementById('task-count').textContent=`(${rf.tasks.length})`;const all=document.getElementById('task-list');all.replaceChildren(...rf.tasks.map(taskItem));drawDetail();
  }
  function select(id){selected=id;draw();onSelect?.(id);}
  search.addEventListener('input',draw);finished.addEventListener('change',draw);
  return {select,update(snap){snapshot=snap;drawTraffic();const next=JSON.stringify({recent:snap.sessions.filter(s=>s.coco && snap.now-s.lastActivity<30000).map(s=>s.id),sessions:snap.sessions,agents:snap.ruflo?.agents,tasks:snap.ruflo?.tasks,swarms:snap.ruflo?.swarms,sources:snap.ruflo?.sources?.map(({lastRead,...rest})=>rest)});if(next!==signature){signature=next;draw();}}};
}
