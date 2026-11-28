// Dessine le plan vu du dessus de la carte du jeu (refonte/src/data/map.js) dans un fichier SVG, à partir des vraies données :
// eau, falaises, chemins, places, pontons, bâtiments et pas de porte, objets, décors, clôtures, coins de pêche, trajets, zones.
//   node tools/plan-map.mjs [sortie.svg]      (par défaut : plan.svg à la racine, ignoré par git)
// Le nord est en haut ; la grille est en mètres.

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const R = ROOT + 'refonte/src/';
const OUT = process.argv[2] || ROOT + 'plan.svg';
const M = await import(R + 'data/map.js');
const T = await import(R + 'logic/terrain.js');
const G = await import(R + 'logic/mapgen.js');
const D = await import(R + 'logic/decor.js');
const B = await import(R + 'data/boat.js');
const CH = await import(R + 'data/challenge.js');

const k = 13;
const x0 = -54;
const x1 = 56;
const z0 = -58;
const z1 = 52;
const X = (x) => +((x - x0) * k).toFixed(1);
const Z = (z) => +((z - z0) * k).toFixed(1);
const pl = (pts) => pts.map(([x, z]) => X(x) + ',' + Z(z)).join(' ');
let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${(x1 - x0) * k}" height="${(z1 - z0) * k}" font-family="Helvetica, Arial, sans-serif" font-size="13">`;
s += `<rect width="100%" height="100%" fill="#5d6b52"/>`;
const c = 0.5;
for (let z = z0; z < z1; z += c) {
  let run = null;
  for (let x = x0; x <= x1 + c; x += c) {
    const col = x >= x1 ? null : T.isWater(x + c / 2, z + c / 2) ? '#5b93cf' : T.boundaryDist(x + c / 2, z + c / 2) < 0 ? '#9cc884' : T.boundaryDist(x + c / 2, z + c / 2) < 1.5 ? '#7d8a66' : null;
    if (!run || run.col !== col) {
      if (run && run.col) s += `<rect x="${X(run.x)}" y="${Z(z)}" width="${((x - run.x) * k).toFixed(1)}" height="${(c * k + 0.4).toFixed(1)}" fill="${run.col}"/>`;
      run = { x, col };
    }
  }
}
for (const a of M.AREAS) s += `<circle cx="${X(a.x)}" cy="${Z(a.z)}" r="${a.r * k}" fill="${a.kind === 'cobble' ? '#c4bdaf' : a.kind === 'clearing' ? '#bcd692' : '#e9a7c8'}" opacity="${a.kind === 'flowers' ? 0.5 : 0.95}"/>`;
for (const p of M.PATHS) s += `<polyline points="${pl(p.pts)}" fill="none" stroke="${p.kind === 'cobble' ? '#a39c8c' : '#c4955f'}" stroke-width="${p.w * 2 * k}" stroke-linecap="round" stroke-linejoin="round"/>`;
for (const d of M.DECKS) s += `<rect x="${X(d.x0)}" y="${Z(d.z0)}" width="${(d.x1 - d.x0) * k}" height="${(d.z1 - d.z0) * k}" fill="#7a4f2a"/>`;
const ROUND = { pine: ['#235f3e', 0.9], tree: ['#3f8a3a', 1.1], bush: ['#5a9a4a', 0.55], rock: ['#8a8a8a', 0.6], reeds: ['#d2cb6e', 0.35], lily: ['#a8e6a8', 0.3], stump: ['#6b4a2a', 0.4], well: ['#6f7c8c', 1], spiritTree: ['#e6d27a', 1.2] };
const BOXY = { lamp: '#ffe36a', bench: '#5a3a1a', barrel: '#7a5a2a', crate: '#8a6a3a', sign: '#f4f4f4', stall: '#d8b04a', net: '#3a6a8a', log: '#6b4a2a' };
for (const p of G.allProps()) {
  if (ROUND[p.type]) s += `<circle cx="${X(p.x)}" cy="${Z(p.z)}" r="${(ROUND[p.type][1] * p.s * k).toFixed(1)}" fill="${ROUND[p.type][0]}" opacity="0.85"/>`;
  else if (BOXY[p.type]) {
    const sh = G.PROP_SHAPES[p.type];
    const w = (sh.w || 0.6) * p.s;
    const d = (sh.d || 0.6) * p.s;
    s += `<rect x="${X(p.x) - (w * k) / 2}" y="${Z(p.z) - (d * k) / 2}" width="${w * k}" height="${d * k}" fill="${BOXY[p.type]}" stroke="#222" stroke-width="1" transform="rotate(${(-p.rot * 180) / Math.PI} ${X(p.x)} ${Z(p.z)})"><title>${p.type}</title></rect>`;
  }
}
for (const fe of M.FENCES) s += `<polyline points="${pl(fe)}" fill="none" stroke="#4a3520" stroke-width="2.5" stroke-dasharray="5 3"/>`;
for (const d of D.allDecor()) for (const ci of D.decorCircles(d)) s += `<circle cx="${X(ci.x)}" cy="${Z(ci.z)}" r="${(ci.r * k).toFixed(1)}" fill="${d[0] === 'hedge' ? '#2f7a3a' : d[0] === 'flowers' ? '#e58ab8' : d[0] === 'pot' ? '#c0603a' : '#e08a2a'}" opacity="0.8"><title>${d[0]}</title></circle>`;
for (const b of M.BUILDINGS) {
  s += `<g transform="translate(${X(b.x)},${Z(b.z)}) rotate(${(-b.rot * 180) / Math.PI})"><rect x="${(-b.w / 2) * k}" y="${(-b.d / 2) * k}" width="${b.w * k}" height="${b.d * k}" fill="${b.type === 'shop' ? '#b3542c' : b.type === 'workshop' ? '#8a5a3a' : '#a8423a'}" stroke="#40201a" stroke-width="2"/></g>`;
  s += `<text x="${X(b.x)}" y="${Z(b.z) + 4}" text-anchor="middle" fill="#fff" font-weight="bold">${b.id}</text>`;
}
for (const d of D.doorFronts()) s += `<circle cx="${X(d.x)}" cy="${Z(d.z)}" r="5" fill="#ffe9a0" stroke="#40201a"/>`;
for (const v of M.VILLAGERS) s += `<polyline points="${pl(v.route)}" fill="none" stroke="#a030c8" stroke-width="2" stroke-dasharray="4 4"/><text x="${X(v.route[0][0]) + 4}" y="${Z(v.route[0][1]) - 4}" fill="#5a0a80">${v.id}</text>`;
for (const sp of M.SPOTS) s += `<circle cx="${X(sp.x)}" cy="${Z(sp.z)}" r="${sp.r * k}" fill="none" stroke="#c81e1e" stroke-width="3"/><text x="${X(sp.x)}" y="${Z(sp.z) - sp.r * k - 3}" text-anchor="middle" fill="#8a0000" font-weight="bold">${sp.name.fr}</text>`;
for (const z of M.ZONES) s += `<circle cx="${X(z.x)}" cy="${Z(z.z)}" r="${z.r * k}" fill="none" stroke="#000" stroke-opacity="0.4" stroke-dasharray="9 7"/><text x="${X(z.x)}" y="${Z(z.z + z.r) - 5}" text-anchor="middle" font-size="16" fill="#111">${z.name.fr}</text>`;
for (const d of Object.values(B.DOCKS)) s += `<rect x="${X(d.boat[0]) - 20}" y="${Z(d.boat[1]) - 8}" width="40" height="16" rx="8" fill="#fff" opacity="0.75"><title>barque : ${d.id}</title></rect>`;
s += `<circle cx="${X(CH.POINTS.board.x)}" cy="${Z(CH.POINTS.board.z)}" r="${CH.POINTS.board.useDistance * k}" fill="none" stroke="#ff7a00" stroke-dasharray="3 3"/>`;
s += `<polygon points="${pl(M.BOUNDARY)}" fill="none" stroke="#3a2a10" stroke-width="1.5" stroke-opacity="0.6"/>`;
s += `<rect x="${X(M.BOUNDS.x0)}" y="${Z(M.BOUNDS.z0)}" width="${(M.BOUNDS.x1 - M.BOUNDS.x0) * k}" height="${(M.BOUNDS.z1 - M.BOUNDS.z0) * k}" fill="none" stroke="#fff" stroke-opacity="0.5" stroke-dasharray="2 6"/>`;
for (let g = -50; g <= 50; g += 10) s += `<text x="${X(g)}" y="14" fill="#fff" text-anchor="middle">${g}</text><text x="4" y="${Z(g) + 4}" fill="#fff">${g}</text>`;
s += '</svg>';
fs.writeFileSync(OUT, s);
console.log('plan écrit : ' + OUT);
