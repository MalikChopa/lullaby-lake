// Vérifie la carte du jeu (refonte/src/data/map.js) sans navigateur : format, budgets, accessibilité à pied, chemins, bâtiments,
// décors, trajets des villageois, zones, sortie de la vallée. À lancer après chaque retouche de la carte :
//   node tools/check-map.mjs            (code de sortie 1 s'il reste une erreur)
//   node tools/check-map.mjs --quiet    (erreurs et avertissements seulement)
// Les modules de logique gardent des caches : un processus = une carte.

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const R = ROOT + 'refonte/src/';
const QUIET = process.argv.includes('--quiet');

const M = await import(R + 'data/map.js');
const P = await import(R + 'data/params.js');
const G = await import(R + 'logic/mapgen.js');
const C = await import(R + 'logic/collide.js');
const N = await import(R + 'logic/nav.js');
const D = await import(R + 'logic/decor.js');
const T = await import(R + 'logic/terrain.js');
const V = await import(R + 'logic/villagers.js');
const A = await import(R + 'interior/actions.js');
const BOAT = await import(R + 'data/boat.js');
const STORY = await import(R + 'data/story.js');
const CH = await import(R + 'data/challenge.js');
const ECO = await import(R + 'data/economy.js');

const errors = [];
const warns = [];
const infos = [];
const f = (n) => (Math.round(n * 100) / 100).toString();
const at = (x, z) => `(${f(x)}, ${f(z)})`;
const err = (rule, msg) => errors.push(`[${rule}] ${msg}`);
const warn = (rule, msg) => warns.push(`[${rule}] ${msg}`);
const info = (rule, msg) => infos.push(`[${rule}] ${msg}`);

const NAV_R = P.PLAYER_RADIUS + N.NAV_CLEARANCE;
const world = C.buildWorld();
const nav = N.buildNav(world);
const lab = N.regions(nav);
const start = P.LAYOUT.playerStart;
const S = lab[nav.idx(start[0], start[1])];
const regionOf = (x, z) => {
  const k = nav.idx(x, z);
  return k < 0 ? 0 : lab[k];
};
const home = (x, z) => regionOf(x, z) === S;
const props = G.allProps();
const solids = props.filter((p) => G.PROP_SHAPES[p.type]);
const boxes = G.buildingBoxes();
const doors = D.doorFronts();
const zoneOf = (x, z) => (M.ZONES.find((q) => Math.hypot(x - q.x, z - q.z) < q.r) || { id: null }).id;
const gate = M.GATE || null; // { z } : la ligne au-delà de laquelle on ne marche plus (sortie de la vallée)

