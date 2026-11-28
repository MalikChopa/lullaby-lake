// Recalcule la VERSION du service worker du jeu (refonte/sw.js) à partir du contenu des fichiers qu'il met en cache.
// Sans cela, les joueurs déjà venus gardent l'ancien jeu hors ligne : le navigateur n'installe un nouveau worker que si sw.js change.
//   node tools/sw-version.mjs            (montre la version attendue et vérifie la liste FILES ; code de sortie 1 si elle est périmée)
//   node tools/sw-version.mjs --write    (écrit la nouvelle VERSION dans refonte/sw.js)
// À lancer en dernier, après toute modification d'un fichier du jeu. Si un fichier .js ou .glb est ajouté ou retiré, corriger d'abord FILES.
// Même calcul que l'outil d'origine (absent de ce dépôt) : il redonne 9017850960e4 sur le commit cfc9e70.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SW = ROOT + 'refonte/sw.js';
const src = fs.readFileSync(SW, 'utf8');
const list = (name) => [...src.match(new RegExp('const ' + name + ' = \\[([\\s\\S]*?)\\];'))[1].matchAll(/'([^']+)'/g)].map((m) => path.posix.normalize('refonte/' + m[1]));
const files = list('FILES').filter((f) => f !== 'refonte/').sort();
const music = list('MUSIC').sort();

let bad = 0;
for (const f of [...files, ...music])
  if (!fs.existsSync(ROOT + f)) {
    console.log('✗ listé dans sw.js mais absent du dépôt : ' + f);
    bad++;
  }
// tout fichier du jeu doit être listé, sinon il manque hors ligne
const walk = (dir) => fs.readdirSync(ROOT + dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(dir + '/' + e.name) : [dir + '/' + e.name]));
for (const f of [...walk('refonte/src'), ...walk('refonte/assets')].filter((f) => /\.(js|glb|css|html)$/.test(f)))
  if (!files.includes(f)) {
    console.log('✗ présent dans le dépôt mais absent de FILES : ' + f);
    bad++;
  }
// tout module importé par le jeu doit être listé, y compris ceux de l'ancien jeu 2D (../src) et de vendor
const seenMod = new Set();
const stack = ['refonte/src/main.js'];
while (stack.length) {
  const f = stack.pop();
  if (seenMod.has(f) || !fs.existsSync(ROOT + f)) continue;
  seenMod.add(f);
  if (!files.includes(f)) {
    console.log('✗ importé par le jeu mais absent de FILES : ' + f);
    bad++;
  }
  for (const m of fs.readFileSync(ROOT + f, 'utf8').matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g)) stack.push(path.posix.normalize(path.posix.dirname(f) + '/' + m[1]));
}
if (bad) process.exit(1);

const h = crypto.createHash('sha256');
const TEXT = /\.(html|js|mjs|css)$/;
for (const f of files) {
  let b = fs.readFileSync(ROOT + f);
  if (TEXT.test(f)) b = Buffer.from(b.toString('utf8').replace(/\r\n/g, '\n'));
  h.update(f + '\0');
  h.update(b);
  h.update('\0');
}
for (const f of music) {
  h.update('music:' + f + '\0');
  h.update(fs.readFileSync(ROOT + f));
  h.update('\0');
}
const version = h.digest('hex').slice(0, 12);
const current = src.match(/const VERSION = '([^']+)';/)[1];
console.log(`${files.length} fichiers, ${music.length} musiques. VERSION dans sw.js : ${current} ; attendue : ${version}`);
if (current === version) console.log('à jour');
else if (process.argv.includes('--write')) {
  fs.writeFileSync(SW, src.replace(/const VERSION = '[^']+';/, `const VERSION = '${version}';`));
  console.log('refonte/sw.js mis à jour');
} else {
  console.log('périmée : relancer avec --write');
  process.exit(1);
}
