import test from 'node:test';
import assert from 'node:assert/strict';
import { getVenue, CAT_KEYS } from '../src/venue.js';
import { optimizeAll, placePart } from '../src/placement.js';
import { parseList } from '../src/parse.js';

const V = getVenue();
const G = (id, n, type = 'groupe') => ({ id, type, n: { loge: 0, face: 0, cote: 0, balcon: 0, ...n } });
const seatsOf = (plan, key) => Object.entries(plan).filter(([, v]) => v === key).map(([k]) => V.byId[k]);
const sectors = (s) => [...new Set(s.map((x) => x.sector.id))];

test('le chapiteau compte 906 places, identifiants identiques à la V2', () => {
  const t = {};
  V.seats.forEach((s) => { t[s.cat] = (t[s.cat] || 0) + 1; });
  assert.deepEqual(t, { face: 280, cote: 240, loge: 130, balcon: 256 });
  assert.ok(V.byId['face_gauche-6-12'] && V.byId['balcon-16D-2-4'] && V.byId['loge-0g-2-2']);
});

test('groupe de l’exemple : tout le monde placé, bonne catégorie, pas de 1er rang', () => {
  const plan = optimizeAll(V, [G('a', { cote: 65, balcon: 30, face: 66, loge: 35 })], {}, []);
  for (const [c, n] of [['cote', 65], ['balcon', 30], ['face', 66], ['loge', 35]]) {
    const s = seatsOf(plan, `a:${c}`);
    assert.equal(s.length, n);
    assert.ok(s.every((x) => x.cat === c && !x.off));
    if (c === 'face' || c === 'cote') assert.ok(s.every((x) => x.row > 1));
  }
  assert.equal(sectors(seatsOf(plan, 'a:cote')).length, 1);
  assert.ok(seatsOf(plan, 'a:face').filter((x) => /^face_(gauche|droite)$/.test(x.sector.id)).length <= 8, 'centre laissé aux clients');
  assert.equal(new Set(Object.keys(plan).map((k) => V.byId[k].sector.side)).size, 1, 'groupe du même côté');
});

test('groupes sur les bords, clients au centre face', () => {
  const plan = optimizeAll(V, [G('a', { face: 40 }), G('c', { face: 4 }, 'client')], {}, []);
  assert.match(sectors(seatsOf(plan, 'a:face'))[0], /face_cote/);
  assert.match(sectors(seatsOf(plan, 'c:face'))[0], /^face_(gauche|droite)$/);
  assert.equal(new Set(seatsOf(plan, 'c:face').map((s) => s.row)).size, 1);
});

test('1er rang utilisé seulement quand la catégorie est pleine', () => {
  const free = 280 - 40;
  const ok = optimizeAll(V, [G('a', { face: free })], {}, []);
  assert.ok(Object.keys(ok).every((k) => V.byId[k].row > 1));
  const over = optimizeAll(V, [G('a', { face: free }), G('b', { face: 10 })], {}, []);
  assert.equal(seatsOf(over, 'b:face').length, 10);
  const all = placePart(V, 'face', 300, new Set());
  assert.equal(all.missing, 20);
});

test('places fixes et condamnées jamais réutilisées ; remplissage aléatoire sans perte', () => {
  let s = 3;
  const r = (k) => ((s = (s * 48271) % 2147483647) % k);
  for (let t = 0; t < 12; t++) {
    const cap = { loge: 115, face: 275, cote: 235, balcon: 250 };
    const gs = [];
    for (let i = 0; i < 45; i++) {
      const c = CAT_KEYS[r(4)];
      const n = Math.min(cap[c], i < 6 ? 15 + r(50) : 1 + r(7));
      cap[c] -= n;
      if (n) gs.push(G(`g${i}`, { [c]: n }, i < 6 ? 'groupe' : 'client'));
    }
    const fixed = { 'face_gauche-3-4': 'x:face' };
    const blocked = ['cote_gauche-4-2'];
    const plan = optimizeAll(V, gs, fixed, blocked, {}, 50);
    assert.ok(!plan['face_gauche-3-4'] && !plan['cote_gauche-4-2']);
    for (const g of gs) for (const c of CAT_KEYS) assert.equal(seatsOf(plan, `${g.id}:${c}`).length, g.n[c]);
  }
});

test('lecture d’une liste libre', () => {
  const p = parseList(`groupe 1 : 65 personnes en gradin de côté ; 30 personnes en balcon ; 66 en face ; 35 en loges
École Jean Moulin 48 face, 6 côté
Martin 4 loges 45€
CSE Airbus : loges 12, balcons 20
Collège Hugo
30 pers. en tribunes de côté
Mystère : 12 personnes`);
  const z = { loge: 0, face: 0, cote: 0, balcon: 0 };
  assert.deepEqual(p.groups, [
    { name: 'groupe 1', n: { loge: 35, face: 66, cote: 65, balcon: 30 } },
    { name: 'École Jean Moulin', n: { ...z, face: 48, cote: 6 } },
    { name: 'Martin', n: { ...z, loge: 4 } },
    { name: 'CSE Airbus', n: { ...z, loge: 12, balcon: 20 } },
    { name: 'Collège Hugo', n: { ...z, cote: 30 } },
  ]);
  assert.deepEqual(p.errors, ['Mystère : 12 personnes']);
});