// ------------------------------------------------------------------------------------------------ format
{
  const ids = M.BUILDINGS.map((b) => b.id).sort().join(',');
  if (ids !== 'cabin,houseA,houseB,houseC,houseD,shop,workshop') err('FORMAT', 'BUILDINGS doit garder exactement les 7 identifiants : ' + ids);
  for (const b of M.BUILDINGS) {
    const want = b.id === 'cabin' ? 'cabin' : b.id === 'shop' ? 'shop' : b.id === 'workshop' ? 'workshop' : 'house';
    if (b.type !== want) err('FORMAT', `bâtiment ${b.id} : type ${b.type}, attendu ${want}`);
  }
  if (M.AREAS.filter((a) => a.id === 'plaza').length !== 1) err('FORMAT', "il faut exactement une zone d'id 'plaza' (le seul sol aplani)");
  for (const a of M.AREAS) if (!['cobble', 'clearing', 'flowers'].includes(a.kind)) err('FORMAT', `zone ${a.id} : type ${a.kind} inconnu`);
  if (M.DECKS.length > 11) err('FORMAT', `DECKS : ${M.DECKS.length} > 11 (l'ombre de la barque n'a plus de place)`);
  for (const d of M.DECKS) if (!(d.x0 < d.x1 && d.z0 < d.z1)) err('FORMAT', 'ponton mal formé ' + JSON.stringify(d));
  const vids = M.VILLAGERS.map((v) => v.id).join(',');
  if (vids !== 'shopkeeper,sailor,child,repairer,forager,walker') err('FORMAT', 'VILLAGERS : identifiants ou ordre changés : ' + vids);
  for (const v of M.VILLAGERS) {
    if (v.route.length < 2) err('FORMAT', `trajet de ${v.id} : moins de 2 points`);
    for (let i = 1; i < v.route.length; i++) if (v.route[i][0] === v.route[i - 1][0] && v.route[i][1] === v.route[i - 1][1]) err('FORMAT', `trajet de ${v.id} : point ${i} en double`);
    const a = v.route[0];
    const z = v.route[v.route.length - 1];
    if (v.loop && (a[0] !== z[0] || a[1] !== z[1])) err('FORMAT', `trajet de ${v.id} : boucle non fermée`);
    if (!v.name || !v.name.fr || !v.name.en) err('FORMAT', `villageois ${v.id} : nom fr/en manquant`);
  }
  for (const p of M.PATHS) {
    if (p.pts.length < 2) err('FORMAT', `chemin ${p.id} : moins de 2 points`);
    if (!(p.w >= 0.5)) warn('FORMAT', `chemin ${p.id} : demi-largeur ${p.w} < 0.5 (trop fin pour la grille du sol)`);
  }
  const zids = M.ZONES.map((z) => z.id).sort().join(',');
  if (zids !== 'cabin,forest,islet,landing,reeds,village') err('FORMAT', 'ZONES : identifiants changés : ' + zids);
  if ((M.BOUNDS.x1 - M.BOUNDS.x0) % 0.5 || (M.BOUNDS.z1 - M.BOUNDS.z0) % 0.5) err('FORMAT', 'BOUNDS doit être multiple de 0.5 m');
  const painters = [...fs.readFileSync(R + 'world/painters.js', 'utf8').matchAll(/^export function (\w+)\(/gm)].map((m) => m[1]);
  const kinds = fs.readFileSync(R + 'world/decor.js', 'utf8').match(/const KINDS = \{([^}]*)\}/)[1].split(',').map((s) => s.trim().split(':')[0].trim());
  for (const t of new Set(props.map((p) => p.type))) {
    if (t !== 'boat' && !painters.includes(t)) err('FORMAT', `objet '${t}' : aucun dessin (world/painters.js)`);
    if (!(t in G.PROP_SHAPES)) err('FORMAT', `objet '${t}' : absent de PROP_SHAPES`);
  }
  for (const d of M.DECOR) if (!kinds.includes(d[0])) err('FORMAT', `décor '${d[0]}' : aucun dessin (world/decor.js)`);
}

// ------------------------------------------------------------------------------------------------ budgets
{
  const counts = {};
  for (const p of props) counts[p.type] = (counts[p.type] || 0) + 1;
  for (const k of Object.keys(counts)) {
    if (!(k in G.PROP_BUDGET)) err('BUDGET', `objet '${k}' sans budget`);
    else if (counts[k] > G.PROP_BUDGET[k]) err('BUDGET', `${k} : ${counts[k]} > ${G.PROP_BUDGET[k]}`);
  }
  if (props.length > G.PROP_BUDGET.total) err('BUDGET', `total ${props.length} > ${G.PROP_BUDGET.total}`);
  info('BUDGET', `${props.length} objets : ` + Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, n]) => k + ' ' + n).join(', '));
  const lamps = props.filter((p) => p.type === 'lamp');
  info('BUDGET', `${lamps.length} lampes, dont ${lamps.filter((p) => T.landDist(p.x, p.z) < 4).length} à moins de 4 m de l'eau (reflets)`);
}

