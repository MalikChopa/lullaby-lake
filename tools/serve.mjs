// Petit serveur de fichiers statiques pour le développement (aucune dépendance).
// Le serveur `python -m http.server` coupe des connexions quand le jeu charge
// ses nombreux modules d'un coup ; celui-ci tient la charge.
// Usage : node tools/serve.mjs [port]   puis ouvrir http://localhost:8137/refonte/
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const port = Number(process.argv[2]) || 8137;

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
};

function fileFor(urlPath) {
  const clean = normalize(decodeURIComponent(urlPath.split('?')[0].split('#')[0]));
  let file = join(root, clean);
  if (file !== root && !file.startsWith(root + sep)) return null;
  try {
    let st = statSync(file);
    if (st.isDirectory()) {
      file = join(file, 'index.html');
      st = statSync(file);
    }
    return { file, size: st.size };
  } catch {
    return null;
  }
}

createServer((req, res) => {
  const found = fileFor(req.url || '/');
  if (!found) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404');
    return;
  }
  // Dossier demandé sans barre finale : rediriger, sinon les chemins relatifs cassent.
  const path = (req.url || '/').split('?')[0];
  if (found.file.endsWith('index.html') && !path.endsWith('/') && !path.endsWith('index.html')) {
    res.writeHead(301, { Location: path + '/' });
    res.end();
    return;
  }
  res.writeHead(200, {
    'Content-Type': types[extname(found.file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': found.size,
    'Cache-Control': 'no-store',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(found.file).pipe(res);
}).listen(port, '127.0.0.1', () => {
  console.log(`Lullaby Lake : http://localhost:${port}/refonte/`);
});
