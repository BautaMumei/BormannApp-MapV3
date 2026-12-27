// Lit une liste écrite librement, par ex. :
//   Groupe 1 : 65 personnes en gradin de côté ; 30 personnes en balcon ; 66 en face ; 35 en loges
const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const catOf = (w) => (/^log/.test(w) ? 'loge' : /^fac/.test(w) ? 'face' : /^bal/.test(w) ? 'balcon' : 'cote');
const FILL = "(?:\\s|personnes?|pers\\b\\.?|places?|pl\\b\\.?|enfants?|adultes?|x\\b|en\\b|au\\b|aux\\b|de\\b|des\\b|du\\b|dans\\b|les\\b|la\\b|le\\b|sur\\b|gradins?|tribunes?|=|-)*";
const CAT = '(loges?|faces?|cotes?|balcons?)\\b';

export function parseList(text) {
  const groups = [];
  const errors = [];
  for (const raw of text.split(/\n+/)) {
    const line = raw.trim().replace(/^[-•*]\s+/, '');
    if (!line) continue;
    const colon = line.indexOf(':');
    const headIsName = colon > 0 && !new RegExp(CAT + '\\s*$').test(norm(line.slice(0, colon)));
    let name = headIsName ? line.slice(0, colon).trim() : '';
    const body = headIsName ? line.slice(colon + 1) : line;
    // Même longueur que l'original : on retire les accents caractère par caractère
    const nb = [...body.normalize('NFC')].map((c) => norm(c)[0] || ' ').join('').replace(/\d+\s*(?:€|euros?\b|e\b)/g, (m) => ' '.repeat(m.length));
    const n = { loge: 0, face: 0, cote: 0, balcon: 0 };
    let first = -1, used = 0;
    let ms = [...nb.matchAll(new RegExp(`(\\d+)${FILL}${CAT}`, 'g'))].map((m) => [m.index, +m[1], m[2], m[0].length]);
    if (!ms.length) ms = [...nb.matchAll(new RegExp(`${CAT}\\s*[:=]?\\s*(\\d+)`, 'g'))].map((m) => [m.index, +m[2], m[1], m[0].length]);
    for (const [i, k, w] of ms) {
      if (first < 0) first = i;
      n[catOf(w)] += k;
      used++;
    }
    const numbers = (nb.match(/\d+/g) || []).length;
    if (!used) {
      if (numbers === 0 && !headIsName) { name = line; } else if (numbers) { errors.push(line); continue; }
      groups.push({ name, n });
      continue;
    }
    if (!name) name = [...body.normalize('NFC')].slice(0, first).join('').replace(/[\s,;:–—-]+$/, '').trim();
    const prev = groups[groups.length - 1];
    if (!name && prev) { for (const c in n) prev.n[c] += n[c]; } else groups.push({ name, n });
    if (headIsName && numbers > used) errors.push(line);
  }
  return { groups: groups.filter((g) => Object.values(g.n).some(Boolean)), errors };
}