// ------------------------------------------------------------------------------------------------ accessibilité à pied
{
  if (!S) err('NAV', 'le point de départ est bloqué');
  for (const z of M.ZONES) {
    const ok = C.blockedBy(z.at[0], z.at[1], world, NAV_R) === null && home(z.at[0], z.at[1]);
    if (z.reachable && !ok) err('NAV', `zone ${z.id} : son point ${at(...z.at)} n'est pas joignable depuis le départ (${C.blockedBy(z.at[0], z.at[1], world, NAV_R)})`);
    if (!z.reachable && home(z.at[0], z.at[1])) err('NAV', `zone ${z.id} : joignable à pied alors qu'elle ne doit pas l'être`);
  }
  for (const d of doors) {
    const why = C.blockedBy(d.x, d.z, world, NAV_R);
    if (why || !home(d.x, d.z)) err('NAV', `porte ${d.id} ${at(d.x, d.z)} : ${why || 'hors de la région du départ'}`);
  }
  for (const dock of Object.values(BOAT.DOCKS)) {
    if (dock.id === 'islet') continue;
    if (!home(dock.stand[0], dock.stand[1])) err('NAV', `quai ${dock.id} ${at(...dock.stand)} : pas joignable`);
  }
  for (const s of M.SPOTS) {
    if (s.id === 'islet') continue;
    if (!home(s.x, s.z)) err('NAV', `coin de pêche ${s.id} ${at(s.x, s.z)} : pas joignable`);
  }
  for (const c of STORY.COUPLETS) {
    const k = N.nearestFree(nav, c.catSeat[0], c.catSeat[1], 2);
    if (k < 0 || lab[k] !== S) err('NAV', `siège du chat du couplet ${c.n} ${at(...c.catSeat)} : pas joignable`);
    for (const p of solids) if (Math.hypot(p.x - c.catSeat[0], p.z - c.catSeat[1]) < G.propRadius(p) + 0.35) err('NAV', `siège du chat du couplet ${c.n} : ${p.type} ${at(p.x, p.z)} dessus`);
  }
  for (const cp of STORY.CABIN_POINTS) if (!home(cp.x, cp.z)) err('NAV', `point de la cabane ${cp.id} : pas joignable`);
  // poches fermées
  const size = new Map();
  for (let k = 0; k < lab.length; k++) if (lab[k]) size.set(lab[k], (size.get(lab[k]) || 0) + 1);
  const islet = regionOf(...M.ZONES.find((z) => z.id === 'islet').at);
  const pockets = [];
  for (const [id, n] of size) {
    if (id === S || id === islet) continue;
    const k = lab.indexOf(id);
    if (gate && nav.centre(k)[1] > gate.z && Math.abs(nav.centre(k)[0] - gate.x) < 8) continue; // le bout de route derrière la barrière
    pockets.push({ n, c: nav.centre(k) });
  }
  for (const p of pockets) (p.n > 2 ? err : info)('POCHES', `poche fermée de ${p.n} case(s) vers ${at(...p.c)}`);
  info('NAV', `grille ${nav.nx} x ${nav.nz}, région du départ : ${size.get(S)} cases, îlot : ${size.get(islet) || 0}, poches : ${pockets.length}`);
  // le mur invisible ne doit jamais être ce qui arrête le joueur
  let nearEdge = 0;
  for (let k = 0; k < lab.length; k++) {
    if (lab[k] !== S) continue;
    const [x, z] = nav.centre(k);
    if (x < M.BOUNDS.x0 + 1 || x > M.BOUNDS.x1 - 1 || z < M.BOUNDS.z0 + 1 || z > M.BOUNDS.z1 - 1) nearEdge++;
    if (gate && z > gate.z + 0.3 && Math.abs(x - gate.x) < 6) err('SORTIE', `case marchable ${at(x, z)} au-delà de la barrière de la vallée`);
  }
  if (nearEdge) err('BORDS', `${nearEdge} case(s) marchables à moins de 1 m du bord invisible du monde`);
  // anciennes sauvegardes : un point quelconque est replacé à 4 m au plus ; il ne doit pas tomber dans une poche
  let trapped = 0;
  let firstTrap = null;
  for (let x = M.BOUNDS.x0 + 0.5; x < M.BOUNDS.x1; x += 1)
    for (let z = M.BOUNDS.z0 + 0.5; z < M.BOUNDS.z1; z += 1) {
      if (T.landDist(x, z) < 0 && !T.deckAt(x, z)) continue; // on ne sauvegarde pas dans l'eau
      if (T.boundaryDist(x, z) > 1) continue; // ni dans la falaise
      if (gate && z > gate.z) continue; // ni derrière la barrière
      const u = C.unstick(x, z, world);
      if (!u) continue;
      const k = N.nearestFree(nav, u.x, u.z, 1);
      if (k >= 0 && lab[k] !== S && lab[k] !== islet) {
        trapped++;
        firstTrap = firstTrap || [x, z];
      }
    }
  if (trapped) warn('SAUVEGARDES', `${trapped} point(s) du quadrillage seraient replacés dans une poche fermée (ex. ${at(...firstTrap)})`);
}

