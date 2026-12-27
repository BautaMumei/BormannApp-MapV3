// Moteur de placement.
// Règles : groupes soudés, 1ers rangs de gradins en dernier recours, groupes installés
// depuis l'arrière de leur catégorie, clients individuels au plus près de la face.
import { CAT_KEYS, isGradin } from './venue.js';

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

function orphans(sector, picked, isFree) {
  // Nombre de places seules laissées dans les rangs utilisés
  const rows = new Set([...picked].map((s) => s.row));
  let count = 0;
  for (const r of rows) {
    let run = 0, touches = false;
    const flush = () => { if (run === 1 && touches) count++; };
    let prev = null;
    for (const s of sector.seats) {
      if (s.row !== r) continue;
      const mine = picked.has(s);
      if (isFree(s) && !mine) {
        if (run === 0) touches = prev === true;
        run++;
      } else {
        if (mine) touches = true;
        flush();
        run = 0; touches = false;
      }
      prev = mine;
    }
    flush();
  }
  return count;
}

function shapeCost(sector, seats, isFree) {
  const n = seats.length;
  const cx = mean(seats.map((s) => s.x)), cy = mean(seats.map((s) => s.y));
  const rms = Math.sqrt(mean(seats.map((s) => (s.x - cx) ** 2 + (s.y - cy) ** 2)));
  const perRow = {};
  for (const s of seats) perRow[s.row] = (perRow[s.row] || 0) + 1;
  const rows = Object.keys(perRow).length;
  let c = (rms / (Math.sqrt(n) * 10)) * 1.1;
  if (n > 1) c += Object.values(perRow).filter((k) => k === 1).length * 0.6;
  if (n <= 6) c += (rows - 1) * 0.25;
  return c + orphans(sector, new Set(seats), isFree) * 0.35 * Math.min(1, 8 / n);
}

function placeCost(seats, ctx) {
  const d = mean(seats.map((s) => s.d)) / 160;
  const row = mean(seats.map((s) => s.row));
  const gradin = isGradin(seats[0].cat);
  let c = 0;
  if (ctx.target) {
    // Déplacement manuel ou ajout à côté : on reste près du point demandé
    c += mean(seats.map((s) => Math.hypot(s.x - ctx.target.x, s.y - ctx.target.y))) / 40;
  } else if (ctx.type === 'client') {
    c += d * 2.5 + (gradin ? Math.abs(row - 3) * 0.06 : (row - 1) * 0.1);
  } else {
    // En face, le plein centre est gardé pour les clients : pénalité plus forte
    c += (1 - d) * (seats[0].cat === 'face' ? 5 : 1.5) + (gradin ? (6 - row) * 0.02 : 0);
  }
  if (ctx.side && !ctx.target) c += (seats.filter((s) => s.sector.side !== ctx.side).length / seats.length) * 1.2;
  return c;
}

// Meilleur bloc de n places dans un seul secteur.
function bestInSector(sector, n, isFree, ctx, edge = null) {
  const usable = sector.seats.filter(isFree);
  if (usable.length < n) return null;
  const rowNums = sector.rows.map((_, i) => i + 1);
  let best = null;
  const seen = new Set();
  const consider = (seats, extra = 0) => {
    if (ctx.must && !seats.includes(ctx.must)) return;
    const key = seats.map((s) => s.idx).sort((p, q) => p - q).join();
    if (seen.has(key)) return;
    seen.add(key);
    let cost = shapeCost(sector, seats, isFree) + placeCost(seats, ctx) + extra;
    if (edge !== null) cost += (Math.abs(mean(seats.map((s) => s.a)) - edge) / 40) * 0.8;
    if (!best || cost < best.cost) best = { seats, cost };
  };
  if (usable.length === n) consider(usable);
  for (let lo = 0; lo < rowNums.length; lo++) {
    for (let hi = lo; hi < rowNums.length; hi++) {
      const pool = sector.seats.filter((s) => s.row > lo && s.row <= hi + 1);
      if (pool.filter(isFree).length < n) continue;
      for (const dir of [1, -1]) {
        const sorted = [...pool].sort((p, q) => dir * (p.a - q.a) || q.row - p.row);
        for (let i = 0; i + n <= sorted.length; i++) {
          if (!isFree(sorted[i])) continue;
          const open = {}; // rang -> 1 commencé, 2 fermé par une place prise
          const got = [];
          for (let j = i; j < sorted.length && got.length < n; j++) {
            const s = sorted[j];
            if (isFree(s)) {
              if (open[s.row] === 2) continue;
              open[s.row] = 1;
              got.push(s);
            } else if (open[s.row] === 1) open[s.row] = 2;
          }
          if (got.length === n) consider(got);
        }
      }
    }
  }
  if (!best) {
    // Plus de bloc d'un seul tenant : on resserre au maximum
    const c = ctx.must || usable[0];
    const near = [...usable].sort((p, q) => Math.hypot(p.x - c.x, p.y - c.y) - Math.hypot(q.x - c.x, q.y - c.y));
    consider(near.slice(0, n), 1.5);
  }
  return best;
}

