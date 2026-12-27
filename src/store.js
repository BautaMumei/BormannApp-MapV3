import LZ from 'lz-string';
import { CAT_KEYS, getVenue } from './venue.js';

const KEY = 'plan-de-salle-v3';
export const PALETTE = ['#4cc9f0', '#ffd21f', '#7ae582', '#ff8c42', '#c79bff', '#ff6b81', '#2ec4b6', '#f7a8d8', '#9db4ff', '#d4e157', '#e0a96d', '#5fa8ff'];
export const uid = () => Math.random().toString(36).slice(2, 9);
export const emptyN = () => ({ loge: 0, face: 0, cote: 0, balcon: 0 });

export function defaultTitle() {
  const s = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  return s[0].toUpperCase() + s.slice(1);
}
export const newDoc = (title = defaultTitle(), opts) => ({
  id: uid(), title, updated: Date.now(), groups: [], seats: {}, blocked: [], opts: opts || { avoidRows: 1, miroir: true },
});

export function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s?.docs?.length) return s;
  } catch { /* stockage illisible ou indisponible */ }
  const d = newDoc();
  return { docs: [d], current: d.id };
}
export function save(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); return true; } catch { return false; }
}

const ranges = (idx) => {
  const out = [];
  idx.sort((a, b) => a - b).forEach((i) => {
    const l = out[out.length - 1];
    if (l && l[0] + l[1] === i) l[1]++; else out.push([i, 1]);
  });
  return out.map(([a, b]) => (b === 1 ? a.toString(36) : `${a.toString(36)}-${b.toString(36)}`)).join('.');
};
const unrange = (s) => (s ? s.split('.') : []).flatMap((p) => {
  const [a, b] = p.split('-');
  return Array.from({ length: b ? parseInt(b, 36) : 1 }, (_, k) => parseInt(a, 36) + k);
});

export function encodeDoc(doc) {
  const { byId } = getVenue(doc.opts.miroir);
  const by = {};
  for (const [s, v] of Object.entries(doc.seats)) (by[v] ||= []).push(byId[s].idx);
  return LZ.compressToEncodedURIComponent(JSON.stringify([
    3, doc.title, doc.opts.avoidRows, doc.opts.miroir ? 1 : 0, ranges(doc.blocked.map((s) => byId[s].idx)),
    doc.groups.map((g) => [g.name, g.type === 'client' ? 1 : 0, CAT_KEYS.map((c) => g.n[c]), g.arrived ? 1 : 0, g.locked ? 1 : 0, g.num,
      CAT_KEYS.map((c) => ranges(by[`${g.id}:${c}`] || []))]),
  ]));
}
export function decodeDoc(str) {
  try {
    const [v, title, avoidRows, miroir, blocked, groups] = JSON.parse(LZ.decompressFromEncodedURIComponent(str));
    if (v !== 3 || !Array.isArray(groups)) return null;
    const { byIdx } = getVenue(!!miroir);
    const id = (i) => { if (!byIdx[i]) throw new Error('place inconnue'); return byIdx[i].id; };
    const doc = newDoc(String(title), { avoidRows: [0, 1, 2].includes(avoidRows) ? avoidRows : 1, miroir: !!miroir });
    doc.blocked = unrange(blocked).map(id);
    for (const [name, client, n, arrived, locked, num, seats] of groups) {
      const g = { id: uid(), num: +num, name: String(name), type: client ? 'client' : 'groupe', n: emptyN(), arrived: !!arrived, locked: !!locked };
      CAT_KEYS.forEach((c, i) => {
        g.n[c] = Math.max(0, Math.floor(+n[i]) || 0);
        unrange(seats[i]).forEach((k) => { doc.seats[id(k)] = `${g.id}:${c}`; });
      });
      doc.groups.push(g);
    }
    return doc;
  } catch { return null; }
}