// ------------------------------------------------------------------------------------------------ chemins
{
  const cabinDoor = doors.find((d) => d.id === 'cabin');
  for (const p of M.PATHS) {
    let blocked = 0;
    let first = null;
    let dry = Infinity;
    let dryAt = null;
    for (let i = 0; i < p.pts.length - 1; i++) {
      const [ax, az] = p.pts[i];
      const [bx, bz] = p.pts[i + 1];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.25));
      for (let s = 0; s <= n; s++) {
        const x = ax + ((bx - ax) * s) / n;
        const z = az + ((bz - az) * s) / n;
        if (gate && z > gate.z - 0.8 && Math.abs(x - gate.x) < 8) continue; // derrière la barrière : décor seulement
        if (Math.hypot(x - cabinDoor.x, z - cabinDoor.z) < 2.3) continue; // le chemin part du seuil de la cabane
        const why = p.id === 'cabin-pier' ? null : C.blockedBy(x, z, world, NAV_R); // le chemin de la cabane longe son mur depuis toujours
        if (why) {
          blocked++;
          first = first || `${why} en ${at(x, z)}`;
        }
        if (!T.deckAt(x, z)) {
          const ld = T.landDist(x, z);
          if (ld < dry) {
            dry = ld;
            dryAt = [x, z];
          }
        }
      }
    }
    if (blocked) err('CHEMIN', `${p.id} : ${blocked} point(s) bloqué(s), d'abord ${first}`);
    if (dry < 0.35 + NAV_R) err('CHEMIN', `${p.id} : passe à ${f(dry)} m de l'eau en ${at(...dryAt)}`);
    else if (dry < p.w + 0.3) warn('CHEMIN', `${p.id} : son bord touche presque l'eau (${f(dry)} m en ${at(...dryAt)})`);
    // chaque bout rejoint quelque chose
    for (const end of [p.pts[0], p.pts[p.pts.length - 1]]) {
      const [x, z] = end;
      if (gate && z > gate.z) continue;
      let ok = !!T.deckAt(x, z, -1);
      for (const q of M.PATHS) if (q !== p && T.distToPolyline(x, z, q.pts) < 1.2) ok = true;
      for (const a of M.AREAS) if (a.kind !== 'flowers' && Math.hypot(x - a.x, z - a.z) < a.r + 1) ok = true;
      for (const d of doors) if (Math.hypot(x - d.x, z - d.z) < 1.6) ok = true;
      for (const s of M.SPOTS) if (Math.hypot(x - s.x, z - s.z) < s.r + 1.2) ok = true;
      if (!ok) warn('CHEMIN', `${p.id} : le bout ${at(x, z)} ne rejoint ni chemin, ni place, ni ponton, ni porte`);
    }
  }
  // un chemin au pied d'une porte de boutique ou d'atelier : on entrerait en touchant la rue
  for (const d of doors) {
    const b = M.BUILDINGS.find((q) => q.id === d.id);
    const tapR = b.type === 'shop' || b.type === 'workshop' ? 2.2 : 1.0;
    for (const p of M.PATHS) {
      if (p.id === 'cabin-pier') continue;
      const dist = T.distToPolyline(d.x, d.z, p.pts);
      const ends = Math.min(Math.hypot(d.x - p.pts[0][0], d.z - p.pts[0][1]), Math.hypot(d.x - p.pts[p.pts.length - 1][0], d.z - p.pts[p.pts.length - 1][1]));
      if (dist < tapR && ends > dist + 0.01) warn('PORTE', `${d.id} : le chemin ${p.id} passe à ${f(dist)} m du pas de porte (un appui sur la rue ferait entrer)`);
    }
  }
}

