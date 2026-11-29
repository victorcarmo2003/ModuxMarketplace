// Apaga TODOS os itens/versões/arquivos e reimporta a biblioteca do zero.
// Usuários e API keys são mantidos. Pare o serviço antes (o servidor guarda cache em memória).
//   node scripts/reimport.js <pasta-da-ModuxLibrary> --confirm
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../server/db.js';
import { storeDir } from '../server/config.js';
import { detectVariants, importVariant } from '../server/library.js';

const [dir] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!dir || !process.argv.includes('--confirm')) {
  console.log('Uso: node scripts/reimport.js <pasta> --confirm   (apaga todos os itens antes)');
  process.exit(1);
}
const variants = detectVariants(path.resolve(dir));
if (!variants.length) { console.error('Nenhuma variante encontrada; nada foi apagado.'); process.exit(1); }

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
console.log(`${variants.length} variantes:`, count);