function bestAcross(ring, n, isFree, ctx) {
  let best = null;
  const box = !isGradin(ring[0].cat);
  const splitCost = box ? 0.35 : 1.3;
  const minPart = box ? 2 : 6;
  const freeIn = ring.map((s) => s.seats.filter(isFree));
  for (let i = 0; i < ring.length; i++) {
    if (!freeIn[i].length || freeIn[i].length >= n) continue;
    if (ctx.must && ring[i] !== ctx.must.sector) continue;
    for (const dir of [1, -1]) {
      const parts = [];
      let rem = n, skips = 0;
      for (let j = i; j >= 0 && j < ring.length && rem > 0; j += dir) {
        const f = freeIn[j];
        if (!f.length) { skips++; continue; }
        const edge = dir > 0 ? ring[j].a0 : ring[j].a1;
        const c2 = { ...ctx, must: null };
        if (rem >= f.length) {
          parts.push({ sector: ring[j], seats: f });
          rem -= f.length;
        } else {
          let k = rem;
          const last = parts[parts.length - 1];
          if (last && k < minPart && f.length >= minPart && last.seats.length >= minPart * 2) {
            // Ne jamais isoler une ou deux personnes de l'autre côté d'une allée
            const keep = bestInSector(last.sector, last.seats.length - (minPart - k), isFree, { ...c2, must: ctx.must?.sector === last.sector ? ctx.must : null }, dir > 0 ? last.sector.a1 : last.sector.a0);
            if (keep) { last.seats = keep.seats; k = minPart; }
          }
          const tail = bestInSector(ring[j], k, isFree, c2, edge);
          if (!tail) break;
          parts.push({ sector: ring[j], seats: tail.seats });
          rem = 0;
        }
      }
      if (rem > 0) continue;
      const seats = parts.flatMap((p) => p.seats);
      let gap = 0;
      for (let k = 1; k < parts.length; k++) {
        const [p, q] = [parts[k - 1].sector, parts[k].sector];
        gap += Math.max(0, Math.max(p.a0, q.a0) - Math.min(p.a1, q.a1)) / 20;
      }
      const cost = parts.reduce((t, p) => t + shapeCost(p.sector, p.seats, isFree) * p.seats.length, 0) / n + placeCost(seats, ctx)
        + (parts.length - 1) * splitCost + skips * 0.8 + gap * 0.5;
      if (!best || cost < best.cost) best = { seats, cost };
    }
  }
  return best;
}

// Place n personnes dans une catégorie. taken : Set d'identifiants indisponibles.
// Renvoie { seats, cost, missing }.
export function placePart(venue, cat, n, taken, ctx = {}) {
  if (n <= 0) return { seats: [], cost: 0, missing: 0 };
  const avoid = isGradin(cat) ? ctx.avoidRows ?? 1 : 0;
  const ring = venue.ring[cat];
  const search = (minRow) => {
    const isFree = (s) => !s.off && s.row > minRow && !taken.has(s.id);
    let best = null;
    for (const s of ring) {
      if (ctx.must && s !== ctx.must.sector) continue;
      const c = bestInSector(s, n, isFree, ctx);
      if (c && (!best || c.cost < best.cost)) best = c;
    }
    const multi = bestAcross(ring, n, isFree, ctx);
    if (multi && (!best || multi.cost < best.cost)) best = multi;
    return best;
  };
  const startRow = ctx.must ? Math.min(avoid, ctx.must.row - 1) : avoid;
  for (let r = startRow; r >= 0; r--) {
    const b = search(r);
    if (b) return { seats: b.seats, cost: b.cost, missing: 0 };
  }
  const free = ring.flatMap((s) => s.seats).filter((s) => !taken.has(s.id));
  if (free.length >= n) {
    // Dernier recours : places libres dispersées
    const c = ctx.must || ctx.target || free[0];
    free.sort((p, q) => q.row - p.row || Math.hypot(p.x - c.x, p.y - c.y) - Math.hypot(q.x - c.x, q.y - c.y));
    return { seats: free.slice(0, n), cost: 8, missing: 0 };
  }
  return { seats: free, cost: 50, missing: n - free.length };
}

const sideOf = (seats) => {
  if (!seats.length) return null;
  const g = seats.filter((s) => s.sector.side === 'G').length;
  return g * 2 >= seats.length ? 'G' : 'D';
};

export const centroid = (seats) => ({ x: mean(seats.map((s) => s.x)), y: mean(seats.map((s) => s.y)) });

// Replace tous les groupes donnés, en gardant fixe tout ce qui est dans `fixed` (seatId -> valeur).
// Essaie plusieurs ordres de passage et garde le meilleur plan.
export function optimizeAll(venue, groups, fixed, blocked, opts = {}, budgetMs = 700) {
  const base = groups.flatMap((g) => CAT_KEYS.filter((c) => g.n[c] > 0).map((c) => ({ g, c, n: g.n[c] })));
  const rank = (p) => (p.g.type === 'client' ? 1 : 0);
  base.sort((p, q) => rank(p) - rank(q) || q.n - p.n);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const now = () => performance.now();
  const t0 = now();
  let best = null;
  for (let it = 0; it < 40; it++) {
    if (it && now() - t0 > budgetMs) break;
    const order = it === 0 ? base : base.map((p) => ({ p, k: rank(p) * 1e4 - p.n * (0.6 + rnd() * 0.8) })).sort((a, b) => a.k - b.k).map((o) => o.p);
    const taken = new Set([...Object.keys(fixed), ...blocked]);
    const out = {}, sides = {};
    let cost = 0;
    for (const { g, c, n } of order) {
      const r = placePart(venue, c, n, taken, { type: g.type, side: sides[g.id], avoidRows: opts.avoidRows });
      for (const s of r.seats) { taken.add(s.id); out[s.id] = `${g.id}:${c}`; }
      sides[g.id] ||= sideOf(r.seats);
      cost += r.cost * Math.sqrt(n) + r.missing * 100;
    }
    if (!best || cost < best.cost - 1e-9) best = { seats: out, cost };
  }
  return best ? best.seats : {};
}

export { sideOf };