// ------------------------------------------------------------------------------------------------ bâtiments
{
  for (const b of M.BUILDINGS) {
    const cos = Math.cos(b.rot);
    const sin = Math.sin(b.rot);
    const pt = (lx, lz) => [b.x + lx * cos + lz * sin, b.z - lx * sin + lz * cos];
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const [x, z] = pt((sx * b.w) / 2, (sz * b.d) / 2);
      if (T.landDist(x, z) < 1.0) err('BATIMENT', `${b.id} : coin ${at(x, z)} à ${f(T.landDist(x, z))} m de l'eau`);
      if (T.boundaryDist(x, z) > -0.5) err('BATIMENT', `${b.id} : coin ${at(x, z)} dans la falaise`);
    }
    // posé à plat : ni flottant, ni enterré
    const [fx, fz] = pt(0, b.d / 2);
    const gy = T.heightAt(fx, fz) - 0.05;
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i <= 8; i++)
      for (let j = 0; j <= 8; j++) {
        const [x, z] = pt((i / 8 - 0.5) * b.w, (j / 8 - 0.5) * b.d);
        const h = T.heightAt(x, z);
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
      }
    const floats = gy - 0.3 - lo;
    const buried = hi - (gy + 0.12);
    if (b.id !== 'cabin' && (floats > 0.3 || buried > 0.3)) err('RELIEF', `${b.id} : flotte de ${f(Math.max(0, floats))} m, enterré de ${f(Math.max(0, buried))} m`);
    else info('RELIEF', `${b.id} : sol à ${f(gy)} m, flotte ${f(Math.max(0, floats))}, enterré ${f(Math.max(0, buried))}`);
  }
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      // écart entre deux boîtes orientées, par échantillonnage du contour de l'une
      const a = boxes[i];
      const b = boxes[j];
      if (Math.hypot(a.x - b.x, a.z - b.z) > 14) continue;
      let gap = Infinity;
      for (const [u, v] of [[a, b], [b, a]]) {
        const c = Math.cos(u.rot);
        const s = Math.sin(u.rot);
        for (let t = 0; t <= 40; t++)
          for (const [lx, lz] of [[(t / 20 - 1) * u.hw, -u.hd], [(t / 20 - 1) * u.hw, u.hd], [-u.hw, (t / 20 - 1) * u.hd], [u.hw, (t / 20 - 1) * u.hd]]) gap = Math.min(gap, G.distToBox(u.x + lx * c + lz * s, u.z - lx * s + lz * c, v));
      }
      if (gap < 1.3 && gap >= 0.3) err('BATIMENT', `${a.id} et ${b.id} : passage de ${f(gap)} m (ni fermé, ni franchissable)`);
      if (gap < 0.01) err('BATIMENT', `${a.id} et ${b.id} se touchent`);
    }
  // repères d'action : deux portes trop proches se disputent l'invite
  const marks = doors.map((d) => {
    const b = M.BUILDINGS.find((q) => q.id === d.id);
    return { id: d.id, x: d.x, z: d.z, r: b.type === 'shop' ? ECO.SHOP.useDistance : b.type === 'workshop' ? CH.POINTS.workshopR : b.type === 'cabin' ? CH.POINTS.cabinR : A.doorRadius(b) };
  });
  marks.push({ id: 'panneau', x: CH.POINTS.board.x, z: CH.POINTS.board.z, r: CH.POINTS.board.useDistance });
  for (let i = 0; i < marks.length; i++)
    for (let j = i + 1; j < marks.length; j++) {
      const d = Math.hypot(marks[i].x - marks[j].x, marks[i].z - marks[j].z);
      if (d < marks[i].r + marks[j].r) warn('PORTE', `${marks[i].id} et ${marks[j].id} : repères à ${f(d)} m (rayons ${marks[i].r} + ${marks[j].r})`);
    }
  for (const d of doors) for (const s of M.SPOTS) if (Math.hypot(d.x - s.x, d.z - s.z) < s.r) err('PORTE', `${d.id} : pas de porte dans le coin de pêche ${s.id}`);
}

