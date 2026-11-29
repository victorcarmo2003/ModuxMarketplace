// Apaga TODOS os itens/versões/arquivos e reimporta a biblioteca do zero.
// Usuários, API keys, jogos e thumbnails são mantidos. Pare o serviço antes (o servidor guarda cache em memória).
//   node scripts/reimport.js <pasta-da-ModuxLibrary> --confirm
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { db } from '../server/db.js';
import { storeDir } from '../server/config.js';
import { detectVariants, importVariant } from '../server/library.js';

const [dir] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!dir || !process.argv.includes('--confirm')) {
  console.log('Uso: node scripts/reimport.js <pasta> --confirm   (apaga todos os itens antes)');
  process.exit(1);
}
const root = path.resolve(dir);
const variants = detectVariants(root);
if (!variants.length) { console.error('Nenhuma variante encontrada; nada foi apagado.'); process.exit(1); }

// Framework/Modux vira um item próprio (kind "framework"), com os wally.<jogo>.toml em wally/.
let staging = null;
const fw = path.join(root, 'Framework', 'Modux');
if (fs.existsSync(fw)) {
  staging = fs.mkdtempSync(path.join(os.tmpdir(), 'modux-fw-'));
  fs.cpSync(fw, staging, { recursive: true });
  const wallies = fs.readdirSync(path.join(root, 'Framework')).filter((f) => /^wally\..+\.toml$/.test(f));
  if (wallies.length) {
    fs.mkdirSync(path.join(staging, 'wally'));
    for (const w of wallies) fs.copyFileSync(path.join(root, 'Framework', w), path.join(staging, 'wally', w));
  }
  const readme = fs.existsSync(path.join(fw, 'README.md')) ? fs.readFileSync(path.join(fw, 'README.md'), 'utf8') : '';
  const firstPara = readme.split(/\n\s*\n/).map((p) => p.replace(/^#.*$/gm, '').trim()).find(Boolean) || '';
  variants.push({
    dir: staging, kind: 'framework', name: 'Modux', variant: 'main',
    json: {
      name: 'Modux',
      summary: firstPara.replace(/\s+/g, ' ').slice(0, 400) || 'Framework Modux (feature-based: client/server/shared, Manifest, ComponentManager) usado por todas as features.',
      category: 'core', reusability: 'generic', quality: 5, noGame: true,
      source: { project: 'Modux', path: 'Framework/Modux' },
      variant: { label: null, recommended: true, reason: `Framework base. Inclui ${wallies.length} wally.<jogo>.toml de referência em wally/.` },
    },
  });
}

const before = db.prepare('SELECT count(*) n FROM items').get().n;
db.exec('DELETE FROM versions; DELETE FROM items;');
fs.rmSync(storeDir(), { recursive: true, force: true });
fs.mkdirSync(storeDir(), { recursive: true });
console.log(`apagados ${before} itens.`);

const count = {};
for (const v of variants) {
  const r = importVariant(v, { changelog: 'Import da ModuxLibrary reorganizada', user: 'import' });
  count[r.status] = (count[r.status] || 0) + 1;
}
if (staging) fs.rmSync(staging, { recursive: true, force: true });
console.log(`${variants.length} variantes:`, count);
