// Define universeId (e baixa o ícone do Roblox) ou o nome de um jogo, direto no servidor.
//   node scripts/set-game.js <slug> <universeId> [nome]
//   node scripts/set-game.js --list
import { allItems } from '../server/library.js';
import { gameList, setGame, fetchRobloxIcon } from '../server/games.js';

const [slug, universeId, ...name] = process.argv.slice(2);
if (!slug || slug === '--list') {
  for (const g of gameList(allItems())) console.log(`${g.slug.padEnd(20)} ${String(g.universeId || '-').padEnd(13)} ${g.hasThumb ? 'thumb' : '-    '} ${g.name}`);
  process.exit(0);
}
if (name.length) setGame(slug, { name: name.join(' ') });
if (universeId && universeId !== '-') {
  try { console.log(`${slug}: ícone salvo (${await fetchRobloxIcon(slug, universeId)})`); }
  catch (e) { setGame(slug, { universeId: String(universeId).replace(/\D/g, '') }); console.log(`${slug}: universeId salvo, ícone falhou: ${e.message}`); }
}