// ------------------------------------------------------------------------------------------------ objets posés à la main
{
  const KNOWN = new Set(['bench:-7.9:9.3']); // le banc sous la fenêtre de la cabane touche le mur, c'est voulu
  for (const p of solids) {
    if (p.src === 'scatter') continue;
    const r = G.propRadius(p);
    const key = `${p.type}:${p.x}:${p.z}`;
    for (const b of boxes) if (G.distToBox(p.x, p.z, b) < r * 0.85 && !KNOWN.has(key)) err('OBJET', `${p.type} ${at(p.x, p.z)} dans le bâtiment ${b.id}`);
    if (p.src === 'placed') {
      if (!T.deckAt(p.x, p.z) && T.landDist(p.x, p.z) < r + 0.3 && !T.onIslet(p.x, p.z, 1)) err('OBJET', `${p.type} ${at(p.x, p.z)} dans l'eau ou sur le bord`);
      if (T.boundaryDist(p.x, p.z) > -r && !T.onIslet(p.x, p.z, 2)) err('OBJET', `${p.type} ${at(p.x, p.z)} dans la falaise`);
      for (const s of M.SPOTS) if (Math.hypot(p.x - s.x, p.z - s.z) < s.r + r) err('OBJET', `${p.type} ${at(p.x, p.z)} dans le coin de pêche ${s.id}`);
      for (const q of solids) {
        if (q === p || q.src !== 'placed' || (q.x === p.x && q.z === p.z)) continue;
        if (q.x < p.x || (q.x === p.x && q.z < p.z)) continue;
        const d = Math.hypot(p.x - q.x, p.z - q.z);
        if (d < (r + G.propRadius(q)) * 0.7) warn('OBJET', `${p.type} ${at(p.x, p.z)} et ${q.type} ${at(q.x, q.z)} se chevauchent`);
      }
    }
  }
  // le panneau des commandes : l'objet dessiné et le point utilisable doivent coïncider
  const B = CH.POINTS.board;
  const sign = M.PROPS.find((p) => p[0] === 'sign' && p[1] === B.x && p[2] === B.z);
  if (!sign) err('PANNEAU', `aucun 'sign' de la carte en ${at(B.x, B.z)} (data/challenge.js POINTS.board)`);
  else if (sign[3] !== B.rot) err('PANNEAU', 'rotation différente entre la carte et POINTS.board');
  const plaza = M.AREAS.find((a) => a.id === 'plaza');
  if (plaza && Math.hypot(B.x - plaza.x, B.z - plaza.z) > plaza.r + 0.5) warn('PANNEAU', 'le panneau des commandes n’est pas sur la place');
  let usable = false;
  for (let k = 0; k < lab.length && !usable; k++) {
    if (lab[k] !== S) continue;
    const [x, z] = nav.centre(k);
    if (Math.hypot(x - B.x, z - B.z) < B.useDistance - 0.3) usable = true;
  }
  if (!usable) err('PANNEAU', 'aucune case marchable à portée du panneau');
  if (plaza && T.landDist(plaza.x, plaza.z) < plaza.r + 1.5) err('PLACE', "la place est trop près de l'eau : l'aplanissement soulèverait la berge");
}

