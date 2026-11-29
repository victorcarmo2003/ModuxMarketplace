// API keys para agentes de IA.
//   npm run apikey -- add <nome> [--write]
//   npm run apikey -- list
//   npm run apikey -- del <id>
import { db } from '../server/db.js';
import { createApiKey } from '../server/auth.js';

const [cmd, arg] = process.argv.slice(2);
if (cmd === 'add') {
  console.log(createApiKey(arg || 'agent', process.argv.includes('--write') ? 'write' : 'read'));
  console.log('Guarde agora: a key não é mostrada de novo.');
} else if (cmd === 'list') {
  console.table(db.prepare('SELECT id, name, prefix, scope, created_at, last_used FROM api_keys').all());
} else if (cmd === 'del' && arg) {
  db.prepare('DELETE FROM api_keys WHERE id = ?').run(Number(arg));
  console.log('Removida.');
} else {
  console.log('Uso: npm run apikey -- add <nome> | list | del <id>');
}
