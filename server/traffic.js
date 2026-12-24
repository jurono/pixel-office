'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Read only regular files in the registry root. Ignore incomplete JSONL writes.
function readFile(root, name, limit, tail = false) {
  let fd;
  try {
    const file = path.join(root, name);
    if (!fs.lstatSync(file).isFile()) return;
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || (!tail && stat.size > limit)) return;
    const start = Math.max(0, stat.size - limit);
    const buf = Buffer.alloc(Math.min(limit, stat.size));
    const data = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, start));
    return { data: start ? data.slice(data.indexOf('\n') + 1) : data, at: stat.mtimeMs };
  } catch { return; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

function traffic(root, tasks, ids, previews) {
  const events = [];
  const log = readFile(root, 'pixel-messages.jsonl', 128 * 1024, true);
  for (const line of log?.data.split('\n').slice(0, -1) || []) {
    try {
      const { at, from, to, message } = JSON.parse(line);
      const timestamp = Date.parse(at);
      if (!Number.isFinite(timestamp) || !ids.has(from) || !ids.has(to) ||
          typeof message !== 'string' || !message.trim()) continue;
      events.push({ at: timestamp, from, to, kind: 'Message',
        text: previews ? message.trim().slice(0, 500) : 'Content hidden' });
    } catch {} // A malformed line must not suppress later messages.
  }

  const byId = new Map(tasks.map(t => [t.id, t]));
  for (const task of tasks) {
    const from = task.assignedTo.join(', ') || 'Unassigned';
    const add = (at, kind) => {
      if (at) events.push({ at, from, kind, text: task.title });
    };
    add(task.createdAt, 'Task created');
    add(task.startedAt, 'Task started');
    add(task.completedAt, task.status);
  }

  // Local codex exec launchers pair <role>.id and <role>.result.
  if (tasks.length) {
    let names = [];
    try { names = fs.readdirSync(root); } catch {}
    for (const file of names.filter(n => /^[\w-]{1,80}\.result$/.test(n)).slice(0, 100)) {
      const task = byId.get(readFile(root, file.replace(/\.result$/, '.id'), 256)?.data.trim());
      if (task?.assignedTo.length !== 1) continue;
      const result = readFile(root, file, 512 * 1024);
      if (!result?.data.trim() || result.at < task.createdAt) continue;
      events.push({ at: result.at, from: task.assignedTo[0], kind: 'Result written',
        text: previews ? result.data.trim().slice(0, 500) : task.id });
    }
  }
  return events.sort((a,b) => b.at - a.at).slice(0, 100);
}
module.exports = { traffic };
