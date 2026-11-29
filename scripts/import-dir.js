// Importa uma pasta local (ex.: a ModuxLibrary inteira) direto no banco.
//   npm run import -- <pasta> [changelog]
import path from 'node:path';
import { detectVariants, importVariant } from '../server/library.js';

const [dir, changelog = ''] = process.argv.slice(2);
if (!dir) {
  console.log('Uso: npm run import -- <pasta> [changelog]');
  process.exit(1);
}
const variants = detectVariants(path.resolve(dir));
const count = {};
for (const v of variants) {
  const r = importVariant(v, { changelog, user: 'import' });
  count[r.status] = (count[r.status] || 0) + 1;
  if (r.status !== 'unchanged') console.log(`${r.status.padEnd(9)} ${v.kind} ${v.name}/${v.variant} v${r.version ?? '-'}`);
}
console.log(`\n${variants.length} variantes:`, count);