// ------------------------------------------------------------------------------------------------ ce que la vue par défaut cache
{
  // la caméra regarde vers le nord, de haut (45 degrés) : un bâtiment juste au sud d'un objet le cache derrière son toit
  const hiddenBy = (x, z) => {
    const g = T.heightAt(x, z) + 0.9;
    for (const b of M.BUILDINGS) {
      const box = boxes.find((q) => q.id === b.id);
      const top = T.heightAt(b.x, b.z) + (b.wallH || 2.6) + (b.roofH || 1.6) * 0.4;
      for (let t = 0.3; t < 8; t += 0.1) if (G.distToBox(x, z + t, box) < 0.35 && g + t * 0.9 < top) return b.id;
    }
    return null;
  };
  const seen = [['panneau des commandes', CH.POINTS.board.x, CH.POINTS.board.z]];
  for (const d of doors) seen.push(['porte ' + d.id, d.x, d.z]);
  for (const s of M.SPOTS) seen.push(['coin de pêche ' + s.id, s.x, s.z]);
  for (const p of props) if (p.src === 'placed' && ['stall', 'well', 'bench', 'sign', 'lamp'].includes(p.type)) seen.push([p.type, p.x, p.z]);
  for (const [name, x, z] of seen) {
    const b = hiddenBy(x, z);
    if (b) warn('VUE', `${name} ${at(x, z)} : caché par le toit de ${b} dans la vue par défaut`);
  }
  // la plateforme d'un bâtiment ne doit entamer ni la falaise ni la berge
  for (const b of M.BUILDINGS) {
    if (b.type === 'cabin') continue;
    const cos = Math.cos(b.rot);
    const sin = Math.sin(b.rot);
    let cliff = 0;
    let wet = 0;
    for (let lx = -b.w / 2 - 3; lx <= b.w / 2 + 3; lx += 0.25)
      for (let lz = -b.d / 2 - 3; lz <= b.d / 2 + 3; lz += 0.25) {
        const out = Math.hypot(Math.max(Math.abs(lx) - b.w / 2, 0), Math.max(Math.abs(lz) - b.d / 2, 0)); // distance au mur
        const x = b.x + lx * cos + lz * sin;
        const z = b.z - lx * sin + lz * cos;
        if (out < 2.6 && T.boundaryDist(x, z) > -0.5) cliff++;
        if (out < 2.0 && T.landDist(x, z) < 0) wet++;
      }
    if (cliff) err('RELIEF', `${b.id} : sa plateforme entame la falaise`);
    if (wet) warn('RELIEF', `${b.id} : sa plateforme arrive jusqu'à l'eau`);
  }
}

// ------------------------------------------------------------------------------------------------ décors
{
  for (const d of M.DECOR) {
    const why = D.decorClear(d);
    if (why) err('DECOR', `${d[0]} ${at(d[1], d[2])} : gêné par ${why}`);
  }
  const hd = D.houseDecor();
  const per = {};
  for (const d of hd) per[d[5] || d.house || '?'] = (per[d[5] || d.house || '?'] || 0) + 1;
  info('DECOR', `${M.DECOR.length} décors posés, ${hd.length} décors de maison générés (25 avant la refonte)`);
  if (hd.length < 18) warn('DECOR', `seulement ${hd.length} décors de maison : les façades sont trop serrées contre une rue ou un trajet`);
  const circles = D.allDecor().flatMap((d, i) => D.decorCircles(d).map((c) => ({ ...c, i, kind: d[0] })));
  let overlaps = 0;
  let firstO = '';
  for (let i = 0; i < circles.length; i++)
    for (let j = i + 1; j < circles.length; j++) {
      const a = circles[i];
      const b = circles[j];
      if (a.i === b.i) continue;
      if (Math.hypot(a.x - b.x, a.z - b.z) < (a.r + b.r) * 0.8) {
        overlaps++;
        firstO = firstO || `${a.kind} ${at(a.x, a.z)} / ${b.kind} ${at(b.x, b.z)}`;
      }
    }
  if (overlaps) warn('DECOR', `${overlaps} chevauchement(s) entre décors, d'abord ${firstO}`);
}

