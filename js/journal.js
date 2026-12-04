/*
 * Journal de visites : ce que j'ai fait, jour par jour.
 *
 * Gardé dans le navigateur (clé carnet-journal-v1, synchronisée entre
 * appareils), partagé entre le plan, les restaurants et les Chroniques :
 *   { "2026-12-04": [{ k: 'a'|'d'|'s' (attraction, restaurant, boutique), name, t: horodatage, wait?: min, lat?, lng? }] }
 *
 *   journal.button(kind, name, extra?) → bouton « Fait aujourd'hui » à bascule
 *   journal.toggle(kind, name, extra?) / add / remove / has(kind, name)
 *   journal.days()               → { jour: [entrées] }
 *   journal.onChange(fn)
 * L'attente notée est celle affichée en direct au moment de cocher.
 */
(() => {
  const KEY = 'carnet-journal-v1';
  const listeners = new Set();
  const parisDay = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
  const today = () => parisDay.format(new Date());
  // Noms corrigés : les entrées déjà notées sous l'ancien nom suivent.
  const RENOMMEES = { 'Art of Disney Animation': 'Animation Academy' };
  const read = () => {
    let d; try { d = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
    let change = false;
    for (const l of Object.values(d)) if (Array.isArray(l)) for (const e of l) if (RENOMMEES[e?.name]) { e.name = RENOMMEES[e.name]; change = true; }
    if (change) try { localStorage.setItem(KEY, JSON.stringify(d)); } catch {}
    return d;
  };
  const write = d => { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch {} listeners.forEach(f => { try { f(d); } catch {} }); envoyerResume(d); };
  /* Résumé du jour pour la notification du soir (envoyée par le serveur après
     le train du retour). Regroupé : un envoi 2 min après la dernière coche (une écriture). */
  let minuteur = 0;
  function envoyerResume(d) {
    if (document.documentElement.hasAttribute('data-invite') || location.hostname.endsWith('github.io')) return;
    clearTimeout(minuteur);
    minuteur = setTimeout(() => {
      const j = today(), l = (d[j] || []).slice().sort((a, b) => a.t - b.t), att = l.filter(e => e.k === 'a');
      let m = 0, prev = null;
      for (const e of l) if (e.lat != null) { if (prev) { const r = Math.PI / 180, h = Math.sin((e.lat - prev.lat) * r / 2) ** 2 + Math.cos(prev.lat * r) * Math.cos(e.lat * r) * Math.sin((e.lng - prev.lng) * r / 2) ** 2; m += 2 * 6371000 * Math.asin(Math.sqrt(h)) * 1.3; } prev = e; }
      if (!att.length && !l.some(e => e.k === 'd')) return; // rien aujourd'hui : le serveur n'en ferait rien
      const corps = JSON.stringify({ jour: j, attractions: att.length, repas: l.filter(e => e.k === 'd').length, file: att.reduce((s, e) => s + (e.wait || 0), 0), km: m / 1000, top: att.length ? att[att.length - 1].name : '', sr: att.filter(e => e.sr).length });
      // Rien de neuf depuis le dernier envoi (une coche ajoutée puis retirée…) : pas d'écriture sur le serveur.
      try { if (localStorage.getItem('carnet-resume-envoye-v1') === corps) return; localStorage.setItem('carnet-resume-envoye-v1', corps); } catch {}
      fetch('/api/push/journal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: corps, keepalive: true }).catch(() => {});
    }, 120000);
  }
  // Journées hors bilan (ex. visite avant le pass) : gardées dans le journal,
  // écartées des bilans, records et de la rentabilité du pass.
  const horsBilan = () => { try { return JSON.parse(localStorage.getItem('carnet-hors-bilan-v1')) || []; } catch { return []; } };
  const fold = v => String(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’`]/g, "'").replace(/[^a-z0-9]+/g, ' ').trim();
  const match = (e, kind, name) => e.k === kind && fold(e.name) === fold(name);

  // Coordonnées et attente du moment, quand la page les connaît.
  function context(kind, name) {
    const out = {};
    const pts = window.parkMapPoints?.[kind] || {};
    const hit = pts[name] || Object.entries(pts).find(([n]) => fold(n) === fold(name))?.[1];
    if (hit) { out.lat = hit[0]; out.lng = hit[1]; }
    if (kind === 'a' && hit?.[2] && window.parkLive) {
      const info = window.parkLive.get(hit[2]);
      if (info?.status === 'OPERATING' && typeof info.wait === 'number') out.wait = info.wait;
    }
    return out;
  }

  const has = (kind, name, day = today()) => (read()[day] || []).some(e => match(e, kind, name));
  function add(kind, name, extra = {}) {
    const d = read(), day = today();
    if ((d[day] || []).some(e => match(e, kind, name))) return;
    const e = { k: kind, name, t: Date.now(), ...context(kind, name) };
    for (const [k, v] of Object.entries(extra)) if (v != null && v !== '') e[k] = v;
    (d[day] ||= []).push(e);
    write(d);
  }
  function remove(kind, name, day = today()) {
    const d = read();
    if (!d[day]) return;
    d[day] = d[day].filter(e => !match(e, kind, name));
    if (!d[day].length) delete d[day];
    write(d);
  }
  /* Ajout après coup depuis le Journal : un jour et une heure choisis. */
  // encore : un nouveau tour de la même attraction, noté comme une étape à part.
  function addJour(day, kind, name, t, encore = false) {
    const d = read();
    if (!encore && (d[day] || []).some(e => match(e, kind, name))) return false;
    while ((d[day] || []).some(e => e.t === t)) t++; // l'heure sert d'identifiant à l'étape
    (d[day] ||= []).push({ k: kind, name, t, ...context(kind, name), wait: undefined });
    delete d[day][d[day].length - 1].wait;
    d[day].sort((a, b) => a.t - b.t);
    write(d); return true;
  }
  /* Changer l'heure d'une étape (et donc l'ordre de la journée). */
  // L'étape est retrouvée par son heure actuelle (t0) : deux tours d'une même attraction restent distincts.
  function heure(day, t0, t) {
    const d = read(), e = (d[day] || []).find(x => x.t === t0);
    if (!e || !Number.isFinite(t)) return;
    e.t = t; d[day].sort((a, b) => a.t - b.t);
    write(d);
  }
  function retirerEtape(day, t0) {
    const d = read();
    if (!d[day]) return;
    d[day] = d[day].filter(e => e.t !== t0);
    if (!d[day].length) delete d[day];
    write(d);
  }
  /* Plusieurs tours de la même attraction dans la journée : e.n (1 par défaut). */
  function tours(day, t0, delta) {
    const d = read(), e = (d[day] || []).find(x => x.t === t0);
    if (!e) return;
    const n = Math.max(1, Math.min(20, (e.n || 1) + delta));
    if (n === 1) delete e.n; else e.n = n;
    write(d);
  }
  function toggle(kind, name, extra) {
    if (has(kind, name)) { remove(kind, name); return false; }
    add(kind, name, extra); return true;
  }

  const style = document.createElement('style');
  style.textContent = `
  .jrnBtn{display:inline-flex;align-items:center;gap:6px;border:1px solid #84c7a099;background:transparent;color:#9be0b4;border-radius:999px;padding:6px 12px;font:600 12px 'Jost',Arial,sans-serif;cursor:pointer;white-space:nowrap}
  .jrnBtn:hover,.jrnBtn:focus-visible{background:#84c7a01f;outline:none}
  .jrnBtn[aria-pressed="true"]{background:#84c7a0;color:#1b1418;border-color:#84c7a0}`;
  document.head.append(style);
  const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const label = (kind, on) => on ? (kind === 's' ? '✓ Visitée aujourd’hui' : '✓ Fait aujourd’hui') : kind === 'd' ? '🍽 Mangé ici aujourd’hui' : kind === 's' ? '🛍 Visitée aujourd’hui' : '☐ Fait aujourd’hui';
  // extra : { wait, lat, lng } connus de la page (attente affichée, position du repère).
  function button(kind, name, extra) {
    const on = has(kind, name);
    const x = extra && Object.keys(extra).length ? ` data-jrn-extra="${esc(JSON.stringify(extra))}"` : '';
    return `<button type="button" class="jrnBtn" data-jrn-kind="${kind}" data-jrn-name="${esc(name)}"${x} aria-pressed="${on}">${label(kind, on)}</button>`;
  }
  function refreshButtons() {
    for (const b of document.querySelectorAll('[data-jrn-name]')) {
      const on = has(b.dataset.jrnKind, b.dataset.jrnName);
      b.setAttribute('aria-pressed', String(on));
      b.textContent = label(b.dataset.jrnKind, on);
    }
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-jrn-name]');
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    let extra;
    try { extra = b.dataset.jrnExtra ? JSON.parse(b.dataset.jrnExtra) : undefined; } catch {}
    toggle(b.dataset.jrnKind, b.dataset.jrnName, extra);
    refreshButtons();
  }, true);
  addEventListener('storage', e => { if (e.key === KEY) refreshButtons(); });

  // bilan() : les journées qui comptent dans les bilans ; horsBilan(jour) : écartée ?
  // Le chrono de file (file.js) écrit directement : le résumé du soir suit quand même.
  addEventListener('storage', e => { if (e.key === KEY) envoyerResume(read()); });
  /* Comparaison avec la visite précédente (hors bilan écartées) : attractions,
     file, marche et minutes gagnées en Single Rider (file chronométrée en SR
     comparée à l'attente affichée). journal.compare(jour) → { avant, a, b } ou null ;
     journal.compareTexte(jour) → « Par rapport au 17 novembre : … » ou ''. */
  function statsJour(l) {
    const s = (l || []).slice().sort((a, b) => a.t - b.t), att = s.filter(e => e.k === 'a');
    let m = 0, p = null;
    for (const e of s) if (e.lat != null) { if (p) { const r = Math.PI / 180, h = Math.sin((e.lat - p.lat) * r / 2) ** 2 + Math.cos(p.lat * r) * Math.cos(e.lat * r) * Math.sin((e.lng - p.lng) * r / 2) ** 2; m += 2 * 6371000 * Math.asin(Math.sqrt(h)) * 1.3; } p = e; }
    return { att: att.reduce((x, e) => x + (e.n || 1), 0), file: att.reduce((x, e) => x + (e.wait || 0), 0), km: m / 1000, sr: att.reduce((x, e) => x + (e.sr && typeof e.affiche === 'number' && e.affiche > (e.wait || 0) ? e.affiche - (e.wait || 0) : 0), 0) };
  }
  function compare(jour) {
    const d = read(), hb = horsBilan();
    if (!(d[jour] || []).some(e => e.k === 'a')) return null;
    const avant = Object.keys(d).filter(k => k < jour && !hb.includes(k) && (d[k] || []).some(e => e.k === 'a')).sort().pop();
    return avant ? { avant, a: statsJour(d[avant]), b: statsJour(d[jour]) } : null;
  }
  function compareTexte(jour) {
    const c = compare(jour); if (!c) return '';
    const { a, b } = c, out = [], dur = m => m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`;
    const da = b.att - a.att; out.push(da ? `${Math.abs(da)} attraction${Math.abs(da) > 1 ? 's' : ''} de ${da > 0 ? 'plus' : 'moins'}` : 'autant d’attractions');
    const df = b.file - a.file; if (Math.abs(df) >= 5) out.push(`${dur(Math.abs(df))} de file en ${df > 0 ? 'plus' : 'moins'}`);
    const dk = b.km - a.km; if (a.km && b.km && Math.abs(dk) >= 0.3) out.push(`${Math.abs(dk).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km de ${dk > 0 ? 'plus' : 'moins'} à pied`);
    if (b.sr || a.sr) out.push(`${b.sr} min gagnées en Single Rider (contre ${a.sr})`);
    const q = new Date(c.avant + 'T12:00:00Z').toLocaleDateString('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'long' });
    return `Par rapport au ${q} : ${out.join(' · ')}`;
  }
  window.journal = { KEY, today, has, add, addJour, heure, retirerEtape, remove, toggle, tours, button, days: read, compare, compareTexte, bilan: () => { const d = read(), h = horsBilan(); for (const j of h) delete d[j]; return d; }, horsBilan: j => horsBilan().includes(j), onChange(fn) { listeners.add(fn); } };
})();
