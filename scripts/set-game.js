// Define universeId (e baixa o ícone do Roblox) ou o nome de um jogo, direto no servidor.
//   node scripts/set-game.js <slug> <link do jogo | número do link | u:<universeId>> [nome]
//   node scripts/set-game.js --list
import { allItems } from '../server/library.js';
import { gameList, setGame, fetchRobloxIcon, resolveUniverseId } from '../server/games.js';

const [slug, universeId, ...name] = process.argv.slice(2);
if (!slug || slug === '--list') {
  for (const g of gameList(allItems())) console.log(`${g.slug.padEnd(20)} ${String(g.universeId || '-').padEnd(13)} ${g.hasThumb ? 'thumb' : '-    '} ${g.name}`);
  process.exit(0);
}
if (name.length) setGame(slug, { name: name.join(' ') });
if (universeId && universeId !== '-') {
  try {
    const uid = await resolveUniverseId(universeId);
    setGame(slug, { universeId: uid });
    try { console.log(`${slug}: universe ${uid}, ícone salvo (${await fetchRobloxIcon(slug, uid)})`); }
    catch (e) { console.log(`${slug}: universe ${uid} salvo, ícone falhou: ${e.message}`); }
  } catch (e) { console.log(`${slug}: ${e.message}`); }
}