// ------------------------------------------------------------------------------------------------ villageois
{
  const KNOWN = { walker: 3 }; // le promeneur frôle la clôture de la cabane depuis toujours
  for (const v of M.VILLAGERS) {
    let centre = 0;
    let side = 0;
    let off = 0;
    let wet = 0;
    let first = '';
    for (let i = 0; i < v.route.length - 1; i++) {
      const [ax, az] = v.route[i];
      const [bx, bz] = v.route[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.ceil(len / 0.2));
      const ux = (bx - ax) / len;
      const uz = (bz - az) / len;
      for (let s = 0; s <= n; s++) {
        const x = ax + ((bx - ax) * s) / n;
        const z = az + ((bz - az) * s) / n;
        const c = C.blockedBy(x, z, world, P.PLAYER_RADIUS);
        if (c) {
          centre++;
          first = first || `${c} en ${at(x, z)}`;
        }
        for (const k of [V.MAX_SIDE, -V.MAX_SIDE]) {
          const w = C.blockedBy(x - uz * k, z + ux * k, world, 0.2);
          if (w) {
            side++;
            first = first || `${w} sur le côté en ${at(x - uz * k, z + ux * k)}`;
          }
        }
        if (!T.deckAt(x, z) && T.landDist(x, z) < 0.35 + V.MAX_SIDE) wet++;
        let on = !!T.deckAt(x, z, -0.3);
        for (const p of M.PATHS) if (T.distToPolyline(x, z, p.pts) <= Math.max(0.15, p.w - 0.5)) on = true;
        for (const a of M.AREAS) if (a.kind !== 'flowers' && Math.hypot(x - a.x, z - a.z) < a.r) on = true;
        if (!on) off++;
      }
    }
    if (centre) err('TRAJET', `${v.id} : ${centre} point(s) bloqué(s), d'abord ${first}`);
    else if (side > (KNOWN[v.id] || 0)) err('TRAJET', `${v.id} : ${side} pas de côté bloqué(s), d'abord ${first}`);
    if (wet) warn('TRAJET', `${v.id} : ${wet} point(s) où un pas de côté met les pieds au bord de l'eau`);
    if (off) err('TRAJET', `${v.id} : ${off} point(s) hors des chemins et des places`);
    if (!home(v.route[0][0], v.route[0][1])) err('TRAJET', `${v.id} : départ du trajet pas joignable`);
  }
  const sailor = M.VILLAGERS.find((v) => v.id === 'sailor');
  const stand = BOAT.DOCKS.landing.stand;
  if (Math.min(...sailor.route.map(([x, z]) => Math.hypot(x - stand[0], z - stand[1]))) > 9) err('TRAJET', "le capitaine ne passe plus près de l'embarcadère (les textes disent d'aller lui parler là)");
}

// ------------------------------------------------------------------------------------------------ zones
{
  const want = [];
  for (const d of doors) if (d.id !== 'cabin' && d.id !== 'workshop') want.push([d.id, d.x, d.z, 'village']);
  const plaza = M.AREAS.find((a) => a.id === 'plaza');
  if (plaza) want.push(['place', plaza.x, plaza.z, 'village']);
  const spot = (id) => M.SPOTS.find((s) => s.id === id);
  want.push(['coin embarcadère', spot('jetty').x, spot('jetty').z, 'landing'], ['quai de la barque', ...BOAT.DOCKS.landing.stand, 'landing']);
  want.push(['clairière', -30, 24, 'forest'], ['caillebotis', spot('boardwalk').x, spot('boardwalk').z, 'reeds'], ['départ', ...start, 'cabin']);
  for (const [name, x, z, id] of want) if (zoneOf(x, z) !== id) err('ZONE', `${name} ${at(x, z)} : annoncé « ${zoneOf(x, z)} », attendu « ${id} »`);
}

// ------------------------------------------------------------------------------------------------ végétation semée
{
  const keep = [];
  for (const d of doors) keep.push([d.id, d.x, d.z, 0.45]);
  for (const z of M.ZONES) keep.push(['zone ' + z.id, z.at[0], z.at[1], 0.4]);
  for (const dock of Object.values(BOAT.DOCKS)) keep.push(['quai ' + dock.id, dock.stand[0], dock.stand[1], 0.4]);
  for (const c of STORY.COUPLETS) keep.push(['chat ' + c.n, c.catSeat[0], c.catSeat[1], 0.35]);
  for (const p of solids) {
    if (p.src !== 'scatter') continue;
    for (const [name, x, z, r] of keep) if (Math.hypot(p.x - x, p.z - z) < G.propRadius(p) + r) err('SEMIS', `${p.type} semé ${at(p.x, p.z)} sur ${name}`);
  }
  const inside = solids.filter((p) => p.src === 'scatter' && T.boundaryDist(p.x, p.z) < 0);
  info('SEMIS', `${inside.length} arbres, buissons et rochers semés dans la zone marchable`);
}

// ------------------------------------------------------------------------------------------------ bilan
if (!QUIET) for (const s of infos) console.log('  ' + s);
for (const s of warns) console.log('~ ' + s);
for (const s of errors) console.log('✗ ' + s);
console.log(`${errors.length} erreur(s), ${warns.length} avertissement(s)`);
process.exit(errors.length ? 1 : 0);
