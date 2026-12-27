import { useEffect, useMemo, useRef, useState } from 'react';
import qrcode from 'qrcode-generator';
import { CATS, CAT_KEYS, getVenue, isGradin } from './venue.js';
import { centroid, optimizeAll, placePart, sideOf } from './placement.js';
import { parseList } from './parse.js';
import { PALETTE, decodeDoc, emptyN, encodeDoc, load, newDoc, save, uid } from './store.js';
import PlanSalle from './PlanSalle.jsx';

const sum = (n) => CAT_KEYS.reduce((t, c) => t + n[c], 0);
const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
const seatsOf = (doc, venue, gid, cat) => Object.entries(doc.seats)
  .filter(([, v]) => (cat ? v === `${gid}:${cat}` : v.startsWith(`${gid}:`))).map(([k]) => venue.byId[k]);
const without = (seats, test) => Object.fromEntries(Object.entries(seats).filter(([k, v]) => !test(v, k)));
const nextNum = (doc) => doc.groups.reduce((m, g) => Math.max(m, g.num), 0) + 1;

function span(nums) {
  const out = [];
  [...nums].sort((a, b) => a - b).forEach((n) => {
    const l = out[out.length - 1];
    if (l && l[1] === n - 1) l[1] = n; else out.push([n, n]);
  });
  return out.map(([a, b]) => (a === b ? `${a}` : `${a} à ${b}`)).join(', ');
}
// Texte court à donner au client : « Face gauche, rang 3 : places 1 à 5 »
function describe(seats, venue) {
  const out = [];
  for (const sec of venue.sectors) {
    const mine = seats.filter((s) => s.sector === sec);
    if (!mine.length) continue;
    const rows = [...new Set(mine.map((s) => s.row))].sort((a, b) => a - b);
    const total = sec.seats.length;
    out.push({
      id: sec.id, label: sec.label, n: mine.length, full: mine.length === total,
      rows: rows.map((r) => ({ r, t: span(mine.filter((s) => s.row === r).map((s) => s.num)) })),
    });
  }
  return out;
}

// Place les lignes d'un groupe qui ne le sont pas encore.
function fill(doc, venue, g) {
  const seats = { ...doc.seats };
  const taken = new Set([...Object.keys(seats), ...doc.blocked]);
  const cats = CAT_KEYS.filter((c) => g.n[c]).sort((a, b) => g.n[b] - g.n[a]);
  for (const c of cats) {
    const own = Object.entries(seats).filter(([, v]) => v === `${g.id}:${c}`).map(([k]) => venue.byId[k]);
    const need = g.n[c] - own.length;
    if (need <= 0) continue;
    const mine = Object.entries(seats).filter(([, v]) => v.startsWith(`${g.id}:`)).map(([k]) => venue.byId[k]);
    const r = placePart(venue, c, need, taken, { type: g.type, side: sideOf(mine), avoidRows: doc.opts.avoidRows, target: own.length ? centroid(own) : null });
    for (const s of r.seats) { seats[s.id] = `${g.id}:${c}`; taken.add(s.id); }
  }
  return { ...doc, seats };
}

