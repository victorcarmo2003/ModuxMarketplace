// API keys para agentes de IA.
//   npm run apikey -- add <nome>
//   npm run apikey -- list
//   npm run apikey -- del <id>
import { db } from '../server/db.js';
import { createApiKey } from '../server/auth.js';

const [cmd, arg] = process.argv.slice(2);
if (cmd === 'add') {
  console.log(createApiKey(arg || 'agent'));
  console.log('Guarde agora: a key não é mostrada de novo.');
} else if (cmd === 'list') {
  console.table(db.prepare('SELECT id, name, prefix, created_at, last_used FROM api_keys').all());
} else if (cmd === 'del' && arg) {
  db.prepare('DELETE FROM api_keys WHERE id = ?').run(Number(arg));
  console.log('Removida.');
} else {
  console.log('Uso: npm run apikey -- add <nome> | list | del <id>');
}
