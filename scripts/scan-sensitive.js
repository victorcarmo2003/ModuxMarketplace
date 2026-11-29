// Procura IDs reais (grupo, universe, produtos, passes, admins) no código armazenado.
//   node scripts/scan-sensitive.js            lista os itens com ocorrências
//   node scripts/scan-sensitive.js --apply    marca esses itens como privados
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../server/db.js';
import { allItems, versionDir, walkFiles, updateItem } from '../server/library.js';

const RULES = [
  ['group/universe', /\b(33300926|10773654176)\b/],
  ['admin ids', /\b(AdminUserIds|OWNER_USER_IDS|OFFICIAL_UNIVERSES|AdminIds|Admins)\b\s*[:=]/],
  ['product/pass id', /\b\w*(Product|Pass|GamePass|DevProduct|Gamepass)\w*\s*[:=]\s*\d{6,}/],
  ['id em tabela de produtos/passes', /^\s*\[?\s*["']?\w+["']?\s*\]?\s*=\s*\d{8,}\s*,?\s*(--.*)?$/],
  ['universe/group id', /\b\w*(Universe|Group|PlaceId|GameId)\w*\s*[:=]\s*\d{6,}/i],
  ['user id', /\b\w*(UserId|OwnerId|CreatorId)\w*s?\s*[:=]\s*[{\[]?\s*\d{5,}/],
];

const apply = process.argv.includes('--apply');
const hits = [];
for (const item of allItems()) {
  const dir = versionDir(item.id, item.version);
  const found = new Map();
  for (const f of walkFiles(dir)) {
    if (!/\.(luau|lua|json|toml)$/.test(f) || /^(feature|lib)\.json$/.test(f)) continue;
    const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n');
    lines.forEach((ln, n) => {
      if (/rbxassetid|AnimationId|SoundId|Image\s*=|Texture/i.test(ln)) return; // assets: não são dados de conta
      for (const [rule, re] of RULES) if (re.test(ln)) { if (!found.has(rule)) found.set(rule, `${f}:${n + 1}`); }
    });
  }
  if (found.size) hits.push({ item, found });
}

for (const { item, found } of hits) {
  console.log(`${item.id}\t${item.kind}:${item.name}/${item.variant}\t${item.project}\t${[...found].map(([r, at]) => `${r} @ ${at}`).join(' | ')}`);
}
const promise = allItems().filter((i) => i.kind === 'lib' && i.name === 'Promise');
console.log(`\n${hits.length} itens com IDs reais; ${promise.length} variantes de Promise (licença pendente).`);
if (apply) {
  for (const i of [...hits.map((h) => h.item), ...promise]) updateItem(i.id, { visibility: 'private' });
  console.log('marcados como privados.');
}
db.close?.();
