// Gerencia usuários admin direto no servidor.
//   npm run user -- add <usuario>        (pede a senha no terminal)
//   npm run user -- passwd <usuario>
//   npm run user -- del <usuario>
//   npm run user -- list
import readline from 'node:readline';
import { db, now } from '../server/db.js';
import { hashPassword } from '../server/auth.js';

const [cmd, username] = process.argv.slice(2);

function askHidden(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(q)) rl.output.write(s); };
    rl.question(q, (a) => { rl.close(); process.stdout.write('\n'); resolve(a); });
  });
}

async function askPassword() {
  const p1 = process.env.MX_PASSWORD || await askHidden('Senha: ');
  if (!process.env.MX_PASSWORD) {
    const p2 = await askHidden('Repita a senha: ');
    if (p1 !== p2) throw new Error('As senhas não conferem');
  }
  if (p1.length < 10) throw new Error('Use pelo menos 10 caracteres');
  return p1;
}

try {
  if (cmd === 'list') {
    console.table(db.prepare('SELECT id, username, role, created_at FROM users').all());
  } else if (cmd === 'add' && username) {
    const pass = await askPassword();
    db.prepare('INSERT INTO users (username, pass, role, created_at) VALUES (?, ?, ?, ?)').run(username, hashPassword(pass), 'admin', now());
    console.log(`Admin "${username}" criado.`);
  } else if (cmd === 'passwd' && username) {
    const pass = await askPassword();
    const r = db.prepare('UPDATE users SET pass = ? WHERE username = ?').run(hashPassword(pass), username);
    if (!r.changes) throw new Error('Usuário não existe');
    db.prepare('DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = ?)').run(username);
    console.log('Senha alterada e sessões encerradas.');
  } else if (cmd === 'del' && username) {
    db.prepare('DELETE FROM users WHERE username = ?').run(username);
    console.log('Removido.');
  } else {
    console.log('Uso: npm run user -- add|passwd|del <usuario> | list');
  }
} catch (e) {
  console.error('Erro:', e.message);
  process.exit(1);
}