export default function App() {
  const [state, setState] = useState(load);
  const past = useRef([]);
  const [, bump] = useState(0);
  const [sel, setSel] = useState(null);
  const [mode, setMode] = useState(null); // 'move' | 'seats' | 'block'
  const [moveCat, setMoveCat] = useState(null);
  const [tab, setTab] = useState('groupes');
  const [sheet, setSheet] = useState(null); // 'add' | 'client' | 'paste' | 'menu' | 'share' | {edit}
  const [focus, setFocus] = useState(null);
  const [toast, setToast] = useState(null);
  const [q, setQ] = useState('');
  const [incoming, setIncoming] = useState(null);
  const [stored, setStored] = useState(true);

  const doc = state.docs.find((d) => d.id === state.current) || state.docs[0];
  const venue = getVenue(doc.opts.miroir);

  useEffect(() => { setStored(save(state)); }, [state]);
  useEffect(() => {
    const read = () => {
      const m = location.hash.match(/^#p=(.+)/);
      if (!m) return;
      const d = decodeDoc(m[1]);
      history.replaceState(null, '', location.pathname + location.search);
      if (d) setIncoming(d); else say('Ce lien de plan est incomplet ou abîmé.');
    };
    read();
    addEventListener('hashchange', read);
    return () => removeEventListener('hashchange', read);
  }, []);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  const say = (text) => setToast({ text, k: Date.now() });
  const change = (next, msg) => {
    past.current = [...past.current.slice(-49), doc];
    setState((s) => ({ ...s, docs: s.docs.map((d) => (d.id === doc.id ? { ...next, updated: Date.now() } : d)) }));
    if (msg) say(msg);
  };
  const undo = () => {
    const d = past.current.pop();
    if (!d) return;
    setState((s) => ({ ...s, docs: s.docs.map((x) => (x.id === d.id ? d : x)) }));
    setMode(null);
    bump((x) => x + 1);
  };
  const openDoc = (id) => { past.current = []; setSel(null); setMode(null); setFocus({ k: Date.now() }); setState((s) => ({ ...s, current: id })); setSheet(null); };
  const addDoc = (d) => { past.current = []; setSel(null); setMode(null); setState((s) => ({ docs: [d, ...s.docs].slice(0, 60), current: d.id })); setSheet(null); };

  const colors = useMemo(() => Object.fromEntries(doc.groups.map((g) => [g.id, PALETTE[(g.num - 1) % PALETTE.length]])), [doc.groups]);

  const stats = useMemo(() => {
    const blocked = new Set(doc.blocked);
    return Object.fromEntries(CAT_KEYS.map((c) => {
      const all = venue.seats.filter((s) => s.cat === c && !s.off && !blocked.has(s.id));
      const free = all.filter((s) => !doc.seats[s.id]);
      const front = isGradin(c) ? free.filter((s) => s.row <= doc.opts.avoidRows).length : 0;
      return [c, { cap: all.length, free: free.length, front }];
    }));
  }, [doc, venue]);

  const missing = (g) => CAT_KEYS.map((c) => [c, g.n[c] - seatsOf(doc, venue, g.id, c).length]).filter(([, k]) => k > 0);

  const addGroups = (list) => {
    let d = doc;
    let last = null;
    // Les plus gros d'abord : ils ont besoin des plus grands blocs
    const num0 = nextNum(d);
    const gs = list.map((x, i) => ({ id: uid(), num: num0 + i, name: x.name || (x.type === 'client' ? `Client ${num0 + i}` : `Groupe ${num0 + i}`), type: x.type || 'groupe', n: { ...emptyN(), ...x.n }, arrived: !!x.arrived, locked: false }));
    d = { ...d, groups: [...d.groups, ...gs] };
    if (gs.length > 1 && !doc.groups.length) d = { ...d, seats: optimizeAll(venue, gs, {}, d.blocked, d.opts) };
    else for (const g of [...gs].sort((a, b) => sum(b.n) - sum(a.n))) d = fill(d, venue, g);
    last = gs[gs.length - 1];
    change(d);
    setSheet(null);
    if (gs.length === 1) { setSel(last.id); const s = seatsOf(d, venue, last.id); setFocus({ seats: s, k: Date.now() }); if (last.type === 'client') setTab('plan'); } else { setSel(null); setFocus({ k: Date.now() }); }
    const lost = gs.reduce((t, g) => t + sum(g.n) - seatsOf(d, venue, g.id).length, 0);
    say(lost ? `${plural(lost, 'personne')} sans place : catégorie pleine.` : gs.length > 1 ? `${gs.length} groupes placés.` : `${last.name} : ${plural(sum(last.n), 'place')}.`);
  };

  const editGroup = (g, patch) => {
    const ng = { ...g, ...patch };
    let d = { ...doc, groups: doc.groups.map((x) => (x.id === g.id ? ng : x)) };
    if (patch.n || patch.type) {
      for (const c of CAT_KEYS) {
        if (ng.n[c] === g.n[c] && ng.type === g.type) continue;
        const own = seatsOf(d, venue, g.id, c);
        if (!g.arrived && !g.locked) d = { ...d, seats: without(d.seats, (v) => v === `${g.id}:${c}`) };
        else if (own.length > ng.n[c]) {
          const m = centroid(own);
          const drop = new Set(own.sort((a, b) => Math.hypot(b.x - m.x, b.y - m.y) - Math.hypot(a.x - m.x, a.y - m.y)).slice(0, own.length - ng.n[c]).map((s) => s.id));
          d = { ...d, seats: without(d.seats, (_, k) => drop.has(k)) };
        }
      }
      d = fill(d, venue, ng);
    }
    change(d);
    setSheet(null);
  };
  const removeGroup = (g) => {
    change({ ...doc, groups: doc.groups.filter((x) => x.id !== g.id), seats: without(doc.seats, (v) => v.startsWith(`${g.id}:`)) }, `${g.name} supprimé. « Annuler » pour revenir en arrière.`);
    setSel(null); setMode(null); setSheet(null);
  };
  const optimize = () => {
    const free = doc.groups.filter((g) => !g.arrived && !g.locked);
    if (!free.length) { say('Rien à réorganiser : tous les groupes sont arrivés ou verrouillés.'); return; }
    const ids = new Set(free.map((g) => g.id));
    const fixed = without(doc.seats, (v) => ids.has(v.split(':')[0]));
    const seats = { ...fixed, ...optimizeAll(venue, free, fixed, doc.blocked, doc.opts) };
    const kept = doc.groups.length - free.length;
    change({ ...doc, seats }, `${plural(free.length, 'groupe')} réorganisé${free.length > 1 ? 's' : ''}${kept ? `, ${kept} non touché${kept > 1 ? 's' : ''}` : ''}.`);
    setFocus({ k: Date.now() });
  };
  const overflow = (g, from, to, k) => {
    const taken = new Set([...Object.keys(doc.seats), ...doc.blocked]);
    const own = seatsOf(doc, venue, g.id);
    const r = placePart(venue, to, Math.min(k, stats[to].free), taken, { type: g.type, avoidRows: doc.opts.avoidRows, side: sideOf(own) });
    const seats = { ...doc.seats };
    r.seats.forEach((s) => { seats[s.id] = `${g.id}:${from}`; });
    change({ ...doc, seats }, `${plural(r.seats.length, 'personne')} de ${g.name} en ${CATS[to].label}.`);
    setFocus({ seats: r.seats, k: Date.now() });
  };

  const group = doc.groups.find((g) => g.id === sel);
  const show = (g) => { setSel(g.id); setMode(null); setTab('plan'); setFocus({ seats: seatsOf(doc, venue, g.id), k: Date.now() }); };

  const startMove = () => {
    const cats = CAT_KEYS.filter((c) => group.n[c]);
    setMoveCat(cats.sort((a, b) => group.n[b] - group.n[a])[0]);
    setMode('move'); setTab('plan'); setFocus({ k: Date.now() });
  };
  const onSeat = (s) => {
    if (s.off) { say(`${s.sector.label} : inutilisable.`); return; }
    const at = doc.seats[s.id];
    if (mode === 'block') {
      if (at) { say('Cette place est prise : déplacez d’abord le groupe.'); return; }
      change({ ...doc, blocked: doc.blocked.includes(s.id) ? doc.blocked.filter((x) => x !== s.id) : [...doc.blocked, s.id] });
      return;
    }
    if (mode === 'move' && group) {
      const line = `${group.id}:${moveCat}`;
      const rest = without(doc.seats, (v) => v === line);
      if (rest[s.id] || doc.blocked.includes(s.id)) { say('Place déjà prise : touchez une place libre.'); return; }
      const r = placePart(venue, s.cat, group.n[moveCat], new Set([...Object.keys(rest), ...doc.blocked]), { type: group.type, avoidRows: doc.opts.avoidRows, must: s, target: s });
      if (r.missing) { say(`Pas assez de places libres en ${CATS[s.cat].label}.`); return; }
      r.seats.forEach((x) => { rest[x.id] = line; });
      change({ ...doc, seats: rest, groups: doc.groups.map((g) => (g.id === group.id ? { ...g, locked: true } : g)) }, `${group.name} déplacé et verrouillé.`);
      setMode(null); setFocus({ seats: r.seats, k: Date.now() });
      return;
    }
    if (mode === 'seats' && group) {
      if (doc.blocked.includes(s.id)) { say('Place condamnée.'); return; }
      const lock = (gs) => gs.map((g) => (g.id === group.id ? { ...g, locked: true } : g));
      if (at?.startsWith(`${group.id}:`)) { change({ ...doc, seats: without(doc.seats, (_, k) => k === s.id), groups: lock(doc.groups) }); return; }
      if (at) { say('Place déjà prise par un autre groupe.'); return; }
      const miss = missing(group);
      const line = (miss.find(([c]) => c === s.cat) || miss[0])?.[0];
      const groups = line ? doc.groups : doc.groups.map((g) => (g.id === group.id ? { ...g, n: { ...g.n, [s.cat]: g.n[s.cat] + 1 } } : g));
      change({ ...doc, groups: lock(groups), seats: { ...doc.seats, [s.id]: `${group.id}:${line || s.cat}` } });
      return;
    }
    if (at) { setSel(at.split(':')[0]); return; }
    setSel(null);
    say(`${s.sector.label}, rang ${s.row}, place ${s.num} : ${doc.blocked.includes(s.id) ? 'condamnée' : 'libre'}.`);
  };

  const totals = { people: doc.groups.reduce((t, g) => t + sum(g.n), 0), here: doc.groups.filter((g) => g.arrived).reduce((t, g) => t + sum(g.n), 0) };
  const nq = q.trim().toLowerCase();
  const list = doc.groups.filter((g) => !nq || g.name.toLowerCase().includes(nq) || String(g.num) === nq)
    .sort((a, b) => a.arrived - b.arrived || a.num - b.num);

  return (
    <div className={`app tab-${tab}`}>
      <header className="top">
        <button className="title" onClick={() => setSheet('menu')} aria-label="Séances et réglages">
          <b>{doc.title}</b>
          <span>{totals.people ? `${totals.here} arrivés sur ${totals.people}` : 'Aucun groupe'}</span>
        </button>
        <div className="top-act">
          <button className="btn" onClick={undo} disabled={!past.current.length}>Annuler</button>
          <button className="btn" onClick={() => setSheet('share')}>Envoyer</button>
          <button className="btn" onClick={() => setSheet('menu')}>Menu</button>
        </div>
      </header>

      <div className="stats">
        {CAT_KEYS.map((c) => (
          <div key={c} className="stat" style={{ '--c': CATS[c].color }}>
            <div><span>{CATS[c].label}<i> {CATS[c].price} €</i></span><b>{stats[c].free}<i> libres</i></b></div>
            <div className="bar"><i style={{ width: `${100 - (100 * stats[c].free) / (stats[c].cap || 1)}%` }} /></div>
            <small>{stats[c].front ? `dont ${stats[c].front} au 1er rang` : `sur ${stats[c].cap}`}</small>
          </div>
        ))}
      </div>

      <main>
        <section className="side">
          <div className="add">
            <button className="btn gold" onClick={() => setSheet('add')}>Ajouter un groupe</button>
            <button className="btn" onClick={() => setSheet('client')}>Client</button>
            <button className="btn" onClick={() => setSheet('paste')}>Coller une liste</button>
          </div>
          {doc.groups.length > 0 && (
            <div className="tools">
              <input type="search" placeholder="Chercher un nom" aria-label="Chercher un nom" value={q} onChange={(e) => setQ(e.target.value)} />
              <button className="btn" onClick={optimize}>Réoptimiser</button>
            </div>
          )}
          {!doc.groups.length && (
            <div className="empty">
              <b>Entrez les groupes donnés par le bureau.</b>
              <p>L’application les place aussitôt : chaque groupe reste soudé, le plein centre reste libre pour les clients, et les 1ers rangs de gradins servent en dernier.</p>
            </div>
          )}
          {nq && !list.length && <div className="empty">Aucun groupe à ce nom.</div>}
          <ul className="list">
            {list.map((g) => {
              const seats = seatsOf(doc, venue, g.id);
              const miss = missing(g);
              return (
                <li key={g.id} className={`card ${g.id === sel ? 'on' : ''} ${g.arrived ? 'here' : ''}`} style={{ '--g': colors[g.id] }}>
                  <button className="card-main" onClick={() => show(g)}>
                    <span className="num">{g.num}</span>
                    <span className="who"><b>{g.name}</b><small>{CAT_KEYS.filter((c) => g.n[c]).map((c) => `${g.n[c]} ${CATS[c].label}`).join(', ')}{g.locked ? ', verrouillé' : ''}</small></span>
                    <span className="tot">{sum(g.n)}</span>
                  </button>
                  <div className="where">{describe(seats, venue).map((p) => (
                    <span key={p.id}><b>{p.label}</b>{p.full ? ' (entier)' : `, ${p.rows.length > 2 ? `rangs ${span(p.rows.map((r) => r.r))} (${p.n})` : p.rows.map((r) => `rang ${r.r} : ${r.t}`).join(' ; ')}`}</span>
                  ))}</div>
                  {miss.map(([c, k]) => (
                    <div key={c} className="miss">
                      <b>{k} sans place en {CATS[c].label}.</b>
                      {CAT_KEYS.filter((o) => o !== c && stats[o].free > 0).map((o) => (
                        <button key={o} className="btn sm" onClick={() => overflow(g, c, o, k)}>{Math.min(k, stats[o].free)} en {CATS[o].label}</button>
                      ))}
                    </div>
                  ))}
                  <div className="card-act">
                    <button className={`btn sm ${g.arrived ? '' : 'gold'}`} onClick={() => editGroup(g, { arrived: !g.arrived })}>{g.arrived ? 'Annuler l’arrivée' : 'Arrivé'}</button>
                    <button className="btn sm" onClick={() => setSheet({ edit: g.id })}>Modifier</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="map">
          <PlanSalle venue={venue} doc={doc} colors={colors} selected={sel} mode={mode} focus={focus} onSeat={onSeat} onArea={() => { if (!mode) setSel(null); }} />
          {mode === 'block' && <div className="dock"><p><b>Condamner des places.</b> Touchez une place libre pour la fermer ou la rouvrir.</p><div className="row"><button className="btn gold" onClick={() => setMode(null)}>Terminé</button></div></div>}
          {group && mode !== 'block' && (
            <div className="dock" style={{ '--g': colors[group.id] }}>
              <div className="dock-h"><span className="num">{group.num}</span><b>{group.name}</b><button className="x" onClick={() => { setSel(null); setMode(null); }} aria-label="Fermer">×</button></div>
              {mode === 'move' ? (
                <>
                  {CAT_KEYS.filter((c) => group.n[c]).length > 1 && <div className="seg">{CAT_KEYS.filter((c) => group.n[c]).map((c) => <button key={c} className={c === moveCat ? 'on' : ''} onClick={() => setMoveCat(c)}>{group.n[c]} {CATS[c].label}</button>)}</div>}
                  <p>Touchez une place libre : les {group.n[moveCat]} personnes s’installent autour.</p>
                  <div className="row"><button className="btn" onClick={() => setMode(null)}>Abandonner</button></div>
                </>
              ) : mode === 'seats' ? (
                <>
                  <p>Touchez une place pour l’ajouter ou la retirer.{missing(group).length ? ` Encore ${missing(group).reduce((t, [, k]) => t + k, 0)} à replacer.` : ''}</p>
                  <div className="row"><button className="btn gold" onClick={() => setMode(null)}>Terminé</button></div>
                </>
              ) : (
                <>
                  <div className="where detail">{describe(seatsOf(doc, venue, group.id), venue).map((p) => (
                    <span key={p.id}><b>{p.label}</b>{p.full ? ' (entier)' : ` ${p.rows.map((r) => `R${r.r} : ${r.t}`).join(' ; ')}`}</span>
                  ))}</div>
                  <div className="row">
                    <button className={`btn ${group.arrived ? '' : 'gold'}`} onClick={() => editGroup(group, { arrived: !group.arrived })}>{group.arrived ? 'Annuler l’arrivée' : 'Arrivé'}</button>
                    <button className="btn" onClick={startMove}>Déplacer</button>
                    <button className="btn" onClick={() => { setMode('seats'); setTab('plan'); }}>Place par place</button>
                    <button className="btn" onClick={() => editGroup(group, { locked: !group.locked })}>{group.locked ? 'Déverrouiller' : 'Verrouiller'}</button>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      </main>

      <nav className="tabs">
        <button className={tab === 'groupes' ? 'on' : ''} onClick={() => setTab('groupes')}>Groupes</button>
        <button className={tab === 'plan' ? 'on' : ''} onClick={() => setTab('plan')}>Plan</button>
        <button className="gold" onClick={() => setSheet('client')}>+ Client</button>
      </nav>

      {!stored && <div className="warn">Ce navigateur refuse l’enregistrement : utilisez « Envoyer » pour garder une copie du plan.</div>}
      {toast && <div className="toast" role="status" key={toast.k}>{toast.text}</div>}

      {sheet === 'add' && <Sheet title="Ajouter un groupe" onClose={() => setSheet(null)}><GroupForm stats={stats} onSubmit={(g) => addGroups([g])} label="Placer le groupe" /></Sheet>}
      {sheet === 'client' && <Sheet title="Placer un client" onClose={() => setSheet(null)}><ClientForm stats={stats} onSubmit={(g) => addGroups([g])} /></Sheet>}
      {sheet === 'paste' && <Sheet title="Coller une liste" onClose={() => setSheet(null)}><PasteForm onSubmit={addGroups} /></Sheet>}
      {sheet?.edit && (() => {
        const g = doc.groups.find((x) => x.id === sheet.edit);
        return g && <Sheet title="Modifier" onClose={() => setSheet(null)}><GroupForm initial={g} stats={stats} label="Enregistrer" onSubmit={(p) => editGroup(g, p)} /><button className="btn danger" onClick={() => removeGroup(g)}>Supprimer et libérer les places</button></Sheet>;
      })()}
      {sheet === 'share' && <Sheet title="Envoyer le plan" onClose={() => setSheet(null)}><Share doc={doc} say={say} /></Sheet>}
      {sheet === 'menu' && (
        <Sheet title="Séance et réglages" onClose={() => setSheet(null)}>
          <label className="f">Nom de la séance<input defaultValue={doc.title} key={doc.id} onBlur={(e) => { const t = e.target.value.trim(); if (t && t !== doc.title) change({ ...doc, title: t }); }} /></label>
          <div className="row"><button className="btn gold" onClick={() => { addDoc(newDoc(undefined, doc.opts)); say('Nouvelle séance vide. L’ancienne reste dans le menu.'); }}>Nouvelle séance</button><button className="btn" onClick={() => { setSheet(null); setFocus({ k: Date.now() }); setSel(null); setTimeout(() => print(), 300); }}>Imprimer</button><button className="btn" onClick={() => { setSel(null); setMode('block'); setTab('plan'); setSheet(null); }}>Condamner des places</button></div>
          <label className="f">Rangs de gradins à garder pour la fin
            <select value={doc.opts.avoidRows} onChange={(e) => change({ ...doc, opts: { ...doc.opts, avoidRows: +e.target.value } }, 'Réglage appliqué aux prochains placements.')}>
              <option value="0">Aucun</option><option value="1">Le 1er rang</option><option value="2">Les 2 premiers rangs</option>
            </select>
          </label>
          <label className="f">Numéros des balcons de droite
            <select value={doc.opts.miroir ? 1 : 0} onChange={(e) => change({ ...doc, opts: { ...doc.opts, miroir: e.target.value === '1' } }, 'Numérotation changée : vérifiez les groupes déjà en balcon.')}>
              <option value="1">1D au centre face, 16D à l’arrière (miroir du 1G)</option><option value="0">Comme dans la V2</option>
            </select>
          </label>
          {state.docs.length > 1 && <h3>Autres séances</h3>}
          {state.docs.filter((d) => d.id !== doc.id).map((d) => (
            <div key={d.id} className="sess">
              <button onClick={() => openDoc(d.id)}><b>{d.title}</b><small>{plural(d.groups.length, 'groupe')}, {plural(d.groups.reduce((t, g) => t + sum(g.n), 0), 'personne')}</small></button>
              <button className="btn sm" onClick={() => { if (confirm(`Effacer définitivement la séance « ${d.title} » ?`)) setState((s) => ({ ...s, docs: s.docs.filter((x) => x.id !== d.id) })); }}>Effacer</button>
            </div>
          ))}
        </Sheet>
      )}
      {incoming && (
        <Sheet title="Plan reçu" onClose={() => setIncoming(null)}>
          <p><b>{incoming.title}</b> : {plural(incoming.groups.length, 'groupe')}, {plural(incoming.groups.reduce((t, g) => t + sum(g.n), 0), 'personne')}. Il s’ajoute comme une nouvelle séance ; vos séances actuelles restent en place.</p>
          <div className="row"><button className="btn gold" onClick={() => { addDoc(incoming); setIncoming(null); }}>Ouvrir ce plan</button><button className="btn" onClick={() => setIncoming(null)}>Ignorer</button></div>
        </Sheet>
      )}

      <table className="print">
        <thead><tr><th>N°</th><th>Nom</th><th>Pers.</th><th>Emplacement</th></tr></thead>
        <tbody>{doc.groups.map((g) => <tr key={g.id}><td>{g.num}</td><td>{g.name}</td><td>{sum(g.n)}</td><td>{describe(seatsOf(doc, venue, g.id), venue).map((p) => `${p.label} ${p.full ? '(entier)' : p.rows.map((r) => `R${r.r} : ${r.t}`).join(' ; ')}`).join(' / ')}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

function Sheet({ title, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el.open) el.showModal();
  }, []);
  return (
    <dialog ref={ref} className="sheet" aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="sheet-in"><div className="sheet-h"><h2>{title}</h2><button className="x" onClick={onClose} aria-label="Fermer">×</button></div>{children}</div>
    </dialog>
  );
}

function GroupForm({ initial, stats, onSubmit, label }) {
  const [name, setName] = useState(initial?.name || '');
  const [type, setType] = useState(initial?.type || 'groupe');
  const [n, setN] = useState(() => Object.fromEntries(CAT_KEYS.map((c) => [c, initial?.n[c] || ''])));
  const nums = Object.fromEntries(CAT_KEYS.map((c) => [c, Math.max(0, Math.floor(+n[c]) || 0)]));
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (sum(nums)) onSubmit({ name: name.trim() || initial?.name, type, n: nums }); }}>
      <label className="f">Nom<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Facultatif" autoFocus={!initial} enterKeyHint="next" /></label>
      <div className="grid4">
        {CAT_KEYS.map((c) => (
          <label key={c} className="f cat" style={{ '--c': CATS[c].color }}>{CATS[c].label}
            <input type="number" inputMode="numeric" min="0" max="300" value={n[c]} onChange={(e) => setN({ ...n, [c]: e.target.value })} placeholder="0" />
            <small>{stats[c].free + (initial?.n[c] || 0)} possibles</small>
          </label>
        ))}
      </div>
      <div className="seg">
        <button type="button" className={type === 'groupe' ? 'on' : ''} onClick={() => setType('groupe')}>Groupe, sur les bords</button>
        <button type="button" className={type === 'client' ? 'on' : ''} onClick={() => setType('client')}>Client, au centre</button>
      </div>
      <button className="btn gold big" disabled={!sum(nums)}>{label}{sum(nums) ? ` (${sum(nums)})` : ''}</button>
    </form>
  );
}

function ClientForm({ stats, onSubmit }) {
  const [name, setName] = useState('');
  const [k, setK] = useState(2);
  return (
    <div>
      <div className="chips" role="group" aria-label="Nombre de personnes">{[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => <button key={i} className={i === k ? 'on' : ''} onClick={() => setK(i)}>{i}</button>)}</div>
      <label className="f">Nom<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Facultatif" /></label>
      <p className="hint">Touchez la catégorie : les meilleures places libres sont prises aussitôt.</p>
      <div className="grid4 go">
        {CAT_KEYS.map((c) => (
          <button key={c} style={{ '--c': CATS[c].color }} disabled={stats[c].free < k} onClick={() => onSubmit({ name: name.trim(), type: 'client', n: { [c]: k } })}>
            <b>{CATS[c].label}</b><small>{stats[c].free} libres</small>
          </button>
        ))}
      </div>
    </div>
  );
}

function PasteForm({ onSubmit }) {
  const [text, setText] = useState('');
  const { groups, errors } = useMemo(() => parseList(text), [text]);
  return (
    <div>
      <label className="f">Un groupe par ligne
        <textarea rows="6" autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={'Groupe 1 : 65 côté, 30 balcon, 66 face, 35 loges\nÉcole Jean Moulin : 48 face, 6 côté'} />
      </label>
      {groups.length > 0 && <ul className="prev">{groups.map((g, i) => <li key={i}><b>{g.name || `Groupe sans nom`}</b> {CAT_KEYS.filter((c) => g.n[c]).map((c) => `${g.n[c]} ${CATS[c].label}`).join(', ')}</li>)}</ul>}
      {errors.length > 0 && <div className="miss"><b>À vérifier, tout n’a pas été compris :</b>{errors.map((e, i) => <span key={i}>{e}</span>)}</div>}
      <button className="btn gold big" disabled={!groups.length} onClick={() => onSubmit(groups)}>Placer {groups.length ? plural(groups.length, 'groupe') : 'la liste'}</button>
    </div>
  );
}

function Share({ doc, say }) {
  const url = useMemo(() => `${location.origin}${location.pathname}#p=${encodeDoc(doc)}`, [doc]);
  const qr = useMemo(() => {
    try { const q = qrcode(0, 'L'); q.addData(url); q.make(); return q.createSvgTag({ cellSize: 3, margin: 9, scalable: true }); } catch { return null; }
  }, [url]);
  const copy = async () => { try { await navigator.clipboard.writeText(url); say('Lien copié.'); } catch { say('Copie refusée : sélectionnez le lien à la main.'); } };
  return (
    <div>
      <p>Le lien contient une copie du plan tel qu’il est maintenant, noms compris. Ne l’envoyez qu’à l’équipe. Les changements suivants ne se mettent pas à jour tout seuls sur l’autre appareil.</p>
      {qr && <div className="qr" dangerouslySetInnerHTML={{ __html: qr }} />}
      {qr && <p className="hint">Scannez ce code avec l’autre appareil.</p>}
      <input className="link" readOnly value={url} aria-label="Lien du plan" onFocus={(e) => e.target.select()} />
      <div className="row"><button className="btn gold" onClick={copy}>Copier le lien</button>{navigator.share && <button className="btn" onClick={() => navigator.share({ title: doc.title, url }).catch(() => {})}>Partager</button>}</div>
    </div>
  );
}
