/*
 * « Près de moi » : avec l'accord du visiteur, le navigateur donne sa position
 * GPS ; les boutiques et restaurants sont alors triés du plus proche au plus
 * éloigné, avec la distance et le temps de marche sur chaque fiche.
 *
 * Rien ne quitte le téléphone : la position sert au calcul dans la page et
 * n'est envoyée nulle part. La géolocalisation ne démarre que sur un appui
 * sur le bouton, à chaque visite : jamais d'elle-même.
 *
 * Les pages appellent nearby.compare(kind) pour trier, et posent
 * data-near-kind / data-near-name sur l'emplacement du badge de distance.
 */
(() => {
  const SITE = { lat: 48.8705, lng: 2.7795 };   // centre du domaine
  const ESPLANADE = { lat: 48.8700, lng: 2.7808 };
  const GARE = { lat: 48.8698, lng: 2.7829 };      // gare de Marne-la-Vallée–Chessy (RER A, TGV) // Fantasia Gardens, contrôle de sécurité, entrée des Parcs
  const FAR = 4000;                               // au-delà : « loin du site »
  const WALK = 75;                                // mètres par minute
  const DETOUR = 1.3;                             // les allées ne vont pas tout droit

  let active = false, position = null, watchId = null, error = '';
  const listeners = new Set();

  const style = document.createElement('style');
  style.textContent = `
  .nearBar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:14px 0 0}
  .nearToggle{display:inline-flex;align-items:center;gap:7px;border:1px solid var(--line);background:transparent;color:var(--ink);padding:8px 14px;border-radius:999px;font:600 12px var(--body);cursor:pointer;transition:background .18s,border-color .18s,color .18s}
  .nearToggle:hover,.nearToggle:focus-visible{border-color:var(--accent);outline:none}
  .nearToggle[aria-pressed="true"]{background:var(--accent);border-color:var(--accent);color:#120e14}
  .nearToggle[aria-pressed="true"] .nearDot{background:#120e14;box-shadow:0 0 0 3px #120e1433}
  .nearDot{width:8px;height:8px;border-radius:50%;background:var(--accent)}
  .nearToggle.searching .nearDot{animation:nearBlink 1s ease-in-out infinite}
  @keyframes nearBlink{50%{opacity:.25}}
  .nearInfo{color:var(--muted);font-size:12px}
  .nearInfo.warn{color:#f2c96b}
  .nearDistance{display:inline-flex;align-items:center;gap:5px;font:600 11px var(--body);color:var(--accent-strong);white-space:nowrap}
  .nearDistance:empty{display:none}
  .nearDistance::before{content:'📍';font-size:10px}
  @media (prefers-reduced-motion:reduce){.nearToggle.searching .nearDot{animation:none}}
  `;
  document.head.append(style);

  function metres(a, b) {
    const R = 6371000, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function distanceTo(kind, name) {
    if (!position) return null;
    const point = window.parkPlacePoint?.(kind, name);
    return point ? metres(position, { lat: point[0], lng: point[1] }) : null;
  }

  function describe(m) {
    if (m == null) return '';
    const minutes = Math.max(1, Math.round(m * DETOUR / WALK));
    const dist = m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`;
    return m > FAR ? dist : `${dist} · ${minutes} min à pied`;
  }

  // Comparateur pour Array.sort : les lieux sans coordonnées passent à la fin.
  function compare(kind, fallback) {
    if (!active || !position) return fallback;
    return (a, b) => {
      const da = distanceTo(kind, a.name), db = distanceTo(kind, b.name);
      if (da == null && db == null) return fallback(a, b);
      if (da == null) return 1;
      if (db == null) return -1;
      return da - db;
    };
  }

  function paint(root = document) {
    for (const el of root.querySelectorAll('[data-near-name]')) {
      el.className = 'nearDistance';
      el.textContent = active ? describe(distanceTo(el.dataset.nearKind, el.dataset.nearName)) : '';
    }
  }

  function notify() { for (const fn of listeners) fn(); paint(); updateBar(); suivreLand(); }

  /* ---------- Le land où je suis (jour de visite) ----------
     Le plus proche des centres de lands (moyenne de leurs attractions), dans
     son rayon. Gardé dans carnet-land-v1 : l'en-tête du site prend
     l'illustration du land (theme.js), et une carte « Bienvenue » s'affiche
     la première fois de la journée, avec les détails à repérer. */
  const LANDS = [['main-street', 'Main Street, U.S.A.', 48.87107, 2.77902, 170], ['frontierland', 'Frontierland', 48.871, 2.7756, 230], ['adventureland', 'Adventureland', 48.87273, 2.77359, 230],
    ['fantasyland', 'Fantasyland', 48.87423, 2.77492, 240], ['discoveryland', 'Discoveryland', 48.8739, 2.77888, 200], ['world-premiere-plaza', 'World Premiere Plaza', 48.86724, 2.77889, 210],
    ['worlds-of-pixar', 'Worlds of Pixar', 48.8673, 2.77687, 250], ['avengers-campus', 'Avengers Campus', 48.86566, 2.77929, 160], ['adventure-way', 'Adventure Way', 48.86615, 2.77663, 150],
    ['world-of-frozen', 'World of Frozen', 48.86411, 2.77351, 180], ['disney-village', 'Disney Village', 48.86985, 2.78520, 260]];
  function estJourVisite() { try { const st = JSON.parse(localStorage.getItem('carnet-de-parc-v1')) || {}, j = jourParis(); return (st.chosen || []).includes(j) || (!!((st.data || {})[j] & 8) && !(st.dismissed || []).includes(j)); } catch { return false; } }
  // Tout le monde (invité compris), jour de visite ou non : être dans les Parcs suffit.
  // La position est rafraîchie toutes les 5 min même sans changer de land, sinon
  // l'en-tête (valable 25 min) reviendrait au ciel en restant au même endroit.
  let landActuel, landNote = 0;
  function noterLand(id, nom) {
    landNote = Date.now();
    try { localStorage.setItem('carnet-land-v1', JSON.stringify({ id, nom, t: landNote, jour: jourParis() })); } catch {}
    window.dispatchEvent(new CustomEvent('carnet-land', { detail: { id, nom } }));
  }
  function suivreLand() {
    if (!active || !position || position.accuracy > 70) return;
    const l = LANDS.map(x => [x, metres(position, { lat: x[2], lng: x[3] })]).filter(([x, m]) => m <= x[4]).sort((a, b) => a[1] - b[1])[0]?.[0] || null;
    const id = l ? l[0] : null;
    if (id === landActuel && Date.now() - landNote < 5 * 60000) return;
    const change = id !== landActuel;
    landActuel = id;
    noterLand(id, l?.[1] || null);
    if (l && change) bienvenue(l);
  }
  async function bienvenue([id, nom]) {
    const cle = 'carnet-bienvenue-v1', j = jourParis();
    let vus = {}; try { vus = JSON.parse(localStorage.getItem(cle)) || {}; } catch {}
    if (vus.jour !== j) vus = { jour: j, lands: [] };
    if (vus.lands.includes(id)) return;
    vus.lands.push(id); try { localStorage.setItem(cle, JSON.stringify(vus)); } catch {}
    if (!window.encyclopedie) await new Promise(ok => { const e = document.createElement('script'); e.src = '/encyclopedie-data.js'; e.onload = e.onerror = ok; document.head.append(e); });
    const E = window.encyclopedie, land = E?.lands.find(x => x.id === id);
    const det = land?.details || [], v = E?.detailsVus?.() || {};
    const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const carte = document.createElement('aside');
    carte.className = 'bienvenue'; carte.dataset.land = land?.nom || nom; carte.setAttribute('role', 'status');
    carte.innerHTML = `<button type="button" class="bvX" aria-label="Fermer">✕</button><small>Bienvenue à</small><b>${esc(nom)}</b><i class="bvFrise"></i>${land?.accroche ? `<p class="bvAcc">${esc(land.accroche)}</p>` : ''}${det.length ? `<p class="bvT">🔎 À repérer autour de toi · ${det.filter(d => v[E.detailId(id, d)]).length} / ${det.length} trouvés</p><ul>${det.filter(d => !v[E.detailId(id, d)]).slice(0, 3).map(d => `<li class="${v[E.detailId(id, d)] ? 'vu' : ''}">${esc(d)}</li>`).join('')}</ul>` : ''}<a href="/encyclopedie#${esc(id)}">Tout sur ce land ›</a>`;
    document.body.append(carte);
    window.uaDing?.();
    const fermer = () => { carte.classList.add('bvSort'); setTimeout(() => carte.remove(), 400); };
    carte.querySelector('.bvX').addEventListener('click', fermer);
    setTimeout(fermer, 30000);
  }
  const st2 = document.createElement('style');
  st2.textContent = `.bienvenue{position:fixed;z-index:9991;left:50%;top:calc(12px + env(safe-area-inset-top));transform:translateX(-50%);width:min(440px,calc(100% - 20px));box-sizing:border-box;padding:16px 18px 12px;border-radius:6px;color:#3b2414;background:linear-gradient(#f6ead0,#ecdab4);box-shadow:0 12px 30px #000a,inset 0 0 0 1px #c9a86a,inset 0 0 0 5px #f1e3c2,inset 0 0 0 6.5px var(--land,#9b6a22);font:14px/1.5 'Jost',Arial,sans-serif;animation:bvEntre .45s ease-out}
  .bienvenue small{display:block;text-align:center;font:600 10.5px 'Cinzel',serif;letter-spacing:.3em;text-transform:uppercase;color:#7a5a3a}
  .bienvenue b{display:block;text-align:center;font:700 24px/1.15 'Cinzel',serif;font-family:var(--enseigne,'Cinzel'),'Cinzel',serif;font-synthesis:none;color:#4a1e18;margin:3px 0 8px}
  .bienvenue .bvFrise{display:block;height:9px;background:var(--motif,none) left top/auto 9px repeat-x;margin:0 -4px 8px}
  .bienvenue .bvAcc{margin:0 0 8px;text-align:center;font:italic 14px 'Lora',serif;color:#6b4a33}
  .bienvenue .bvT{margin:6px 0 4px;font-weight:600;color:#7a5a3a;font-size:12.5px}
  .bienvenue ul{margin:0 0 6px;padding-left:18px}.bienvenue li{margin:0 0 4px}.bienvenue li.vu{color:#8a7a62;text-decoration:line-through}
  .bienvenue a{display:block;text-align:right;color:#7a1f24;font-weight:600;text-decoration:none}
  .bienvenue .bvX{position:absolute;top:6px;right:8px;border:0;background:none;color:#7a5a3a;font-size:16px;cursor:pointer}
  .bienvenue.bvSort{opacity:0;transform:translate(-50%,-20px);transition:.35s}
  @keyframes bvEntre{from{opacity:0;transform:translate(-50%,-24px)}}`;
  document.head.append(st2);

  /* Tracé de ma journée (Journal) : un jour de visite, dans les Parcs, un
     point au plus toutes les 20 s et seulement après 12 m parcourus, si la
     position est précise (±40 m). Gardé sur ce téléphone seulement, jamais
     envoyé : carnet-trace-v1 = { jour: [[lat, lng, minute de la journée]] },
     les 20 derniers jours. Enregistré tant qu'une page du plan, des
     restaurants ou des boutiques est ouverte. */
  // Arrivé dans les Parcs : le serveur peut commencer les alertes d'attente (une fois par jour).
  function signalerPresent() {
    const j = jourParis();
    try { if (localStorage.getItem('carnet-present-v1') === j) return; localStorage.setItem('carnet-present-v1', j); } catch { return; }
    fetch('/api/push/present', { method: 'POST' }).catch(() => { try { localStorage.removeItem('carnet-present-v1'); } catch {} });
  }
  const heureParis = () => { const [h, m] = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()).split(':').map(Number); return h * 60 + m; };
  function signalerGare() {
    const j = jourParis();
    try { if (localStorage.getItem('carnet-gare-v1') === j) return; localStorage.setItem('carnet-gare-v1', j); } catch { return; }
    fetch('/api/push/present?gare=1', { method: 'POST' }).catch(() => { try { localStorage.removeItem('carnet-gare-v1'); } catch {} });
  }
  const TRACE = 'carnet-trace-v1';
  let traceDernier = null;
  function enregistrer(p) {
    if (p.accuracy > 200 || metres(p, SITE) > 1500 || !estJourVisite()) return;
    // Arrivé : à l'esplanade (Fantasia Gardens, contrôle de sécurité) ou déjà dans les Parcs.
    if (metres(p, ESPLANADE) <= 350 || metres(p, SITE) <= 900) signalerPresent();
    // À la gare de Chessy l'après-midi : le retour commence, fin des alertes d'attente.
    if (metres(p, GARE) <= 120 && heureParis() >= 14 * 60) signalerGare();
    if (p.accuracy > 40) return;
    const now = Date.now();
    if (traceDernier && (now - traceDernier.t < 20000 || metres(p, traceDernier) < 12)) return;
    traceDernier = { lat: p.lat, lng: p.lng, t: now };
    try {
      const tout = JSON.parse(localStorage.getItem(TRACE)) || {}, j = jourParis();
      const l = tout[j] ||= [];
      if (l.length >= 3000) return;
      const [hh, mm] = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()).split(':').map(Number);
      l.push([+p.lat.toFixed(5), +p.lng.toFixed(5), hh * 60 + mm]);
      const jours = Object.keys(tout).sort();
      while (jours.length > 20) delete tout[jours.shift()];
      localStorage.setItem(TRACE, JSON.stringify(tout));
    } catch {}
  }

  function start() {
    if (watchId != null) return; // déjà en route (bouton 📍 de l'en-tête et démarrage automatique)
    if (!('geolocation' in navigator)) { error = 'Ton navigateur ne donne pas accès à la position.'; active = false; return notify(); }
    active = true; error = '';
    watchId = navigator.geolocation.watchPosition(
      p => { position = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }; error = ''; enregistrer(position); notify(); },
      e => {
        error = e.code === e.PERMISSION_DENIED
          ? 'Position refusée : autorise-la pour ce site dans les réglages du navigateur.'
          : 'Position introuvable pour le moment.';
        if (e.code === e.PERMISSION_DENIED) stop(true);
        notify();
      },
      { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 }
    );
    notify();
  }

  function stop(keepError) {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null; active = false; position = null;
    if (!keepError) error = '';
    // Arrêté : l'en-tête reprend son ciel.
    if (landActuel !== undefined) { landActuel = undefined; noterLand(null, null); }
    notify();
  }

  /* ---------- Bouton ---------- */
  let bar = null;
  function updateBar() {
    if (!bar) return;
    const button = bar.querySelector('.nearToggle'), info = bar.querySelector('.nearInfo');
    button.setAttribute('aria-pressed', String(active));
    button.classList.toggle('searching', active && !position);
    info.classList.remove('warn');
    if (error) { info.textContent = error; info.classList.add('warn'); return; }
    if (!active) { info.textContent = 'Active-le dans les Parcs pour voir ce qui est autour de toi.'; return; }
    if (!position) { info.textContent = 'Recherche de ta position…'; return; }
    const far = metres(position, SITE) > FAR;
    if (far) { info.textContent = 'Tu sembles loin des Parcs : les distances partent de ta position actuelle.'; info.classList.add('warn'); return; }
    info.textContent = position.accuracy > 80
      ? `Triés du plus proche au plus loin · position à ±${Math.round(position.accuracy)} m`
      : 'Triés du plus proche au plus loin';
  }

  function mount() {
    const chips = document.querySelector('#parkChips');
    if (!chips) return;
    bar = document.createElement('div');
    bar.className = 'nearBar';
    bar.innerHTML = '<button type="button" class="nearToggle" aria-pressed="false"><span class="nearDot" aria-hidden="true"></span>Près de moi</button><span class="nearInfo" aria-live="polite"></span>';
    chips.before(bar);
    bar.querySelector('.nearToggle').addEventListener('click', () => { if (active) { stop(); retenirArret(); } else start(); });
    updateBar();
    const results = document.querySelector('#results');
    if (results) new MutationObserver(() => paint(results)).observe(results, { childList: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();

  window.nearby = {
    compare, describe, distanceTo, paint, start, stop: () => stop(),
    get active() { return active; },
    get position() { return position; },
    get error() { return error; },
    get far() { return !!position && metres(position, SITE) > FAR; },
    onChange(fn) { listeners.add(fn); },
    retenirArret
  };

  /* ---------- Démarrage automatique ----------
     1. ?moi=1 dans l'adresse (raccourci iPhone « En arrivant à Disneyland Paris ») : tout de suite.
     2. Un jour de visite retenu, entre 7 h et 19 h : une position approximative, et si
        tu es à moins de 1,5 km de l'entrée, « Près de moi » s'active tout seul.
     Arrêté à la main : plus de relance automatique ce jour-là. */
  function jourParis() { return new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(new Date()); }
  function retenirArret() { try { localStorage.setItem('carnet-pres-arret-v1', jourParis()); } catch {} }
  function auto() {
    if (active || !('geolocation' in navigator)) return;
    let q; try { q = new URLSearchParams(location.search); } catch { q = new URLSearchParams(); }
    if (q.get('moi') === '1' || q.get('autour') === '1') return start();
    const jour = jourParis(), h = +new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: 'numeric', hour12: false }).format(new Date());
    let visite = false;
    try { const st = JSON.parse(localStorage.getItem('carnet-de-parc-v1')) || {}; visite = (st.chosen || []).includes(jour) || (!!((st.data || {})[jour] & 8) && !(st.dismissed || []).includes(jour)); if (localStorage.getItem('carnet-pres-arret-v1') === jour) return; } catch {}
    if (!visite || h < 7 || h >= 19) return;
    navigator.geolocation.getCurrentPosition(p => {
      if (!active && metres({ lat: p.coords.latitude, lng: p.coords.longitude }, SITE) < 1500) start();
    }, () => {}, { enableHighAccuracy: false, maximumAge: 300000, timeout: 15000 });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(auto, 600)); else setTimeout(auto, 600);
  // L'appli rouverte depuis l'arrière-plan en approchant du parc : on revérifie.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') auto(); });
})();
