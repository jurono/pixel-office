'use strict';
// Run from the swarm registry root after sending a message.
const fs = require('node:fs');
const [from, to] = process.argv.slice(2);
if (!from || !to || !fs.existsSync('.claude-flow')) {
  throw new Error('Run node /path/to/scripts/log-message.js FROM TO in the registry root with a message on stdin');
}
const message = fs.readFileSync(0, 'utf8').trim();
if (!message || message.length > 500) throw new Error('Expected 1–500 characters');
const { O_APPEND, O_CREAT, O_WRONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
const fd = fs.openSync('pixel-messages.jsonl', O_APPEND | O_CREAT | O_WRONLY | O_NOFOLLOW | O_NONBLOCK, 0o600);
try {
  if (!fs.fstatSync(fd).isFile()) throw new Error('Expected a regular log file');
  fs.writeSync(fd, JSON.stringify({ at: new Date().toISOString(), from, to, message }) + '\n');
} finally { fs.closeSync(fd); }
