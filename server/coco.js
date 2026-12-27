'use strict';
const path = require('node:path');
const root = path.resolve(process.env.PIXEL_COCO || path.join(require('node:os').homedir(), 'ai-stuff', 'coco'));

function role(value) {
  if (typeof value !== 'string' || !/^\/root(?:\/[\w.-]{1,64})*$/.test(value)) return '';
  return value === '/root' ? 'Coordinator' : value.slice(6);
}

function init(s, meta, sub) {
  s.coco = null;
  if (!meta.cwd || path.resolve(meta.cwd) !== root) return;
  const name = role(sub?.agent_path) || (sub ? 'Worker' : 'Coordinator');
  s.coco = { role: name, workflow: '', events: [] };
}

function observe(s, p, at) {
  const c = s.coco;
  if (!c) return;
  const log = (kind, text, from = c.role, to) => {
    c.events.push({ at, kind, text, from, to });
    if (c.events.length > 40) c.events.shift();
  };
  if (p.type === 'user_message' || (p.type === 'message' && p.role === 'user')) {
    const text = p.message || p.content?.[0]?.text;
    if (typeof text !== 'string' || /^\s*(?:# AGENTS\.md|<)/.test(text)) return;
    const workflow = /\bSI-[A-Za-z]+(?:-[A-Za-z]+)*\b/.exec(text.slice(0, 400))?.[0];
    if (workflow && workflow.length <= 60) c.workflow = workflow;
  }
  if (p.type === 'agent_message' && role(p.recipient) === c.role && role(p.author)) {
    const type = /^Message Type: (NEW_TASK|FINAL_ANSWER|MESSAGE)\b/.exec(p.content?.[0]?.text)?.[1];
    if (type) log('Handoff', { NEW_TASK: 'Task received', FINAL_ANSWER: 'Result received', MESSAGE: 'Message received' }[type], role(p.author), c.role);
  }
  if (p.type === 'task_complete') log('Turn', 'Turn completed');
  if (p.type === 'turn_aborted') log('Turn', 'Turn stopped');
  if (p.type !== 'function_call' && p.type !== 'custom_tool_call') return;
  const input = String(p.input || p.arguments || '');
  let action;
  if (p.name === 'spawn_agent') action = 'Delegating work';
  else if (/send_message|send_input/.test(p.name)) action = 'Sending a message';
  else if (/wait/.test(p.name)) action = 'Waiting';
  else if (/apply_patch|write_file|edit_file/.test(p.name) || /tools\.apply_patch\(/.test(input)) action = 'Editing files';
  else if (/web|search/.test(p.name) || /tools\.web__run\(/.test(input)) action = 'Web research';
  else if (/\b(?:playwright|chromium|page\.(?:goto|locator|evaluate))\b/.test(input)) action = 'Browser check';
  else if (/\b(?:pnpm|npm|bun) (?:run )?(?:test|build|lint|typecheck)\b/.test(input)) action = 'Build or test check';
  else if (/\b(?:writeFile|write_text|writeFileSync)\b|\bcat\s+>/.test(input)) action = 'Writing files';
  else if (/\b(?:fetch|api)\(|\bcurl\s/.test(input)) action = 'API request';
  else if (/\b(?:SELECT|psql|sqlite3)\b/i.test(input)) action = 'Database work';
  else if (/\b(?:rg|grep|find|cat|sed|ls|head|tail)\s|\b(?:readFileSync|read_text)\(/.test(input)) action = 'Inspecting files';
  else if (/\b(?:match|slice|map|filter|reduce|JSON\.parse)\(/.test(input)) action = 'Processing results';
  else if (/exec|shell|bash/.test(p.name)) action = /tools\.exec_command\(/.test(input) || p.name !== 'exec' ? 'Running a command' : 'Running a tool';
  else action = 'Using a tool';
  log('Activity', action);
}

function decorate(rows) {
  const byId = new Map(rows.map(s => [s.rawSessionId, s]));
  for (const s of rows) {
    if (!s.coco) continue;
    const parent = byId.get(s.parentSessionId);
    const workflow = s.coco.workflow || parent?.coco?.workflow || '';
    s.coco = { ...s.coco, workflow };
    s.name = s.coco.role;
    s.project = 'Coco';
    s.evidence = 'Coco workspace · Codex transcript';
    if (s.tool) s.label = s.coco.events.findLast(e => e.kind === 'Activity')?.text || s.label;
  }
  return rows;
}

module.exports = { init, observe, decorate };
