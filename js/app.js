'use strict';
// Suwar – Oberfläche. Galerie, Großansicht, Aufräumen, Teilen, Hochladen, Einstellungen.
/* global NC, Medien, SuwarStandort, SuwarLogo, SuwarSymbole, PhotoSwipe, UseGesture, Motion, Fuse */
(() => {
  const VERSION = '0.1.18';
  const app = document.getElementById('app');
  const pad = (n) => String(n).padStart(2, '0');
  const istAndroid = /Android/i.test(navigator.userAgent);
  const GAST_BASIS = new URL('gast.html', location.href).href.split('#')[0];

  /* ---------- Bausteine ---------- */
  // Inhalt ersetzen; leere Einträge (null, false) werden übersprungen, verschachtelte Listen geglättet.
  const fuelle = (el, ...kinder) => el.replaceChildren(...kinder.flat(Infinity).filter((k) => k != null && k !== false && k !== ''));
  function h(tag, attrs, ...kinder) {
    const el = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'class') el.className = v;
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kind of kinder.flat(Infinity)) if (kind != null && kind !== false) el.append(kind.nodeType ? kind : document.createTextNode(String(kind)));
    return el;
  }
  // Symbole: ein Satz aus Lucide (js/symbole.js), gleiche Strichstärke
  function ic(name, groesse = 22) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [k, v] of Object.entries({ width: groesse, height: groesse, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' })) s.setAttribute(k, v);
    s.innerHTML = SuwarSymbole[name] || '';
    return s;
  }
  // Ausblenden mit der Animation aus stil.css, entfernen erst, wenn sie wirklich fertig ist (DESIGN.md 7 – kein fester Zeitgeber)
  function wegAnimieren(el) {
    el.classList.add('zu');
    const laufend = el.getAnimations ? el.getAnimations({ subtree: true }) : [];
    if (!laufend.length) { el.remove(); return; }
    let fertig = false;
    const weg = () => { if (!fertig) { fertig = true; el.remove(); } };
    Promise.all(laufend.map((a) => a.finished)).then(weg, weg);
    setTimeout(weg, 1000); // Rückfall, falls eine Animation hängen bleibt
  }
  let toastTimer = 0;
  function toast(text, aktion) {
    document.querySelectorAll('.toast').forEach((t) => t.remove());
    const el = h('div', { class: 'toast', role: 'status' }, h('span', null, text), aktion && h('button', { onclick: () => { el.remove(); aktion.fn(); } }, aktion.text));
    // Meldungen verdecken nie Bedienelemente: Markiert eine Seite einen Platz (data-meldung, z. B. über dem Foto
    // im Aufräumen, wo unten Knöpfe liegen), erscheint die Meldung dort statt über der unteren Leiste
    const platz = [...document.querySelectorAll('[data-meldung]')].filter((x) => x.getClientRects().length).pop();
    if (platz && !document.documentElement.classList.contains('ansicht-offen')) { el.style.top = `${Math.max(8, platz.getBoundingClientRect().top + 8)}px`; el.style.bottom = 'auto'; }
    document.body.append(el);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => wegAnimieren(el), aktion ? 7000 : 3500);
  }
  const fehler = (e) => { console.error(e); toast(e && e.message ? e.message : 'Unbekannter Fehler'); };
  const datumLang = (t) => new Date(t).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
  const datumKurz = (t) => new Date(t).toLocaleString('de-DE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const groesseText = (b) => (b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB');
  const dauerText = (s) => `${Math.floor(s / 60)}:${pad(Math.floor(s % 60))}`;

  // Dauern und Kurven kommen aus stil.css (DESIGN.md 7), nicht aus dem Code
  const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const dauer = (name) => parseFloat(token(name)) || 0;
  const uebergang = (eig, d = '--dauer-mittel', k = '--kurve-standard') => eig.split(',').map((e) => `${e.trim()} var(${d}) var(${k})`).join(', ');

  // Kachel eines Fotos in der Galerie finden – wenn nötig weiter rendern – und so scrollen, dass sie zu sehen ist
  function kachelZeigen(m) {
    if (!m || !rasterEl || !rasterEl.isConnected) return null;
    const idx = aktuelleListe.indexOf(m);
    if (idx >= S.sichtbar) { S.sichtbar = idx + 120; rasterNeu(); }
    const k = rasterEl.querySelector(`.kachel[data-id="${CSS.escape(m.id)}"]`);
    if (!k) return null;
    const r = k.getBoundingClientRect();
    const oben = document.querySelector('.kopf') ? document.querySelector('.kopf').getBoundingClientRect().bottom : 0;
    const unten = innerHeight - 80;
    if (r.top < oben || r.bottom > unten) window.scrollTo({ top: window.scrollY + r.top - (oben + unten - r.height) / 2, behavior: 'instant' });
    return k;
  }

  /* ---------- Ebenen (Blätter, Großansicht) mit Zurück-Taste ---------- */
  const ebenen = [];
  function ebeneOeffnen(el, beimSchliessen) {
    document.body.append(el);
    ebenen.push({ el, beimSchliessen });
    history.pushState({ ebene: ebenen.length }, '');
    return () => { if (ebenen.some((e) => e.el === el)) history.back(); };
  }
  const wenigBewegung = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function obersteSchliessen() {
    const e = ebenen.pop();
    if (!e) return false;
    // erst ausblenden, dann entfernen – nichts verschwindet schlagartig
    wegAnimieren(e.el);
    if (e.beimSchliessen) e.beimSchliessen();
    return true;
  }
  // Der Browser soll beim Zurück-Schritt keine alte Scrollposition wiederherstellen – das macht Suwar selbst (Foto bleibt im Blick)
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  window.addEventListener('popstate', () => { if (!obersteSchliessen()) zeichne(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ebenen.length && !ebenen[ebenen.length - 1].el.hasAttribute('data-ansicht')) history.back(); });
  /* Blätter von unten: Schließen-Knopf, Tipp auf den Hintergrund, Runterziehen am Kopf (oder im Inhalt, wenn ganz oben)
     schließen; kurzes Ziehen federt zurück. Ziehen erkennt @use-gesture (lib/use-gesture.min.js), die Bewegung macht
     Motion (lib/motion.min.js) mit Dauer und Kurve aus den Tokens. */
  const kurve = (name) => (token(name).match(/[-\d.]+/g) || [0.23, 1, 0.32, 1]).map(Number);
  function blatt(titel, inhalt, beimSchliessen, info) {
    let zu;
    const koerper = h('div', { class: 'blatt-inhalt' }, inhalt);
    const kopf = h('div', { class: 'blatt-kopf' }, h('div', { class: 'griff' }), h('h2', null, titel),
      info ? h('button', { class: 'rund klein info-knopf', 'aria-label': `Was ist „${titel}“?`, onclick: () => infoFenster(titel, info) }, ic('info', 20)) : null,
      h('button', { class: 'rund klein', 'aria-label': 'Schließen', onclick: () => zu() }, ic('x', 20)));
    const b = h('div', { class: 'blatt', role: 'dialog', 'aria-label': titel }, kopf, koerper);
    const el = h('div', { class: 'schleier', onclick: (e) => { if (e.target === el) zu(); } }, b);
    zu = ebeneOeffnen(el, beimSchliessen);
    const y = (wert, d = 0, k = '--kurve-blatt') => Motion.animate(b, { y: wert }, { duration: d / 1000, ease: kurve(k) });
    new UseGesture.DragGesture(b, ({ first, last, memo, movement: [, my], velocity: [, vy], direction: [, dy], event, cancel }) => {
      if (first) {
        // nur am Kopf oder im ganz nach oben gescrollten Inhalt; Knöpfe und Felder bleiben bedienbar
        const t = event.target;
        if (t.closest('button, input, select, textarea, a') || (koerper.contains(t) && koerper.scrollTop > 0)) { cancel(); return false; }
        return true;
      }
      if (!memo) return memo;
      const weg = Math.max(0, my);
      if (!last) { y(weg); el.style.setProperty('--deckung', String(1 - Math.min(1, weg / b.offsetHeight))); return memo; }
      if (weg > b.offsetHeight * 0.3 || (vy > 0.5 && dy > 0 && weg > 24)) {
        el.classList.add('gezogen');
        y(b.offsetHeight, dauer('--dauer-mittel')).finished.then(() => zu());
      } else {
        el.style.setProperty('--deckung', '1');
        y(0, dauer('--dauer-mittel'));
      }
      return memo;
    }, { axis: 'y', filterTaps: true, pointer: { capture: false } });
    return zu;
  }

  // Eingabe und Rückfrage im App-Stil statt der Systemfenster prompt()/confirm()
  // Erklärungen stehen nicht dauerhaft auf dem Bildschirm, sondern in einem kleinen Infofenster
  // (Info-Knopf oder langes Drücken) – Regel aus DESIGN.md „Keine Erklärtexte“
  function infoFenster(titel, text) {
    return blatt(titel, [h('p', { class: 'info-text' }, text)]);
  }
  function langDruck(el, fn) {
    let uhr = 0, lang = false;
    el.addEventListener('pointerdown', () => { lang = false; uhr = setTimeout(() => { lang = true; fn(); }, 520); });
    for (const t of ['pointerup', 'pointerleave', 'pointercancel']) el.addEventListener(t, () => clearTimeout(uhr));
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('click', (e) => { if (lang) { e.stopImmediatePropagation(); e.preventDefault(); lang = false; } }, true);
  }
  // Blatt, dessen Inhalt sich nach Änderungen neu aufbaut (bauen(neu) liefert die Teile)
  function blattLebend(titel, bauen, info) {
    const inhalt = h('div', { class: 'blatt-teile' });
    const neu = () => fuelle(inhalt, ...[bauen(neu)].flat(Infinity).filter(Boolean));
    neu();
    return blatt(titel, [inhalt], null, info);
  }
  function eingabe(titel, { wert = '', beschriftung = 'Name', knopf = 'Speichern', leerErlaubt = false } = {}) {
    return new Promise((fertig) => {
      let ergebnis = null;
      const feld = h('input', { type: 'text', value: wert, enterkeyhint: 'done', autocomplete: 'off' });
      const speichern = () => { const v = feld.value.trim(); if (!v && !leerErlaubt) { feld.focus(); return; } ergebnis = v; zu(); };
      feld.addEventListener('keydown', (e) => { if (e.key === 'Enter') speichern(); });
      const zu = blatt(titel, [h('label', { class: 'feld' }, beschriftung, feld),
        h('div', { class: 'zeile' }, h('button', { class: 'knopf', onclick: () => zu() }, 'Abbrechen'), h('button', { class: 'knopf haupt', onclick: speichern }, knopf))], () => fertig(ergebnis));
      setTimeout(() => feld.focus(), 50);
    });
  }
  function rueckfrage(titel, text, knopf = 'OK') {
    return new Promise((fertig) => {
      let ja = false;
      const zu = blatt(titel, [h('p', { class: 'hinweis' }, ic('info', 16), h('span', null, text)),
        h('div', { class: 'zeile' }, h('button', { class: 'knopf', onclick: () => zu() }, 'Abbrechen'), h('button', { class: 'knopf haupt', onclick: () => { ja = true; zu(); } }, knopf))], () => fertig(ja));
    });
  }

  /* ---------- Konto ---------- */
  const kontoLesen = () => { try { return JSON.parse(localStorage.getItem('suwar-konto') || 'null'); } catch { return null; } };
  const kontoSpeichern = (k) => (k ? localStorage.setItem('suwar-konto', JSON.stringify(k)) : localStorage.removeItem('suwar-konto'));

  /* ---------- Zustand ---------- */
  const S = {
    sicht: (location.hash || '#galerie').slice(1),
    filter: Medien.filterLeer(),
    auswahl: null, // Set von IDs im Auswahlmodus
    sichtbar: 240,
    aufr: { menge: 'screenshots', warte: [], index: 0, verlauf: [] },
  };
  const loeschWarte = new Map(); // Datei-ID → Timer (Löschen wird kurz verzögert, damit „Rückgängig“ greift)

  /* ---------- Vorschaubilder ---------- */
  let vorschauGeht = null; // null = noch unbekannt, false = Vorschau-Schnittstelle nicht erreichbar → selbst verkleinern
  const urlCache = new Map();
  let laufend = 0;
  const schlange = [];
  function begrenzt(fn) {
    return new Promise((ok, nein) => {
      schlange.push(async () => { try { ok(await fn()); } catch (e) { nein(e); } finally { laufend--; weiter(); } });
      weiter();
    });
  }
  function weiter() { while (laufend < 6 && schlange.length) { laufend++; schlange.shift()(); } }
  async function verkleinern(blob, px, quadrat) {
    const bmp = await createImageBitmap(blob);
    const s = quadrat ? px / Math.min(bmp.width, bmp.height) : Math.min(1, px / Math.max(bmp.width, bmp.height));
    const w = quadrat ? px : Math.round(bmp.width * s);
    const hh = quadrat ? px : Math.round(bmp.height * s);
    const c = document.createElement('canvas');
    c.width = w; c.height = hh;
    const g = c.getContext('2d');
    g.drawImage(bmp, (w - bmp.width * s) / 2, (hh - bmp.height * s) / 2, bmp.width * s, bmp.height * s);
    bmp.close && bmp.close();
    return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.84));
  }
  async function vorschauErzeugen(m, px) {
    if (vorschauGeht !== false && m.vorschau !== false) {
      try { const b = await NC.vorschau(m.id, px); vorschauGeht = true; return b; }
      catch (e) { if (vorschauGeht === null && !e.status) vorschauGeht = false; }
    }
    if (m.video || m.groesse > 30e6) return null;
    try { return await verkleinern(await NC.holen(m.pfad), px, px <= 400); } catch { return null; }
  }
  async function vorschauUrl(m, px) {
    const key = `${m.id}-${m.etag}-${px}`;
    if (urlCache.has(key)) return urlCache.get(key);
    let blob = null;
    let c = null;
    try { c = await caches.open('suwar-vorschau'); const r = await c.match(`./v/${key}`); if (r) blob = await r.blob(); } catch { /* ohne Zwischenspeicher */ }
    if (!blob) {
      blob = await begrenzt(() => vorschauErzeugen(m, px));
      if (blob && c) c.put(`./v/${key}`, new Response(blob, { headers: { 'Content-Type': blob.type || 'image/jpeg' } })).catch(() => {});
    }
    const u = blob ? URL.createObjectURL(blob) : null;
    urlCache.set(key, u);
    return u;
  }
  const sichtbarBeobachter = new IntersectionObserver((eintraege) => {
    for (const e of eintraege) {
      if (!e.isIntersecting) continue;
      sichtbarBeobachter.unobserve(e.target);
      const m = Medien.zustand.nachId.get(e.target.dataset.id);
      if (!m) continue;
      vorschauUrl(m, 256).then((u) => { const img = e.target.querySelector('img'); if (u && img) { img.onload = () => img.classList.add('da'); img.src = u; } }).catch(() => {});
    }
  }, { rootMargin: '600px 0px' });

  /* ---------- Hilfen für Dateien ---------- */
  async function dateiAlsMedium(pfad) {
    const r = await NC.propfind(pfad, 0);
    if (!r || !r[0]) return null;
    const d = r[0];
    return { id: d.id, pfad, mime: d.typ, groesse: d.groesse, geaendert: d.geaendert, aufnahme: 0, etag: d.etag, favorit: false, vorschau: true, gps: null };
  }
  // PC: Fotos und Videos aus dem Explorer in die Galerie ziehen lädt sie hoch (wie „+“)
  let ablageTiefe = 0, ablage = null;
  const ziehtDateien = (e) => S.sicht === 'galerie' && NC.konto && [...(e.dataTransfer?.types || [])].includes('Files');
  document.addEventListener('dragenter', (e) => {
    if (!ziehtDateien(e)) return;
    e.preventDefault();
    if (ablageTiefe++ === 0) { ablage = h('div', { class: 'ablage', 'aria-hidden': 'true' }, h('div', null, ic('hoch', 32), h('span', null, 'Zum Hochladen loslassen'))); document.body.append(ablage); }
  });
  document.addEventListener('dragover', (e) => { if (ziehtDateien(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  const ablageWeg = () => { ablageTiefe = 0; if (ablage) { wegAnimieren(ablage); ablage = null; } };
  document.addEventListener('dragleave', (e) => { if (ablage && --ablageTiefe <= 0) ablageWeg(); e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    if (!ziehtDateien(e)) return;
    e.preventDefault(); ablageWeg();
    const dateien = [...e.dataTransfer.files].filter((d) => /^(image|video)\//.test(d.type));
    if (dateien.length) dateienHochladen(dateien); else toast('Nur Fotos und Videos');
  });
  async function dateienHochladen(dateien, zielOrdner) {
    const liste = [...dateien].filter((f) => f && f.size);
    if (!liste.length) return;
    let fertig = 0;
    toast(liste.length === 1 ? 'Wird hochgeladen …' : `${liste.length} Dateien werden hochgeladen …`);
    for (const f of liste) {
      try {
        const d = new Date(f.lastModified || Date.now());
        const ordner = zielOrdner || `/Fotos/Kamera/${d.getFullYear()}/${pad(d.getMonth() + 1)}`;
        await NC.ordnerAnlegen(ordner);
        const name = await NC.freierName(ordner, f.name || `Foto ${Date.now()}.jpg`);
        await NC.hochladen(`${ordner}/${name}`, f, { typ: f.type, mtime: f.lastModified });
        const m = await dateiAlsMedium(`${ordner}/${name}`);
        if (m) Medien.lokalHinzufuegen(m);
        fertig++;
      } catch (e) { fehler(e); }
    }
    toast(fertig === liste.length ? (fertig === 1 ? 'Hochgeladen' : `${fertig} Dateien hochgeladen`) : `${fertig} von ${liste.length} hochgeladen`);
  }
  // Über das Teilen-Menü von Android empfangene Dateien (der Service-Worker hat sie zwischengespeichert)
  async function geteiltAbholen() {
    if (!('caches' in window)) return;
    const c = await caches.open('suwar-geteilt');
    const keys = await c.keys();
    if (!keys.length) return;
    const dateien = [];
    for (const k of keys) {
      const r = await c.match(k);
      const b = await r.blob();
      dateien.push(new File([b], decodeURIComponent(r.headers.get('X-Name') || 'Foto.jpg'), { type: b.type, lastModified: parseInt(r.headers.get('X-Zeit') || '0', 10) || Date.now() }));
      await c.delete(k);
    }
    await dateienHochladen(dateien);
  }

  /* ---------- Ansichten ---------- */
  function wechseln(sicht) {
    if (S.sicht === sicht) return;
    S.sicht = sicht; S.auswahl = null; S.einblenden = true;
    history.replaceState(null, '', '#' + sicht);
    window.scrollTo(0, 0);
    if (sicht === 'aufraeumen') aufrStarten();
    zeichne();
  }
  // Chrome und Edge melden, wenn Suwar installierbar ist – dann zeigt die Seitenleiste „App installieren“
  let installierbar = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installierbar = e; if (NC.konto) zeichne(); });
  window.addEventListener('appinstalled', () => { installierbar = null; if (NC.konto) zeichne(); toast('Suwar ist installiert'); });
  async function installieren() {
    if (!installierbar) return;
    installierbar.prompt();
    await installierbar.userChoice.catch(() => null);
    installierbar = null;
    zeichne();
  }
  function leiste() {
    const punkte = [['galerie', 'Galerie'], ['gemeinsam', 'Gemeinsam'], ['aufraeumen', 'Aufräumen'], ['geteilt', 'Geteilt']];
    // Am Handy unten, am PC (ab 1024 px) als Seitenleiste links – dort zusätzlich Logo und Einstellungen
    return h('nav', { class: 'leiste', 'aria-label': 'Hauptmenü' },
      h('div', { class: 'marke-pc nur-pc', 'aria-hidden': 'true' }, SuwarLogo.erstellen({ groesse: 32, schmuck: true }).el, h('span', null, 'Suwar')),
      punkte.map(([id, text]) =>
        h('button', { class: S.sicht === id ? 'an' : '', 'aria-current': S.sicht === id ? 'page' : null, onclick: () => wechseln(id) }, ic(id), text)),
      installierbar ? h('button', { class: 'nur-pc einst', onclick: installieren }, ic('laden'), 'App installieren') : null,
      h('button', { class: 'nur-pc' + (installierbar ? '' : ' einst') + (S.sicht === 'einstellungen' ? ' an' : ''), 'aria-current': S.sicht === 'einstellungen' ? 'page' : null, onclick: () => wechseln('einstellungen') }, ic('einrichtung'), 'Einstellungen'));
  }
  function zeichne() {
    const k = NC.konto;
    if (!k) return zeigeAnmeldung();
    const ansichten = { galerie: galerieSeite, gemeinsam: gemeinsamSeite, aufraeumen: aufrSeite, geteilt: geteiltSeite, einstellungen: einstellungenSeite, einrichtung: einrichtungSeite };
    const fn = ansichten[S.sicht] || galerieSeite;
    const teile = fn();
    // Nur beim Wechsel der Ansicht sanft einblenden, nicht bei jeder Aktualisierung
    if (S.einblenden) { S.einblenden = false; for (const t of teile) if (t && t.tagName === 'MAIN') t.classList.add('einblenden'); }
    fuelle(app, ...teile);
  }

  /* ----- Galerie ----- */
  let rasterEl = null;
  let chipsEl = null;
  let filterKnopf = null;
  function galerieSeite() {
    const suche = h('input', { type: 'search', placeholder: 'Suchen', 'aria-label': 'Fotos durchsuchen', value: S.filter.text, oninput: (e) => { S.filter.text = e.target.value; clearTimeout(suche._t); suche._t = setTimeout(rasterNeu, 180); } });
    filterKnopf = h('button', { class: 'rund', 'aria-label': 'Filter', onclick: filterBlatt }, ic('filter', 20));
    const kopf = h('header', { class: 'kopf' },
      h('div', { class: 'kopf-zeile' },
        h('label', { class: 'suche' }, ic('suche', 20), suche, h('button', { class: 'konto-knopf', 'aria-label': 'Einstellungen', title: 'Einstellungen', onclick: () => wechseln('einstellungen') }, SuwarLogo.erstellen({ groesse: 34, schmuck: true }).el)),
        h('button', { class: 'rund', 'aria-label': 'Personen', onclick: personenBlatt }, ic('gesicht', 20)),
        filterKnopf,
        h('button', { class: 'rund dunkel', 'aria-label': 'Fotos hinzufügen', onclick: plusBlatt }, ic('plus', 20))));
    chipsEl = h('div', { class: 'chips' });
    kopf.append(chipsEl);
    rasterEl = h('main', { class: 'inhalt' });
    rasterNeu();
    return [kopf, rasterEl, S.auswahl ? auswahlLeiste() : leiste()];
  }
  function chipsNeu(anzahlTreffer) {
    if (!chipsEl) return;
    const f = S.filter;
    const n = Medien.filterAnzahl(f);
    fuelle(filterKnopf, ic('filter', 20), n ? h('span', { class: 'zaehler' }, n) : null);
    const chips = [];
    if (S.auswahl) chips.push(h('span', { class: 'chip an' }, `${S.auswahl.size} ausgewählt`), h('button', { class: 'chip text', onclick: () => { S.auswahl = new Set(Medien.filtern(S.filter).map((m) => m.id)); zeichne(); } }, 'Alle'), h('button', { class: 'chip text', onclick: () => { S.auswahl = null; zeichne(); } }, 'Fertig'));
    else chips.push(h('button', { class: 'chip text', onclick: () => { S.auswahl = new Set(); zeichne(); } }, 'Auswählen'));
    chips.push(h('button', { class: 'chip' + (f.screenshots ? ' an' : ''), 'aria-pressed': String(f.screenshots), onclick: () => { f.screenshots = !f.screenshots; rasterNeu(); } }, 'Screenshots'));
    const weg = (fn) => () => { fn(); rasterNeu(); };
    for (const a of f.arten) chips.push(h('button', { class: 'chip filter', onclick: weg(() => f.arten.delete(a)) }, a, ' ✕'));
    for (const [kat, werte] of Object.entries(f.werte)) for (const w of werte) chips.push(h('button', { class: 'chip filter', onclick: weg(() => werte.delete(w)) }, w || `ohne ${kat}`, ' ✕'));
    for (const pid of f.personen) { const p = Medien.zustand.personen.personen.find((x) => x.id === pid); chips.push(h('button', { class: 'chip filter', onclick: weg(() => f.personen.delete(pid)) }, p ? p.name : 'Person', ' ✕')); }
    for (const o of f.orte) chips.push(h('button', { class: 'chip filter', onclick: weg(() => f.orte.delete(o)) }, o, ' ✕'));
    if (f.jahr) chips.push(h('button', { class: 'chip filter', onclick: weg(() => { f.jahr = ''; }) }, f.jahr, ' ✕'));
    if (f.monat) chips.push(h('button', { class: 'chip filter', onclick: weg(() => { f.monat = ''; }) }, Medien.MONATE[+f.monat], ' ✕'));
    if (anzahlTreffer != null && (n || f.text)) chips.push(h('span', { class: 'chip text' }, `${anzahlTreffer} Treffer`));
    fuelle(chipsEl, ...chips);
  }
  let aktuelleListe = [];
  // Wie viele Treffer gäbe es mit eingeblendeten Screenshots? (für die Leer-Meldung)
  const ausgeblendeteScreenshots = () => (S.filter.screenshots ? 0 : Medien.filtern({ ...S.filter, screenshots: true }).length);
  function rasterNeu() {
    if (!rasterEl) return;
    const z = Medien.zustand;
    aktuelleListe = Medien.filtern(S.filter);
    chipsNeu(aktuelleListe.length);
    const teile = [];
    if (z.laedt) teile.push(h('div', { class: 'ladestreifen', role: 'progressbar', 'aria-label': 'Wird abgeglichen' }));
    if (!aktuelleListe.length) {
      teile.push(z.laedt && !z.liste.length ? h('div', { class: 'leer' }, 'Fotos werden geladen …')
        : !z.liste.length ? h('div', { class: 'leer' }, h('h2', null, 'Noch keine Fotos'), 'Suwar zeigt Fotos und Videos aus ', h('code', null, z.bauplan.quellen.join(', ')), '. Lade mit ', h('b', null, '+'), ' welche hoch oder aktiviere den automatischen Upload in der Nextcloud-App.')
          : ausgeblendeteScreenshots() ? h('div', { class: 'leer' }, h('h2', null, `${ausgeblendeteScreenshots()} Screenshots ausgeblendet`),
            z.liste.every((m) => m.art === 'Screenshot') ? 'Bisher liegen nur Screenshots in deinen Quellordnern. Kamera-Fotos erscheinen, sobald der automatische Upload der Nextcloud-App läuft (Ziel /Fotos/Kamera).' : 'Zu Suche und Filtern passen nur Screenshots.',
            h('div', { class: 'zeile' }, h('button', { class: 'knopf haupt', onclick: () => { S.filter.screenshots = true; rasterNeu(); } }, 'Screenshots anzeigen')))
            : h('div', { class: 'leer' }, h('h2', null, 'Nichts gefunden'), 'Kein Foto passt zu Suche und Filtern.'));
      fuelle(rasterEl, ...teile);
      return;
    }
    // Ein Abschnitt je Monat (Entwurf A2): Überschrift mit Anzahl, im laufenden Jahr ohne Jahreszahl
    const monatVon = (m) => { const d = new Date(m.datum); return `${d.getFullYear()}-${d.getMonth()}`; };
    const anzahl = new Map();
    for (const m of aktuelleListe) { const k = monatVon(m); anzahl.set(k, (anzahl.get(k) || 0) + 1); }
    const diesesJahr = new Date().getFullYear();
    let monat = '';
    let raster = null;
    const n = Math.min(S.sichtbar, aktuelleListe.length);
    for (let i = 0; i < n; i++) {
      const m = aktuelleListe[i];
      const k = monatVon(m);
      if (k !== monat) {
        monat = k;
        const d = new Date(m.datum);
        teile.push(h('h2', { class: 'tag-kopf' }, h('span', null, Medien.MONATE[d.getMonth()] + (d.getFullYear() === diesesJahr ? '' : ` ${d.getFullYear()}`)), h('span', null, String(anzahl.get(k)))));
        raster = h('div', { class: 'raster' });
        teile.push(raster);
      }
      raster.append(kachel(m, i));
    }
    if (n < aktuelleListe.length) {
      const mehr = h('div', { class: 'leer' }, 'Weitere werden geladen …');
      new IntersectionObserver((e, o) => { if (e[0].isIntersecting) { o.disconnect(); S.sichtbar += 240; rasterNeu(); } }, { rootMargin: '800px' }).observe(mehr);
      teile.push(mehr);
    }
    fuelle(rasterEl, ...teile);
  }
  /* Galerie-Zoom: zwei Finger (Trackpad oder Strg + Mausrad am Laptop) ändern, wie viele Fotos nebeneinander stehen.
     Das Foto unter den Fingern bleibt dabei an seinem Platz. Die Wahl wird auf dem Gerät gemerkt. */
  const spaltenGrenzen = () => [2, Math.max(4, Math.min(12, Math.floor(innerWidth / 48)))];
  const spaltenStandard = () => (innerWidth >= 1100 ? 8 : innerWidth >= 700 ? 6 : 4);
  let spalten = (() => { try { const n = parseInt(localStorage.getItem('suwar-spalten') || '', 10); return Number.isFinite(n) ? n : 0; } catch { return 0; } })();
  function spaltenAnwenden() {
    const [min, max] = spaltenGrenzen();
    document.documentElement.style.setProperty('--spalten', String(Math.min(max, Math.max(min, spalten || spaltenStandard()))));
  }
  spaltenAnwenden();
  window.addEventListener('resize', spaltenAnwenden);
  let letzterPinch = 0;
  function spaltenAendern(richtung, x, y) {
    const [min, max] = spaltenGrenzen();
    const alt = Math.min(max, Math.max(min, spalten || spaltenStandard()));
    const neu = Math.min(max, Math.max(min, alt + richtung));
    letzterPinch = Date.now();
    if (neu === alt) return;
    // Anker: die Kachel unter den Fingern (oder die erste sichtbare) bleibt an derselben Stelle
    const unter = document.elementFromPoint(x, y);
    const anker = (unter && unter.closest('.kachel')) || [...document.querySelectorAll('.kachel')].find((k) => k.getBoundingClientRect().bottom > 0);
    const r1 = anker && anker.getBoundingClientRect();
    const anteil = r1 ? (y - r1.top) / r1.height : 0;
    const umbauen = () => {
      spalten = neu;
      try { localStorage.setItem('suwar-spalten', String(neu)); } catch { /* nur für diese Sitzung */ }
      spaltenAnwenden();
      if (anker && anker.isConnected) { const r2 = anker.getBoundingClientRect(); window.scrollBy(0, r2.top - (y - anteil * r2.height)); }
    };
    if (document.startViewTransition && !wenigBewegung()) document.startViewTransition(umbauen); else umbauen();
  }
  const galerieOffen = () => S.sicht === 'galerie' && !ebenen.length && !!rasterEl && rasterEl.isConnected;
  let pinch = null;
  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 2 || !galerieOffen()) return;
    const [a, b] = e.touches;
    pinch = { d0: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) };
    letzterPinch = Date.now();
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const [a, b] = e.touches;
    const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    const mx = (a.clientX + b.clientX) / 2, my = (a.clientY + b.clientY) / 2;
    // Finger auseinander = größere Fotos (weniger Spalten), zusammen = mehr Fotos
    if (d / pinch.d0 > 1.3) { spaltenAendern(-1, mx, my); pinch.d0 = d; }
    else if (d / pinch.d0 < 0.77) { spaltenAendern(1, mx, my); pinch.d0 = d; }
  }, { passive: false });
  document.addEventListener('touchend', (e) => { if (e.touches.length < 2) pinch = null; });
  document.addEventListener('gesturestart', (e) => { if (galerieOffen()) e.preventDefault(); }); // Safari am iPad
  let radSumme = 0;
  window.addEventListener('wheel', (e) => {
    if (!e.ctrlKey || !galerieOffen()) return;
    e.preventDefault();
    radSumme += e.deltaY;
    if (Math.abs(radSumme) > 60) { spaltenAendern(radSumme > 0 ? 1 : -1, e.clientX, e.clientY); radSumme = 0; }
  }, { passive: false });

  function kachel(m, index) {
    const gewaehlt = S.auswahl && S.auswahl.has(m.id);
    const el = h('button', { class: 'kachel' + (gewaehlt ? ' gewaehlt' : ''), 'data-id': m.id, 'aria-label': `${m.art} vom ${datumKurz(m.datum)}`, 'aria-pressed': S.auswahl ? String(!!gewaehlt) : null },
      h('img', { alt: '', decoding: 'async' }),
      m.video ? h('span', { class: 'marke' }, ic('abspielen', 12), 'Video') : null,
      S.auswahl ? h('span', { class: 'auswahl' }) : null);
    let druck = 0;
    let lang = false;
    el.addEventListener('pointerdown', () => { lang = false; druck = setTimeout(() => { if (pinch) return; lang = true; if (!S.auswahl) S.auswahl = new Set(); S.auswahl.add(m.id); zeichne(); }, 520); });
    for (const t of ['pointerup', 'pointerleave', 'pointercancel']) el.addEventListener(t, () => clearTimeout(druck));
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('click', () => {
      if (lang || pinch || Date.now() - letzterPinch < 400) return;
      if (S.auswahl) { if (S.auswahl.has(m.id)) S.auswahl.delete(m.id); else S.auswahl.add(m.id); el.classList.toggle('gewaehlt'); el.setAttribute('aria-pressed', String(S.auswahl.has(m.id))); chipsNeu(); return; }
      ansichtOeffnen(aktuelleListe, index);
    });
    sichtbarBeobachter.observe(el);
    const k = `${m.id}-${m.etag}-256`;
    if (urlCache.get(k)) { const img = el.querySelector('img'); img.src = urlCache.get(k); img.classList.add('da'); }
    return el;
  }
  function auswahlLeiste() {
    const ids = () => [...S.auswahl];
    const leer = () => { if (!S.auswahl.size) { toast('Erst Fotos antippen'); return true; } return false; };
    return h('nav', { class: 'leiste aktionen', 'aria-label': 'Auswahl' },
      h('button', { onclick: () => { if (!leer()) teilenBlatt(ids()); } }, ic('geteilt'), 'Link'),
      h('button', { onclick: () => { if (!leer()) zuordnenBlatt(ids()); } }, ic('tag'), 'Zuordnen'),
      h('button', { onclick: () => { if (!leer()) herunterladen(ids()); } }, ic('laden'), 'Laden'),
      h('button', { class: 'gefahr', onclick: () => { if (!leer()) loeschenFragen(ids(), () => { S.auswahl = null; zeichne(); }); } }, ic('papierkorb'), 'Löschen'));
  }

  /* ----- Filter ----- */
  function filterBlatt() {
    const f = S.filter;
    const z = Medien.zustand;
    const umschalter = (set, wert, text) => h('button', { class: 'chip' + (set.has(wert) ? ' an' : ''), 'aria-pressed': String(set.has(wert)), onclick: (e) => { if (set.has(wert)) set.delete(wert); else set.add(wert); e.currentTarget.classList.toggle('an'); e.currentTarget.setAttribute('aria-pressed', String(set.has(wert))); rasterNeu(); } }, text);
    const jahre = [...new Set(z.liste.map((m) => String(new Date(m.datum).getFullYear())))].sort().reverse();
    const inhalt = [
      h('h3', null, 'Art'), h('div', { class: 'chips' }, Medien.ARTEN.map((a) => umschalter(f.arten, a, a))),
      z.bauplan.kategorien.map((k) => { f.werte[k.id] = f.werte[k.id] || new Set(); return [h('h3', null, k.name), h('div', { class: 'chips' }, k.werte.map((w) => umschalter(f.werte[k.id], w, w)), umschalter(f.werte[k.id], '', 'Ohne'))]; }),
      z.personen.personen.length ? [h('h3', null, 'Personen'), h('div', { class: 'chips' }, z.personen.personen.map((p) => umschalter(f.personen, p.id, p.name)))] : null,
      z.bauplan.orte.length ? [h('h3', null, 'Orte'), h('div', { class: 'chips' }, z.bauplan.orte.map((o) => umschalter(f.orte, o.name, o.name)))] : null,
      h('h3', null, 'Zeitraum'),
      h('div', { class: 'zeile' },
        h('label', { class: 'feld' }, 'Jahr', h('select', { onchange: (e) => { f.jahr = e.target.value; rasterNeu(); } }, h('option', { value: '' }, 'Alle'), jahre.map((j) => h('option', { value: j, selected: f.jahr === j ? true : null }, j)))),
        h('label', { class: 'feld' }, 'Monat', h('select', { onchange: (e) => { f.monat = e.target.value; rasterNeu(); } }, h('option', { value: '' }, 'Alle'), Medien.MONATE.map((mo, i) => h('option', { value: String(i), selected: f.monat === String(i) ? true : null }, mo))))),
      h('div', { class: 'zeile' },
        h('button', { class: 'knopf', onclick: () => { const t = f.text; S.filter = Medien.filterLeer(); S.filter.text = t; zu(); rasterNeu(); } }, 'Zurücksetzen'),
        h('button', { class: 'knopf haupt', onclick: () => zu() }, 'Anzeigen')),
    ];
    const zu = blatt('Filter', inhalt);
  }

  /* ----- Personen: erst über den Knopf in der Galerie (Entwurf A2) ----- */
  function personenBlatt() {
    const z = Medien.zustand;
    const f = S.filter;
    const personen = z.personen.personen;
    if (!personen.length) {
      const zu = blatt('Personen', [h('p', { class: 'info-text' }, 'Noch keine Personen.'),
        h('button', { class: 'knopf haupt', onclick: () => { zu(); wechseln('einstellungen'); personenVerwalten(); } }, ic('plus', 20), 'Person anlegen')]);
      return;
    }
    // Je Person das neueste Foto als Bild und die Anzahl
    const fotos = new Map(personen.map((p) => [p.id, []]));
    for (const m of z.liste) for (const pid of z.personen.fotos[m.id] || []) if (fotos.has(pid)) fotos.get(pid).push(m);
    const zu = blatt('Personen', [h('div', { class: 'personen-raster' }, personen.map((p) => {
      const liste = fotos.get(p.id);
      const an = f.personen.has(p.id);
      const img = h('img', { alt: '', decoding: 'async' });
      if (liste[0]) vorschauUrl(liste[0], 256).then((u) => { if (u) { img.src = u; img.classList.add('da'); } }).catch(() => {});
      return h('button', { class: 'person' + (an ? ' an' : ''), 'aria-pressed': String(an), onclick: () => {
        if (an) f.personen.delete(p.id); else { f.personen.clear(); f.personen.add(p.id); }
        zu(); rasterNeu();
      } }, h('span', { class: 'gesicht' }, img), h('span', { class: 'name' }, p.name), h('span', { class: 'zahl' }, String(liste.length)));
    }))]);
  }

  /* ----- Plus: Hochladen ----- */
  function plusBlatt() {
    const eingabe = h('input', { type: 'file', multiple: true, accept: 'image/*,video/*', class: 'versteckt', onchange: (e) => { zu(); dateienHochladen(e.target.files); } });
    const zu = blatt('Hinzufügen', [
      eingabe,
      h('button', { class: 'knopf haupt', onclick: () => eingabe.click() }, ic('hoch', 20), 'Fotos und Videos auswählen'),
      h('p', { class: 'hinweis' }, ic('info', 16), h('span', null, istAndroid
        ? 'Am schnellsten: in der Galerie deines Handys Fotos auswählen → Teilen → Suwar. Der automatische Upload der Nextcloud-App läuft etwa alle 15 Minuten; öffnest du die Nextcloud-App kurz, lädt sie sofort hoch. (Direkt aus Suwar starten lässt sie sich nicht – Chrome erlaubt Webseiten das aus Sicherheitsgründen nicht.)'
        : 'Neue Fotos landen in /Fotos/Kamera/Jahr/Monat. Der automatische Upload der Nextcloud-App läuft am zuverlässigsten, wenn die App geöffnet ist.')),
    ]);
  }

  /* ----- Großansicht: PhotoSwipe 5 (lib/photoswipe.umd.min.js, MIT) -----
     Wischen, Zoomen (zwei Finger, Doppeltipp, Mausrad), Runterziehen schließt, Tipp ins Leere schließt, Aufzoomen aus der
     Kachel und zurück, Tastatur – alles aus der Bibliothek. Selbst ergänzt (keine Bibliothek deckt es ab): Kopf- und
     Fußleiste im Suwar-Stil, Info per Knopf/„i“/Hochwischen, Videos aus der Nextcloud, Nachschärfen (512 → 2048 → Original
     bei starkem Zoom), Zurück-Taste des Handys, Galerie steht danach beim Foto. */
  let ansichtOffen = null;
  async function ansichtOeffnen(liste, start) {
    if (ansichtOffen) return;
    ansichtOffen = true;
    await vorschauUrl(liste[start], 512).catch(() => null);
    liste = liste.slice(); // eingefroren: Änderungen während der Ansicht verschieben keine Fotos (Skill: Stolpersteine)
    let geaendert = false;
    const BREIT = 1600, HOCH = 1200; // Platzhaltergröße, bis die echte bekannt ist
    const quellen = new Map(); // id → { mittel, gross, original }
    const daten = liste.map((m) => ({
      m, type: m.video ? 'video' : 'image', thumbCropped: true,
      width: m.breite || BREIT, height: m.hoehe || HOCH, gemessen: !!(m.breite && m.hoehe),
      // 512 hat das echte Seitenverhältnis (256 ist quadratisch beschnitten und taugt nicht als Platzhalter)
      src: urlCache.get(`${m.id}-${m.etag}-512`) || '',
      msrc: urlCache.get(`${m.id}-${m.etag}-512`) || '',
    }));
    const halter = (k) => pswp && pswp.mainScroll.itemHolders.map((h) => h.slide).find((sl) => sl && sl.index === k);
    // Bildquelle tauschen, ohne Zoom und Lage zurückzusetzen (gleiches Seitenverhältnis)
    function quelleSetzen(k, url) {
      daten[k].src = url;
      const sl = halter(k);
      if (sl && sl.content && sl.content.element && sl.content.element.tagName === 'IMG') sl.content.element.src = url;
      else if (sl) pswp.refreshSlideContent(k);
    }
    async function laden(k) {
      const d = daten[k];
      if (!d || d.m.video) { if (d && !d.gemessen) messen(k, await vorschauUrl(d.m, 512).catch(() => null)); return; }
      const m = d.m;
      const q = quellen.get(m.id) || {};
      quellen.set(m.id, q);
      if (!q.mittel) { q.mittel = await vorschauUrl(m, 512).catch(() => null); if (q.mittel) { await messen(k, q.mittel); if (!q.gross) quelleSetzen(k, q.mittel); } }
      if (!q.gross && k === (pswp && pswp.currIndex)) {
        q.gross = 'lädt';
        try {
          let blob = vorschauGeht !== false ? await NC.vorschau(m.id, 2048).catch(() => null) : null;
          if (!blob) blob = await NC.holen(m.pfad);
          const u = URL.createObjectURL(blob);
          const bild = new Image(); bild.src = u; await bild.decode().catch(() => {}); // erst fertig, dann tauschen – kein Flackern
          q.gross = u;
          if (!q.original) quelleSetzen(k, u);
        } catch { q.gross = null; }
      }
    }
    // Echtes Seitenverhältnis aus einem geladenen Bild; weicht es ab, Folie neu aufbauen
    async function messen(k, url) {
      const d = daten[k];
      if (!url || !d || d.gemessen) return;
      const b = new Image(); b.src = url;
      await b.decode().catch(() => {});
      if (!b.naturalWidth) return;
      d.gemessen = true;
      const faktor = d.m.breite ? 1 : 4; // ohne Größenangabe: großzügig, damit Zoom bis zur Originalgröße reicht
      const w = b.naturalWidth * faktor, hh = b.naturalHeight * faktor;
      if (Math.abs(w / hh - d.width / d.height) > 0.01) { d.width = d.m.breite ? Math.round(d.height * (w / hh)) : w; d.height = d.m.breite ? d.height : hh; if (halter(k)) pswp.refreshSlideContent(k); }
    }
    async function originalLaden(k) {
      const d = daten[k];
      const q = quellen.get(d.m.id) || {};
      if (q.original || d.m.video) return;
      q.original = 'lädt'; quellen.set(d.m.id, q);
      try { const u = URL.createObjectURL(await NC.holen(d.m.pfad)); const b = new Image(); b.src = u; await b.decode().catch(() => {}); q.original = u; quelleSetzen(k, u); }
      catch { q.original = null; }
    }

    const pswp = new PhotoSwipe({
      dataSource: daten,
      index: start,
      bgOpacity: 1,
      returnFocus: false, // Fokus selbst zurückgeben (ohne Scrollen), sonst springt die Galerie zum alten Element
      showHideAnimationType: wenigBewegung() ? 'fade' : 'zoom',
      showAnimationDuration: dauer('--dauer-lang'),
      hideAnimationDuration: dauer('--dauer-mittel'),
      easing: token('--kurve-standard'),
      bgClickAction: 'close', // Tipp ins Leere schließt
      // Auf dem Handy: Tipp ins Leere schließt, Tipp aufs Bild blendet die Leisten ein/aus (PhotoSwipe kennt beim Tippen nur eine Aktion)
      tapAction: (punkt, e) => { const k = e.target.classList; if (k.contains('pswp__item') || k.contains('pswp__zoom-wrap')) pswp.close(); else pswp.element.classList.toggle('pswp--ui-visible'); },
      imageClickAction: 'zoom-or-close',
      wheelToZoom: true,
      initialZoomLevel: 'fit',
      secondaryZoomLevel: (z) => z.fit * 2.5,
      maxZoomLevel: (z) => Math.max(z.fit * 10, 4), // deutlich über die Bildschirmgröße hinaus
      padding: { top: 0, bottom: 0, left: 0, right: 0 },
      zoom: false, close: false, counter: false, arrowPrev: false, arrowNext: false, // eigene Leisten im Suwar-Stil
      errorMsg: 'Bild nicht geladen',
      mainClass: 'suwar-ansicht',
    });
    ansichtOffen = pswp;
    pswp.addFilter('thumbEl', (el, data) => (rasterEl && rasterEl.querySelector(`.kachel[data-id="${CSS.escape(data.m.id)}"] img`)) || el);
    pswp.addFilter('placeholderSrc', (src, content) => content.data.msrc || content.data.src || src);

    // Noch keine Bildquelle (Vorschau lädt): leere Folie statt Fehlermeldung; quelleSetzen() baut sie dann neu auf
    pswp.on('contentLoad', (e) => {
      const { content } = e;
      if (content.type !== 'image' || content.data.src) return;
      e.preventDefault();
      content.element = h('div', { class: 'pswp-wartet' });
      content.state = 'loaded';
      content.onLoaded();
      laden(content.index);
    });
    /* Videos: eigener Folieninhalt. Ziehen über der Steuerleiste bedient das Video, sonst blättert man wie bei Fotos. */
    let videoUrl = null, abbruch = null;
    pswp.on('contentLoad', (e) => {
      const { content } = e;
      if (content.type !== 'video') return;
      e.preventDefault();
      const m = content.data.m;
      const huelle = h('div', { class: 'video-huelle' });
      const lade = h('div', { class: 'lade' }, 'Video wird geladen …');
      const vorschau = h('img', { alt: '', src: content.data.src || null });
      fuelle(huelle, vorschau, lade);
      content.element = huelle;
      content.state = 'loaded';
      content.onLoaded();
      content.data.starten = async () => {
        if (huelle.querySelector('video')) return;
        if (abbruch) abbruch.abort();
        abbruch = new AbortController();
        try {
          const blob = await NC.holen(m.pfad, { signal: abbruch.signal, fortschritt: (p) => { lade.textContent = `Video wird geladen … ${Math.round(p * 100)} %`; } });
          if (videoUrl) URL.revokeObjectURL(videoUrl);
          videoUrl = URL.createObjectURL(blob);
          const v = h('video', { src: videoUrl, controls: true, playsinline: true, autoplay: true });
          v.addEventListener('pointerdown', (ev) => { if (ev.offsetY > v.clientHeight - 64) ev.stopPropagation(); });
          v.addEventListener('loadeddata', () => { aktionen(); });
          fuelle(huelle, v);
        } catch (err) { if (err.name !== 'AbortError') lade.textContent = 'Video nicht geladen: ' + err.message; }
      };
    });

    /* Eigene Oberfläche: Kopf (Schließen, Datum, Info) und Fuß (Aktionen), Info-Fläche zum Hochwischen */
    const titel = h('div', { class: 'ansicht-titel' });
    const info = h('div', { class: 'info', 'aria-hidden': 'true' });
    const fuss = h('div', { class: 'ansicht-fuss' });
    const infoKnopf = h('button', { class: 'rund', 'aria-label': 'Informationen', 'aria-pressed': 'false', onclick: () => infoUmschalten() }, ic('info', 20));
    function infoUmschalten(an) {
      const offen = info.classList.toggle('offen', an);
      info.setAttribute('aria-hidden', String(!offen)); infoKnopf.setAttribute('aria-pressed', String(offen)); infoKnopf.classList.toggle('an', offen);
    }
    pswp.on('uiRegister', () => {
      pswp.ui.registerElement({ name: 'suwar-kopf', appendTo: 'root', order: 1, onInit: (el) => {
        el.classList.add('ansicht-kopf');
        fuelle(el, h('button', { class: 'rund', 'aria-label': 'Schließen', onclick: () => pswp.close() }, ic('zurueck', 20)), titel, infoKnopf);
      } });
      pswp.ui.registerElement({ name: 'suwar-info', appendTo: 'root', order: 2, onInit: (el) => { el.classList.add('info-ebene'); el.append(info); } });
      pswp.ui.registerElement({ name: 'suwar-fuss', appendTo: 'root', order: 3, onInit: (el) => { el.classList.add('fuss-ebene'); el.append(fuss); } });
    });
    const aktuell = () => daten[pswp.currIndex] && daten[pswp.currIndex].m;
    function aktionen() {
      const m = aktuell();
      if (!m) return;
      const vid = pswp.currSlide && pswp.currSlide.content.element && pswp.currSlide.content.element.querySelector && pswp.currSlide.content.element.querySelector('video');
      fuelle(fuss,
        h('button', { onclick: () => teilenBlatt([m.id]) }, ic('geteilt'), 'Link'),
        h('button', { onclick: () => zuordnenBlatt([m.id], () => { geaendert = true; anzeigen(); }) }, ic('tag'), 'Zuordnen'),
        m.video ? h('button', { disabled: !(vid && vid.videoWidth), onclick: () => standbild(m, vid) }, ic('kamera'), 'Standbild') : null,
        h('button', { onclick: () => herunterladen([m.id]) }, ic('laden'), 'Laden'),
        h('button', { onclick: () => loeschenFragen([m.id], entfernt) }, ic('papierkorb'), 'Löschen'));
    }
    function anzeigen() {
      const m = aktuell();
      if (!m) return;
      fuelle(titel, h('b', null, datumKurz(m.datum)), h('span', null, `${pswp.currIndex + 1} von ${daten.length} · ${m.art}`));
      const orte = Medien.orteVon(m);
      const werte = [...Medien.tagsVon(m.id)].map((t) => t.split(':')[1]);
      fuelle(info, h('span', null, m.name), h('span', null, groesseText(m.groesse)), m.breite ? h('span', null, `${m.breite} × ${m.hoehe}`) : null, h('span', null, m.ordner),
        orte.length ? h('span', null, 'Ort: ' + orte.join(', ')) : null, werte.length ? h('span', null, werte.join(', ')) : null, Medien.personenVon(m.id).map((p) => h('span', null, p.name)));
      aktionen();
    }
    function entfernt() {
      geaendert = true;
      const k = pswp.currIndex;
      daten.splice(k, 1); liste.splice(k, 1);
      if (!daten.length) { pswp.close(); return; }
      // Folien neu aufbauen; PhotoSwipe liest die Anzahl jedes Mal aus dataSource
      for (const j of [k - 1, k, k + 1]) if (j >= 0 && j < daten.length) pswp.refreshSlideContent(j);
      if (k >= daten.length) pswp.goTo(daten.length - 1); else { anzeigen(); laden(k); }
    }
    pswp.on('change', () => {
      infoUmschalten(false);
      if (abbruch) abbruch.abort();
      anzeigen();
      const k = pswp.currIndex;
      laden(k); laden(k + 1); laden(k - 1);
      const d = daten[k];
      if (d && d.starten) d.starten();
    });
    pswp.on('contentActivate', ({ content }) => { if (content.data.starten) content.data.starten(); });
    // Hochwischen zeigt die Infos (statt zu schließen); Runterziehen schließt wie gewohnt
    // (panY ist die Bildlage, nicht der Fingerweg – deshalb den Weg seit dem Aufsetzen selbst messen)
    let fingerStart = 0;
    pswp.on('pointerDown', ({ originalEvent }) => { fingerStart = originalEvent.clientY; });
    pswp.on('verticalDrag', (e) => { const weg = pswp.gestures.p1.y - fingerStart; if (weg < 0) { e.preventDefault(); if (weg < -40) infoUmschalten(true); } });
    // Bei starkem Zoom das Original laden
    pswp.on('zoomPanUpdate', ({ slide }) => { if (slide === pswp.currSlide && slide.currZoomLevel > slide.zoomLevels.fit * 2) originalLaden(slide.index); });
    pswp.on('keydown', (e) => { if (e.originalEvent.key === 'i') { e.preventDefault(); infoUmschalten(); } });
    // Beim Schließen die Galerie so scrollen, dass die Kachel sichtbar ist – dorthin fliegt das Bild zurück
    pswp.on('close', () => {
      const m = aktuell();
      kachelZeigen(m);
      if (ebenen.length && ebenen[ebenen.length - 1].el === anker) history.back();
    });
    pswp.on('destroy', () => {
      ansichtOffen = null;
      if (abbruch) abbruch.abort();
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      setTimeout(() => { for (const q of quellen.values()) for (const u of [q.gross, q.original]) if (u && u.startsWith('blob:')) URL.revokeObjectURL(u); }, 1000);
      document.documentElement.classList.remove('ansicht-offen');
      if (geaendert) { const y = scrollY; rasterNeu(); window.scrollTo({ top: y, behavior: 'instant' }); }
      const zuletzt = aktuell();
      const k = zuletzt && rasterEl && rasterEl.querySelector(`.kachel[data-id="${CSS.escape(zuletzt.id)}"]`);
      if (k) k.focus({ preventScroll: true });
    });
    async function standbild(m, v) {
      if (!v || !v.videoWidth) return;
      v.pause();
      const c = document.createElement('canvas');
      c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext('2d').drawImage(v, 0, 0);
      const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.92));
      const stamm = m.name.replace(/\.[^.]+$/, '');
      const zeit = Math.floor(v.currentTime);
      try {
        const name = await NC.freierName(m.ordner, `${stamm}_standbild_${pad(Math.floor(zeit / 60))}-${pad(zeit % 60)}.jpg`);
        await NC.hochladen(`${m.ordner}/${name}`, blob, { typ: 'image/jpeg', mtime: m.datum + zeit * 1000 });
        const neu = await dateiAlsMedium(`${m.ordner}/${name}`);
        if (neu) { Medien.lokalHinzufuegen(neu); geaendert = true; }
        toast('Standbild gespeichert: ' + name);
      } catch (e) { fehler(e); }
    }
    // Zurück-Taste des Handys: eine unsichtbare Ebene im Verlauf, die die Ansicht schließt
    const anker = h('span', { class: 'versteckt', 'data-ansicht': '' });
    ebeneOeffnen(anker, () => { if (ansichtOffen === pswp && !pswp.isDestroying) pswp.close(); });
    document.documentElement.classList.add('ansicht-offen');
    laden(start).then(() => { if (daten[start] && halter(start)) anzeigen(); });
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); // Tasten gehen an die Ansicht, nicht ans Suchfeld
    pswp.init();
    pswp.element.setAttribute('aria-label', 'Großansicht'); // PhotoSwipe setzt role=dialog ohne Namen
    if (pswp.element) pswp.element.focus({ preventScroll: true });
    anzeigen();
    laden(start + 1); laden(start - 1);
    if (daten[start].starten) daten[start].starten();
  }

  /* ----- Zuordnen (Kategorien und Personen) ----- */
  function zuordnenBlatt(ids, danach) {
    const z = Medien.zustand;
    const alle = (pruef) => ids.every(pruef);
    const kats = h('div');
    function neu() {
      fuelle(kats, 
        z.bauplan.kategorien.map((k) => [h('h3', null, k.name), h('div', { class: 'chips' }, k.werte.map((w) => {
          const an = alle((id) => Medien.hatWert(id, k.id, w));
          return h('button', { class: 'chip' + (an ? ' an' : ''), 'aria-pressed': String(an), onclick: async () => { try { await Medien.kategorieSetzen(ids, k.id, w, !an); neu(); } catch (e) { fehler(e); } } }, w);
        }))]),
        h('h3', null, 'Personen'),
        h('div', { class: 'chips' }, z.personen.personen.map((p) => {
          const an = alle((id) => (z.personen.fotos[id] || []).includes(p.id));
          return h('button', { class: 'chip' + (an ? ' an' : ''), 'aria-pressed': String(an), onclick: async () => { try { await Medien.personSetzen(ids, p.id, !an); neu(); } catch (e) { fehler(e); } } }, p.name);
        }), h('button', { class: 'chip text', onclick: async () => {
          const name = await eingabe('Neue Person', { knopf: 'Hinzufügen' });
          if (!name) return;
          try { const p = await Medien.personAnlegen(name); await Medien.personSetzen(ids, p.id, true); neu(); } catch (e) { fehler(e); }
        } }, '+ Person')));
    }
    neu();
    const zu = blatt(ids.length === 1 ? 'Zuordnen' : `${ids.length} Fotos zuordnen`, [kats, h('button', { class: 'knopf haupt', onclick: () => zu() }, 'Fertig')], () => { if (danach) danach(); rasterNeu(); });
  }

  /* ----- Löschen ----- */
  function loeschenFragen(ids, danach) {
    const zu = blatt(ids.length === 1 ? 'Foto löschen?' : `${ids.length} Fotos löschen?`, [
      h('p', { class: 'hinweis' }, ic('papierkorb', 16), h('span', null, 'Sie landen im Papierkorb der Nextcloud und lassen sich dort wiederherstellen. Auf dem Handy selbst bleiben sie erhalten.')),
      h('div', { class: 'zeile' }, h('button', { class: 'knopf', onclick: () => zu() }, 'Abbrechen'), h('button', { class: 'knopf gefahr', onclick: async () => {
        zu();
        let ok = 0;
        for (const id of ids) { const m = Medien.zustand.nachId.get(id); if (!m) continue; try { await NC.loeschen(m.pfad); ok++; Medien.lokalEntfernen([id]); } catch (e) { fehler(e); } }
        toast(`${ok} gelöscht`, { text: 'Papierkorb', fn: () => window.open(NC.papierkorbUrl(), '_blank') });
        if (danach) danach();
      } }, 'Löschen')),
    ]);
  }
  async function herunterladen(ids) {
    for (const id of ids.slice(0, 30)) {
      const m = Medien.zustand.nachId.get(id);
      if (!m) continue;
      try {
        const blob = await NC.holen(m.pfad);
        const u = URL.createObjectURL(blob);
        const a = h('a', { href: u, download: m.name });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(u), 20000);
      } catch (e) { fehler(e); }
    }
    if (ids.length > 30) toast('Die ersten 30 wurden geladen – für mehr einen Link erstellen.');
  }

  /* ----- Teilen per Link ----- */
  const b64url = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  async function packen(obj) {
    const json = new TextEncoder().encode(JSON.stringify(obj));
    if ('CompressionStream' in window) {
      const strom = new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      return 'z' + b64url(new Uint8Array(await new Response(strom).arrayBuffer()));
    }
    return 'j' + b64url(json);
  }
  const sichererName = (s) => s.replace(/[\\/:*?"<>|#%]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Fotos';
  function teilenBlatt(ids) {
    const medien = ids.map((id) => Medien.zustand.nachId.get(id)).filter(Boolean);
    const heute = new Date();
    const name = h('input', { value: `Fotos ${heute.getDate()}.${heute.getMonth() + 1}.${heute.getFullYear()}`, 'aria-label': 'Name' });
    const passwort = h('input', { type: 'text', placeholder: 'leer = ohne Passwort', autocomplete: 'off' });
    const standort = h('input', { type: 'checkbox' });
    const balken = h('div');
    const status = h('div', { class: 'klein' });
    const ergebnis = h('div', { class: 'versteckt' });
    const los = h('button', { class: 'knopf haupt', onclick: erstellen }, ic('geteilt', 20), 'Link erstellen');
    const formular = h('div', { class: 'karte' },
      h('label', { class: 'feld' }, 'Name für Ordner und Gästeseite', name),
      h('label', { class: 'feld' }, 'Passwort (optional)', passwort),
      h('label', { class: 'haken' }, h('span', null, 'Standort mitgeben'), standort),
      h('p', { class: 'hinweis' }, ic('standort', 16), h('span', null, 'Ohne Häkchen entfernt Suwar den Standort aus Kopien in /Fotos/Geteilt. Deine Originale bleiben unverändert. Gäste laden Originalgröße.')),
      los);
    let fertig = false;
    const zu = blatt(medien.length === 1 ? 'Link für 1 Foto' : `Link für ${medien.length} Fotos`, [formular, h('div', { class: 'fortschritt' }, balken), status, ergebnis], () => { if (fertig && S.auswahl) { S.auswahl = null; zeichne(); } });
    async function erstellen() {
      los.disabled = true;
      const titel = sichererName(name.value);
      try {
        await NC.ordnerAnlegen('/Fotos/Geteilt');
        let ordnerName = titel;
        for (let n = 2; await NC.existiert(`/Fotos/Geteilt/${ordnerName}`); n++) ordnerName = `${titel} (${n})`;
        const ordner = `/Fotos/Geteilt/${ordnerName}`;
        await NC.ordnerAnlegen(ordner);
        const dateien = [];
        const vergeben = new Set();
        let ohneStandort = 0;
        for (let k = 0; k < medien.length; k++) {
          const m = medien[k];
          status.textContent = `${k + 1} von ${medien.length}: ${m.name}`;
          balken.style.transform = `scaleX(${k / medien.length})`;
          const blob = await NC.holen(m.pfad);
          let daten = blob;
          if (!standort.checked && blob.size < 450e6) {
            const bytes = new Uint8Array(await blob.arrayBuffer());
            if (SuwarStandort.entfernen(bytes, m.mime)) ohneStandort++;
            daten = new Blob([bytes], { type: m.mime });
          }
          let dn = m.name;
          for (let n = 2; vergeben.has(dn); n++) dn = m.name.replace(/(\.[^.]+)?$/, ` (${n})$1`);
          vergeben.add(dn);
          await NC.hochladen(`${ordner}/${dn}`, daten, { typ: m.mime, mtime: m.datum, ueberschreiben: true });
          dateien.push([dn, m.video ? 1 : 0]);
        }
        balken.style.transform = 'scaleX(1)';
        status.textContent = 'Link wird erstellt …';
        const pw = passwort.value.trim();
        let link = null;
        let linkFehler = null;
        try { link = await NC.linkErstellen(ordner, pw); } catch (e) { linkFehler = e; }
        let gast = null;
        if (link && !pw) gast = `${GAST_BASIS}#${await packen({ v: 1, h: NC.konto.server, t: link.token, n: titel, f: dateien, d: Date.now() })}`;
        const eintrag = { name: titel, ordner, url: link ? link.url : null, gast, passwort: !!pw, anzahl: dateien.length, erstellt: Date.now() };
        await NC.jsonAendern(Medien.GETEILT, Medien.geteiltLeer, (d) => { d.links = (d.links || []).concat(eintrag); });
        fertig = true;
        formular.classList.add('versteckt');
        status.textContent = standort.checked ? '' : `Standort entfernt aus ${ohneStandort} von ${dateien.length} Dateien${ohneStandort < dateien.length ? ' (die übrigen hatten keinen)' : ''}.`;
        ergebnis.classList.remove('versteckt');
        fuelle(ergebnis, linkFehler
          ? h('div', { class: 'karte' }, h('h2', null, 'Ordner ist fertig, Link fehlt noch'), h('p', null, `Die Freigabe-Schnittstelle hat abgelehnt (${linkFehler.message}). Trage in der Nextcloud unter Verwaltung → WebAppPassword die Adresse ${location.origin} auch im Feld „Files sharing API“ ein. Bis dahin kannst du den Link in der Nextcloud selbst erstellen.`),
            h('a', { class: 'knopf haupt', href: NC.webUrl(ordner), target: '_blank', rel: 'noopener' }, ic('ordner', 20), 'Ordner in der Nextcloud öffnen'))
          : linkKarte(eintrag));
      } catch (e) { fehler(e); los.disabled = false; status.textContent = ''; }
    }
    return zu;
  }
  function linkKarte(e) {
    const haupt = e.gast || e.url;
    const kopieren = async (text) => { try { await navigator.clipboard.writeText(text); toast('Link kopiert'); } catch { blatt('Link kopieren', [h('label', { class: 'feld' }, 'Gedrückt halten und kopieren', h('input', { type: 'text', value: text, readonly: true, onfocus: (e) => e.target.select() }))]); } };
    return h('div', { class: 'karte' },
      h('h2', null, e.name),
      h('p', null, `${e.anzahl} Dateien · ${e.passwort ? 'mit Passwort (Gäste sehen die Nextcloud-Seite)' : 'ohne Passwort'} · ${datumKurz(e.erstellt)}`),
      haupt ? h('div', { class: 'zeile' },
        h('button', { class: 'knopf haupt', onclick: () => kopieren(haupt) }, ic('kopieren', 18), 'Link kopieren'),
        navigator.share ? h('button', { class: 'knopf', onclick: () => navigator.share({ title: e.name, url: haupt }).catch(() => {}) }, ic('teilen', 18), 'Teilen') : null)
        : h('p', { class: 'fehler' }, 'Noch kein Link – in der Nextcloud erstellen.'),
      e.gast && e.url ? h('button', { class: 'chip text', onclick: () => kopieren(e.url) }, 'Nextcloud-Link kopieren') : null);
  }

  /* ----- Geteilt ----- */
  function geteiltSeite() {
    const liste = h('div', { class: 'seite' }, h('div', { class: 'leer' }, 'Wird geladen …'));
    NC.jsonLesen(Medien.GETEILT, Medien.geteiltLeer).then(({ daten }) => {
      const links = (daten.links || []).slice().sort((a, b) => b.erstellt - a.erstellt);
      if (!links.length) { fuelle(liste, h('div', { class: 'leer' }, h('h2', null, 'Noch nichts geteilt'), 'In der Galerie auf „Auswählen“ tippen, Fotos markieren und „Link“ wählen.')); return; }
      fuelle(liste, ...links.map((e) => {
        const karte = linkKarte(e);
        karte.append(h('div', { class: 'zeile' },
          h('a', { class: 'knopf', href: NC.webUrl(e.ordner), target: '_blank', rel: 'noopener' }, ic('ordner', 18), 'In Nextcloud'),
          h('button', { class: 'knopf gefahr', onclick: () => {
            const zu = blatt('Link löschen?', [h('p', { class: 'hinweis' }, h('span', null, `Der Ordner „${e.name}“ mit den Kopien wird gelöscht. Der Link funktioniert danach nicht mehr. Deine Originale bleiben.`)),
              h('div', { class: 'zeile' }, h('button', { class: 'knopf', onclick: () => zu() }, 'Abbrechen'), h('button', { class: 'knopf gefahr', onclick: async () => {
                zu();
                try {
                  await NC.loeschen(e.ordner);
                  await NC.jsonAendern(Medien.GETEILT, Medien.geteiltLeer, (d) => { d.links = (d.links || []).filter((x) => x.ordner !== e.ordner); });
                  toast('Link gelöscht'); zeichne();
                } catch (err) { fehler(err); }
              } }, 'Löschen'))]);
          } }, ic('papierkorb', 18), 'Löschen')));
        return karte;
      }));
    }).catch((e) => fuelle(liste, h('div', { class: 'leer' }, 'Nicht geladen: ' + e.message)));
    return [h('header', { class: 'kopf' }, h('div', { class: 'kopf-zeile' }, h('h1', null, 'Geteilt'))), h('main', { class: 'inhalt' }, liste), leiste()];
  }

  /* ----- Gemeinsam (kommt mit Baustein 7) ----- */
  function gemeinsamSeite() {
    return [h('header', { class: 'kopf' }, h('div', { class: 'kopf-zeile' }, h('h1', null, 'Gemeinsam'))),
      h('main', { class: 'inhalt' }, h('div', { class: 'seite' }, h('div', { class: 'karte' }, h('h2', null, 'Gemeinsame Ordner kommen als Nächstes'),
        h('p', null, 'Hier erscheinen Ordner, die du mit anderen Nextcloud-Benutzern teilst oder die andere mit dir teilen. Dieser Bereich wird im nächsten Bauabschnitt (Baustein 7) gebaut.')))), leiste()];
  }

  /* ----- Aufräumen ----- */
  const MENGEN = { screenshots: ['Screenshots', (m) => m.art === 'Screenshot'], whatsapp: ['WhatsApp', (m) => m.art === 'WhatsApp'], fotos: ['Fotos und Videos', (m) => m.art === 'Foto' || m.art === 'Video'], alle: ['Alles', () => true] };
  function aufrStarten() {
    const z = Medien.zustand;
    const passt = MENGEN[S.aufr.menge][1];
    S.aufr.warte = z.liste.filter((m) => passt(m) && !z.geprueft.has(m.id) && !loeschWarte.has(m.id));
    S.aufr.index = 0; S.aufr.verlauf = [];
  }
  function aufrSeite() {
    const a = S.aufr;
    if (!a.warte.length && !a.verlauf.length) aufrStarten();
    const gesamt = a.warte.length;
    const m = a.warte[a.index];
    const kopf = h('header', { class: 'kopf' },
      h('div', { class: 'kopf-zeile' }, h('h1', null, 'Aufräumen'), h('span', { class: 'klein' }, gesamt ? `${Math.min(a.index + 1, gesamt)} / ${gesamt}` : ''),
        h('button', { class: 'rund klein', 'aria-label': 'Wie funktioniert Aufräumen?', onclick: () => infoFenster('Aufräumen', 'Foto nach links wischen löscht es, nach rechts behält es – oder die Knöpfe unten nutzen. Gelöscht wird erst nach ein paar Sekunden, bis dahin macht der mittlere Knopf es rückgängig. Gelöschtes liegt danach im Papierkorb der Nextcloud.') }, ic('info', 20))),
      h('div', { class: 'chips' }, Object.entries(MENGEN).map(([id, [text]]) => h('button', { class: 'chip' + (a.menge === id ? ' an' : ''), 'aria-pressed': String(a.menge === id), onclick: () => { a.menge = id; aufrStarten(); zeichne(); } }, text))),
      h('div', { class: 'fortschritt', role: 'progressbar', 'aria-label': 'Fortschritt', 'aria-valuemin': '0', 'aria-valuemax': String(gesamt), 'aria-valuenow': String(a.index) }, (() => { const d = h('div'); d.style.transform = `scaleX(${gesamt ? a.index / gesamt : 0})`; return d; })()));
    if (!m) {
      return [kopf, h('main', { class: 'aufraeumen' }, h('div', { class: 'leer' }, h('h2', null, gesamt ? 'Fertig für heute' : 'Hier ist alles geprüft'),
        gesamt ? `${a.verlauf.filter((v) => v.aktion === 'weg').length} gelöscht, ${a.verlauf.filter((v) => v.aktion === 'bleibt').length} behalten.` : `In „${MENGEN[a.menge][0]}“ gibt es nichts Ungeprüftes.`,
        h('div', { class: 'zeile' }, a.verlauf.length ? h('button', { class: 'knopf', onclick: rueckgaengig }, ic('rueckgaengig', 18), 'Rückgängig') : null, h('button', { class: 'knopf haupt', onclick: () => wechseln('galerie') }, 'Zur Galerie')))), leiste()];
    }
    const img = h('img', { alt: m.name });
    let scharf = false;
    vorschauUrl(m, 512).then((u) => { if (u && !scharf) img.src = u; }).catch(() => {});
    vorschauUrl(m, 1024).then(async (u) => {
      if (!u) return;
      const neu = new Image(); neu.src = u; await neu.decode().catch(() => {});
      scharf = true; img.src = u;
    }).catch(() => {});
    for (const n of a.warte.slice(a.index + 1, a.index + 3)) { vorschauUrl(n, 512).catch(() => {}); vorschauUrl(n, 1024).catch(() => {}); }
    const weg = h('div', { class: 'stempel weg' }, 'LÖSCHEN');
    const bleibt = h('div', { class: 'stempel bleibt' }, 'BEHALTEN');
    const karte = h('div', { class: 'foto-karte' + (S.aufr.frisch ? ' neu' : ''), role: 'group', 'aria-label': 'Aktuelles Foto' },
      h('div', { class: 'bild' }, img), weg, bleibt,
      h('div', { class: 'unter' }, h('div', null, h('div', null, datumKurz(m.datum)), h('div', { class: 'klein' }, `${m.art} · ${groesseText(m.groesse)}`)),
        m.video ? h('span', { class: 'marke-rot' }, 'Video') : null));
    let x0 = null;
    let dx = 0;
    karte.addEventListener('pointerdown', (e) => { x0 = e.clientX; dx = 0; karte.setPointerCapture(e.pointerId); karte.style.transition = 'none'; });
    karte.addEventListener('pointermove', (e) => {
      if (x0 == null) return;
      dx = e.clientX - x0;
      karte.style.transform = `translateX(${dx}px) rotate(${dx / 20}deg)`;
      weg.style.opacity = String(Math.min(1, Math.max(0, -dx / 100)));
      bleibt.style.opacity = String(Math.min(1, Math.max(0, dx / 100)));
    });
    const loslassen = () => {
      if (x0 == null) return;
      x0 = null;
      karte.style.transition = '';
      if (Math.abs(dx) > 100) { karte.style.transform = `translateX(${dx > 0 ? 600 : -600}px) rotate(${dx / 10}deg)`; karte.style.opacity = '0'; setTimeout(() => entscheiden(dx > 0 ? 'bleibt' : 'weg'), 180); }
      else { karte.style.transform = ''; weg.style.opacity = '0'; bleibt.style.opacity = '0'; }
    };
    karte.addEventListener('pointerup', loslassen);
    karte.addEventListener('pointercancel', loslassen);
    const z = Medien.zustand;
    const schnell = h('div', { class: 'chips' },
      z.bauplan.kategorien.flatMap((k) => k.werte.map((w) => {
        const an = Medien.hatWert(m.id, k.id, w);
        return h('button', { class: 'chip' + (an ? ' an' : ''), 'aria-pressed': String(an), onclick: async () => { try { await Medien.kategorieSetzen([m.id], k.id, w, !an); zeichne(); } catch (e) { fehler(e); } } }, w);
      })),
      Medien.personenVon(m.id).map((p) => h('span', { class: 'chip an' }, p.name)),
      h('button', { class: 'chip', onclick: () => zuordnenBlatt([m.id], zeichne) }, '+ Person'));
    return [kopf,
      h('main', { class: 'aufraeumen' },
        h('div', { class: 'stapel', 'data-meldung': '' }, h('div', { class: 'hinten' }), karte),
        h('div', null, h('div', { class: 'klein' }, 'Schnell zuordnen'), schnell),
        h('div', { class: 'entscheiden' },
          h('button', { class: 'rund gross', 'aria-label': 'Löschen', onclick: () => hinaus(karte, -1) }, ic('x', 28)),
          h('button', { class: 'rund', 'aria-label': 'Rückgängig', disabled: !a.verlauf.length || null, onclick: rueckgaengig }, ic('rueckgaengig', 22)),
          h('button', { class: 'rund gross', 'aria-label': 'Behalten', onclick: () => hinaus(karte, 1) }, ic('haken', 28)))),
      leiste()];
  }
  // Karte in Wischrichtung hinausgleiten lassen, dann entscheiden (bei Knopfdruck wie beim Wischen)
  function hinaus(karte, r) {
    if (wenigBewegung() || !karte.isConnected) { entscheiden(r > 0 ? 'bleibt' : 'weg'); return; }
    // Ausblenden mit Token-Dauer und -Kurve (kein ease-in); entschieden wird, wenn die Bewegung wirklich fertig ist
    const weg = karte.animate([{ transform: getComputedStyle(karte).transform === 'none' ? 'none' : getComputedStyle(karte).transform, opacity: 1 },
      { transform: `translateX(${r * 110}%) rotate(${r * 8}deg)`, opacity: 0 }], { duration: dauer('--dauer-kurz'), easing: token('--kurve-standard'), fill: 'forwards' });
    weg.finished.then(() => entscheiden(r > 0 ? 'bleibt' : 'weg'), () => entscheiden(r > 0 ? 'bleibt' : 'weg'));
  }
  function entscheiden(aktion) {
    const a = S.aufr;
    const m = a.warte[a.index];
    if (!m) return;
    if (aktion === 'weg') {
      loeschWarte.set(m.id, setTimeout(async () => {
        loeschWarte.delete(m.id);
        try { await NC.loeschen(m.pfad); Medien.lokalEntfernen([m.id]); } catch (e) { fehler(e); }
      }, 6000));
    } else Medien.geprueftMarkieren([m.id]);
    a.verlauf.push({ m, aktion, index: a.index });
    a.index++;
    S.aufr.frisch = true;
    zeichne();
    S.aufr.frisch = false;
  }
  function rueckgaengig() {
    const a = S.aufr;
    const v = a.verlauf.pop();
    if (!v) return;
    if (v.aktion === 'weg') {
      if (loeschWarte.has(v.m.id)) { clearTimeout(loeschWarte.get(v.m.id)); loeschWarte.delete(v.m.id); }
      else toast('Schon im Papierkorb – dort wiederherstellen', { text: 'Öffnen', fn: () => window.open(NC.papierkorbUrl(), '_blank') });
    } else Medien.geprueftZuruecknehmen(v.m.id);
    a.index = v.index;
    zeichne();
  }
  document.addEventListener('keydown', (e) => {
    if (S.sicht !== 'aufraeumen' || ebenen.length || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    const karte = document.querySelector('.foto-karte');
    if (e.key === 'ArrowLeft') { if (karte) hinaus(karte, -1); else entscheiden('weg'); }
    if (e.key === 'ArrowRight') { if (karte) hinaus(karte, 1); else entscheiden('bleibt'); }
    if (e.key === 'z' && (e.ctrlKey || e.metaKey)) rueckgaengig();
  });
  // Beim Verlassen der App ausstehende Löschungen sofort ausführen
  window.addEventListener('pagehide', () => { for (const [id, t] of loeschWarte) { clearTimeout(t); const m = Medien.zustand.nachId.get(id); if (m) NC.loeschen(m.pfad).catch(() => {}); } loeschWarte.clear(); Medien.geprueftSchreiben(); });

  /* ----- Einstellungen: eine Liste (Entwurf A1), Details im Blatt ----- */
  function eintrag(icon, text, { zahl, onclick, info, pfeil = true, klasse = '' } = {}) {
    const el = h('button', { class: 'eintrag ' + klasse, onclick },
      h('span', { class: 'sym' }, ic(icon, 18)), h('span', { class: 'wachsen' }, text),
      zahl != null ? h('span', { class: 'zahl' }, String(zahl)) : null,
      pfeil ? h('span', { class: 'pfeil' }, ic('rechts', 16)) : null);
    if (info) langDruck(el, () => infoFenster(text, info));
    return el;
  }
  const INFO = {
    kategorien: 'Der Bauplan liegt in /Fotos/.fotoapp/kategorien.json. Neue Kategorien erscheinen sofort in Filter und Aufräumen. Die Zuordnung steht als Nextcloud-Tag am Foto.',
    personen: 'Namen stehen in /Fotos/.fotoapp/personen.json – nicht als Nextcloud-Tags, damit andere Benutzer sie nicht sehen. Automatische Gesichtserkennung folgt später.',
    orte: 'Fotos mit GPS-Daten im Umkreis eines Ortes bekommen dessen Namen – für Filter und Suche. Den Ort legst du am besten fest, während du dort bist.',
    quellen: 'Aus diesen Ordnern (mit Unterordnern) zeigt Suwar Fotos und Videos. /SofortUpload kannst du entfernen, sobald die Upload-Ziele auf /Fotos umgestellt sind.',
    upload: 'Stellt ein, in welche Ordner die Nextcloud-App auf Handy und iPad neue Fotos hochlädt – nach /Fotos/Kamera/Jahr/Monat.',
    neuLaden: 'Liest alle Quellordner neu aus der Nextcloud. Nötig nur, wenn Fotos fehlen, die dort schon liegen.',
    vorschau: 'Löscht die zwischengespeicherten Vorschaubilder auf diesem Gerät. Sie werden beim Ansehen neu geladen.',
    einrichtung: 'Legt fehlende Ordner und Dateien in /Fotos an. Vorhandenes bleibt unverändert.',
    logo: 'Der Himmel im Logo folgt den Gebetszeiten aus der Indibat-Liste „Gebete“. Antippen spielt einen ganzen Tag ab.',
  };
  function einstellungenSeite() {
    const z = Medien.zustand;
    const b = z.bauplan;
    const logo = SuwarLogo.erstellen({ groesse: 48, schmuck: true });
    const logoKnopf = h('button', { class: 'logo-knopf', 'aria-label': 'Einen Tag im Logo ablaufen lassen', onclick: () => logo.abspielen() }, logo.el);
    langDruck(logoKnopf, () => infoFenster('Logo', INFO.logo));
    return [
      h('header', { class: 'kopf auf-flaeche' }, h('div', { class: 'kopf-zeile' }, h('button', { class: 'rund klein nur-handy', 'aria-label': 'Zurück', onclick: () => wechseln('galerie') }, ic('zurueck', 22)), h('h1', null, 'Einstellungen'))),
      h('main', { class: 'inhalt einstellungen' }, h('div', { class: 'seite' },
        h('div', { class: 'gruppe' }, h('div', { class: 'eintrag konto' }, logoKnopf, h('b', { class: 'wachsen' }, NC.konto.uid || NC.konto.user),
          h('a', { class: 'rund klein', href: NC.konto.server, target: '_blank', rel: 'noopener', 'aria-label': 'Nextcloud im Browser öffnen', title: NC.konto.server }, ic('extern', 20)))),
        h('div', { class: 'gruppe' },
          eintrag('tag', 'Kategorien', { zahl: b.kategorien.length, onclick: kategorienBlatt, info: INFO.kategorien }),
          eintrag('gemeinsam', 'Personen', { zahl: z.personen.personen.length, onclick: personenVerwalten, info: INFO.personen }),
          eintrag('standort', 'Eigene Orte', { zahl: b.orte.length, onclick: orteBlatt, info: INFO.orte })),
        h('div', { class: 'gruppe' },
          eintrag('ordner', 'Quellordner', { zahl: b.quellen.length, onclick: quellenBlatt, info: INFO.quellen }),
          eintrag('umstellen', 'Upload-Ziele umstellen', { onclick: uploadBlatt, info: INFO.upload })),
        h('div', { class: 'gruppe' },
          eintrag('neu', 'Neu laden', { pfeil: false, info: INFO.neuLaden, onclick: () => Medien.vollAbgleich().then(() => toast('Alles neu geladen')).catch(fehler) }),
          eintrag('bild', 'Vorschau leeren', { pfeil: false, info: INFO.vorschau, onclick: async () => { await caches.delete('suwar-vorschau'); urlCache.clear(); toast('Vorschaubilder gelöscht'); } }),
          eintrag('einrichtung', 'Einrichtung erneut ausführen', { pfeil: false, info: INFO.einrichtung, onclick: () => wechseln('einrichtung') })),
        h('div', { class: 'gruppe' }, eintrag('abmelden', 'Abmelden', { pfeil: false, onclick: abmelden })),
        h('p', { class: 'fuss' }, `Suwar ${VERSION} · `, h('a', { href: 'https://github.com/Testkanal786/suwar', target: '_blank', rel: 'noopener' }, 'Quelltext')))),
      leiste()];
  }
  async function abmelden() {
    if (!await rueckfrage('Abmelden?', `${NC.konto.uid || NC.konto.user} auf ${NC.konto.server}. Zugangsdaten und Zwischenspeicher auf diesem Gerät werden gelöscht.`, 'Abmelden')) return;
    kontoSpeichern(null); NC.setze(null); Medien.zuruecksetzen(); SuwarLogo.gebeteSetzen(null);
    try { await caches.delete('suwar-vorschau'); indexedDB.deleteDatabase('suwar'); } catch { /* egal */ }
    location.hash = ''; location.reload();
  }
  // Nach einer Änderung im Blatt: Blatt und Seite darunter (Zahlen in der Liste) neu zeichnen
  const bauplanSpeichern = (neu, fn) => Medien.bauplanAendern(fn).then(() => { neu(); zeichne(); }).catch(fehler);
  const loeschKnopf = (label, onclick) => h('button', { class: 'rund klein', 'aria-label': label, onclick }, ic('x', 18));

  function kategorienBlatt() {
    const neueKat = h('input', { placeholder: 'z. B. Anlass' });
    const neueWerte = h('input', { placeholder: 'Feier, Reise, Alltag' });
    blattLebend('Kategorien', (neu) => {
      const b = Medien.zustand.bauplan;
      const speichern = (fn) => bauplanSpeichern(neu, fn);
      return [
        h('div', { class: 'liste' }, b.kategorien.map((k) => h('div', null,
          h('div', { class: 'wachsen' }, h('b', null, k.name), h('div', { class: 'chips' }, k.werte.map((w) => h('button', { class: 'chip', 'aria-label': `${w} entfernen`, onclick: () => speichern((d) => { const x = d.kategorien.find((y) => y.id === k.id); x.werte = x.werte.filter((v) => v !== w); }) }, w, ' ✕')),
            h('button', { class: 'chip text', onclick: async () => { const w = await eingabe(`Neuer Wert für ${k.name}`, { beschriftung: 'Wert', knopf: 'Hinzufügen' }); if (w) speichern((d) => { const x = d.kategorien.find((y) => y.id === k.id); if (!x.werte.includes(w)) x.werte.push(w); }); } }, '+ Wert'))),
          loeschKnopf(`Kategorie ${k.name} entfernen`, async () => { if (await rueckfrage(`Kategorie „${k.name}“ entfernen?`, 'Vorhandene Tags bleiben in der Nextcloud.', 'Entfernen')) speichern((d) => { d.kategorien = d.kategorien.filter((y) => y.id !== k.id); }); })))),
        h('label', { class: 'feld' }, 'Neue Kategorie', neueKat), h('label', { class: 'feld' }, 'Werte (mit Komma getrennt)', neueWerte),
        h('button', { class: 'knopf', onclick: () => {
          const name = neueKat.value.trim();
          const werte = neueWerte.value.split(',').map((x) => x.trim()).filter(Boolean);
          if (!name || !werte.length) { toast('Name und mindestens einen Wert angeben'); return; }
          const id = name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'kategorie';
          neueKat.value = ''; neueWerte.value = '';
          speichern((d) => { if (!d.kategorien.some((y) => y.id === id)) d.kategorien.push({ id, name, werte, einzeln: true }); });
        } }, 'Kategorie hinzufügen')];
    }, INFO.kategorien);
  }
  function personenVerwalten() {
    const personName = h('input', { placeholder: 'Name' });
    blattLebend('Personen', (neu) => {
      const z = Medien.zustand;
      const fertig = () => { neu(); zeichne(); };
      return [
        z.personen.personen.length ? h('div', { class: 'chips' }, z.personen.personen.map((p) => h('button', { class: 'chip', onclick: async () => {
          const name = await eingabe('Name ändern', { wert: p.name, beschriftung: 'Name (leer lassen = Person löschen)', leerErlaubt: true });
          if (name === null) return;
          Medien.personenAendern((d) => { if (name.trim()) { const x = d.personen.find((y) => y.id === p.id); if (x) x.name = name.trim(); } else { d.personen = d.personen.filter((y) => y.id !== p.id); for (const k of Object.keys(d.fotos)) { d.fotos[k] = d.fotos[k].filter((v) => v !== p.id); if (!d.fotos[k].length) delete d.fotos[k]; } } }).then(fertig).catch(fehler);
        } }, p.name))) : null,
        h('div', { class: 'zeile' }, h('label', { class: 'feld' }, 'Neue Person', personName), h('button', { class: 'knopf', onclick: () => { const n = personName.value.trim(); if (n) { personName.value = ''; Medien.personAnlegen(n).then(fertig).catch(fehler); } } }, 'Hinzufügen'))];
    }, INFO.personen);
  }
  function orteBlatt() {
    const ortName = h('input', { placeholder: 'z. B. Zuhause' });
    const ortRadius = h('input', { type: 'number', value: '200', min: '20', step: '10' });
    blattLebend('Eigene Orte', (neu) => {
      const b = Medien.zustand.bauplan;
      const speichern = (fn) => bauplanSpeichern(neu, fn);
      return [
        b.orte.length ? h('div', { class: 'liste' }, b.orte.map((o) => h('div', null, h('div', { class: 'wachsen' }, h('b', null, o.name), h('span', { class: 'klein' }, `${o.lat.toFixed(4)}, ${o.lon.toFixed(4)} · ${o.radius} m`)),
          loeschKnopf(`${o.name} entfernen`, () => speichern((d) => { d.orte = d.orte.filter((x) => x.name !== o.name); }))))) : null,
        h('div', { class: 'zeile' }, h('label', { class: 'feld' }, 'Name', ortName), h('label', { class: 'feld' }, 'Umkreis (m)', ortRadius)),
        h('button', { class: 'knopf', onclick: () => {
          const name = ortName.value.trim();
          if (!name) { toast('Erst einen Namen eingeben'); return; }
          if (!navigator.geolocation) { toast('Standort ist auf diesem Gerät nicht verfügbar'); return; }
          navigator.geolocation.getCurrentPosition((p) => { ortName.value = ''; speichern((d) => { d.orte = d.orte.filter((x) => x.name !== name).concat({ name, lat: p.coords.latitude, lon: p.coords.longitude, radius: Math.max(20, parseInt(ortRadius.value, 10) || 200) }); }); }, () => toast('Standort nicht freigegeben'), { enableHighAccuracy: true, timeout: 15000 });
        } }, ic('standort', 18), 'Aktuellen Standort speichern')];
    }, INFO.orte);
  }
  function quellenBlatt() {
    const quelle = h('input', { placeholder: '/Ordner' });
    blattLebend('Quellordner', (neu) => {
      const b = Medien.zustand.bauplan;
      const speichern = (fn) => bauplanSpeichern(neu, fn);
      return [
        h('div', { class: 'liste' }, b.quellen.map((q) => h('div', null, h('div', { class: 'wachsen' }, h('code', null, q)),
          b.quellen.length > 1 ? loeschKnopf(`${q} entfernen`, () => speichern((d) => { d.quellen = d.quellen.filter((x) => x !== q); }).then(() => Medien.vollAbgleich())) : null))),
        h('div', { class: 'zeile' }, h('label', { class: 'feld' }, 'Ordner hinzufügen', quelle), h('button', { class: 'knopf', onclick: () => {
          let q = quelle.value.trim().replace(/\/+$/, '');
          if (!q) return;
          if (!q.startsWith('/')) q = '/' + q;
          quelle.value = '';
          speichern((d) => { if (!d.quellen.includes(q)) d.quellen.push(q); }).then(() => Medien.vollAbgleich().catch(fehler));
        } }, 'Hinzufügen'))];
    }, INFO.quellen);
  }
  function uploadBlatt() {
    blatt('Upload-Ziele umstellen', [
      h('h3', null, 'Android'),
      h('p', null, 'Nextcloud-App: Menü → Einstellungen → Automatischer Upload. Beim Ordner „Camera“ auf ⋮ → Konfigurieren → Zielordner /Fotos/Kamera, „Unterordner nach Datum“ an, „Original behalten“. Bei „Screenshots“ Zielordner /Fotos/Screenshots.'),
      h('h3', null, 'iPad'),
      h('p', null, 'Nextcloud-App: Mehr → Einstellungen → Automatisches Hochladen → Ordner wählen: /Fotos/iPad, „Unterordner nach Datum“ an.')], null, INFO.upload);
  }

  // Gebetszeiten aus der Liste „Gebete“ holen (beim Start, dann alle 6 Stunden bzw. beim Zurückkehren in die App)
  async function gebeteAbholen(meldenWennLeer) {
    if (!NC.konto) return;
    try {
      const tage = await NC.gebeteLaden();
      if (tage && Object.keys(tage).length) SuwarLogo.gebeteSetzen(tage, 'Indibat');
      else if (meldenWennLeer) toast(tage ? 'Die Liste „Gebete“ ist leer' : 'Keine Aufgabenliste „Gebete“ gefunden');
    } catch (e) { if (meldenWennLeer) fehler(e); }
  }

  /* ----- Einrichtung ----- */
  function einrichtungSeite() {
    const protokoll = h('div', { class: 'protokoll versteckt' });
    const balken = h('div');
    const log = (t) => { protokoll.classList.remove('versteckt'); protokoll.textContent += t + '\n'; protokoll.scrollTop = 1e9; };
    const los = h('button', { class: 'knopf haupt', onclick: einrichten }, 'Einrichten');
    const weiter = h('button', { class: 'knopf haupt versteckt', onclick: () => { wechseln('galerie'); Medien.vollAbgleich().catch(fehler); } }, 'Zur Galerie');
    async function einrichten() {
      los.disabled = true;
      try {
        for (const o of ['/Fotos', '/Fotos/Kamera', '/Fotos/Screenshots', '/Fotos/iPad', '/Fotos/Geteilt', Medien.ORDNER]) { await NC.ordnerAnlegen(o); log('Ordner bereit: ' + o); }
        await NC.jsonAendern(Medien.BAUPLAN, Medien.bauplanLeer, (d) => d);
        log('Bauplan bereit: kategorien.json');
        const alt = await NC.propfind('/SofortUpload/Screenshots', 1);
        const dateien = (alt || []).filter((x) => !x.ordner);
        if (dateien.length) {
          log(`${dateien.length} Screenshots ziehen nach /Fotos/Screenshots um …`);
          let n = 0;
          for (const d of dateien) {
            const name = d.pfad.split('/').pop();
            try {
              const ziel = await NC.freierName('/Fotos/Screenshots', name);
              await NC.verschieben(d.pfad, `/Fotos/Screenshots/${ziel}`);
              n++;
            } catch (e) { log(`  ${name}: ${e.message}`); }
            balken.style.transform = `scaleX(${(n + 1) / dateien.length})`;
          }
          log(`${n} von ${dateien.length} verschoben.`);
        } else log('Keine Screenshots in /SofortUpload/Screenshots zum Verschieben.');
        log('Fertig. Stelle jetzt die Upload-Ziele in der Nextcloud-App um (siehe unten).');
        los.classList.add('versteckt'); weiter.classList.remove('versteckt');
      } catch (e) { log('Fehler: ' + e.message); los.disabled = false; }
    }
    return [h('header', { class: 'kopf' }, h('div', { class: 'kopf-zeile' }, h('h1', null, 'Einrichtung'))),
      h('main', { class: 'inhalt' }, h('div', { class: 'seite' },
        h('div', { class: 'karte' }, h('h2', null, 'Was jetzt passiert'),
          h('p', null, '1. Ordner anlegen: /Fotos mit Kamera, Screenshots, iPad, Geteilt und .fotoapp (Einstellungen von Suwar).'),
          h('p', null, '2. Die vorhandenen Screenshots aus /SofortUpload/Screenshots nach /Fotos/Screenshots verschieben. Es wird nichts verändert oder gelöscht.'),
          h('p', null, '3. Den Bauplan der Kategorien anlegen (Bereich: Privat/Verein, Beleg).'),
          h('div', { class: 'fortschritt' }, balken), protokoll, los, weiter),
        h('div', { class: 'karte' }, h('h2', null, 'Danach: Upload-Ziele umstellen'),
          h('p', null, 'Android: Nextcloud-App → Einstellungen → Automatischer Upload → bei „Camera“ ⋮ → Konfigurieren → Zielordner /Fotos/Kamera (Unterordner nach Datum an, Original behalten). Bei „Screenshots“: /Fotos/Screenshots.'),
          h('p', null, 'iPad: Nextcloud-App → Mehr → Einstellungen → Automatisches Hochladen → Ordner /Fotos/iPad.'),
          h('p', null, 'Bis dahin liest Suwar /SofortUpload weiter mit, damit nichts fehlt.')))),
    ];
  }

  /* ----- Anmeldung ----- */
  function zeigeAnmeldung() {
    const server = h('input', { type: 'url', placeholder: 'https://deine-cloud.example.de', autocomplete: 'url', value: (kontoLesen() || {}).server || '' });
    const user = h('input', { autocomplete: 'username', autocapitalize: 'none' });
    const pass = h('input', { type: 'password', autocomplete: 'current-password' });
    const meldung = h('div', { class: 'fehler', role: 'alert' });
    const knopf = h('button', { class: 'knopf haupt', type: 'submit' }, 'Anmelden');
    const anmeldeLogo = SuwarLogo.erstellen({ groesse: 72, kachel: true });
    anmeldeLogo.el.classList.add('logo');
    setTimeout(() => anmeldeLogo.abspielen(), 500);
    const form = h('form', { class: 'anmeldung', onsubmit: async (e) => {
      e.preventDefault();
      meldung.textContent = '';
      let s = server.value.trim().replace(/\/+$/, '').replace(/\/index\.php.*$/, '');
      if (s && !/^https?:\/\//.test(s)) s = 'https://' + s;
      if (!s || !user.value.trim() || !pass.value) { meldung.textContent = 'Bitte alle drei Felder ausfüllen.'; return; }
      knopf.disabled = true;
      const k = { server: s, user: user.value.trim(), pass: pass.value.trim() };
      NC.setze(k);
      try {
        k.uid = await NC.benutzerId();
        NC.setze(k);
        const r = await NC.propfind('/', 0);
        if (!r) throw new NC.NcFehler('Benutzer nicht gefunden', 404);
        kontoSpeichern(k);
        await starteMitKonto();
      } catch (err) {
        NC.setze(null);
        meldung.textContent = err.status === 401 ? 'Benutzername oder App-Passwort stimmt nicht.'
          : err.status === 0 ? `Keine Verbindung. Stimmt die Adresse? Ist ${location.origin} in der Nextcloud unter Verwaltung → WebAppPassword im Feld „WebDAV/CalDAV“ eingetragen?` : err.message;
        knopf.disabled = false;
      }
    } },
    anmeldeLogo.el,
    h('h1', null, 'Suwar'),
    h('p', { class: 'hinweis' }, h('span', null, 'Deine Fotos und Videos aus der eigenen Nextcloud. Die Verbindung geht direkt von diesem Gerät an deine Nextcloud.')),
    h('label', { class: 'feld' }, 'Adresse der Nextcloud', server),
    h('label', { class: 'feld' }, 'Benutzername', user),
    h('label', { class: 'feld' }, 'App-Passwort', pass),
    h('p', { class: 'hinweis' }, ic('schloss', 16), h('span', null, 'Ein eigenes App-Passwort für Suwar erstellst du in der Nextcloud unter Persönliche Einstellungen → Sicherheit → „Neues App-Passwort erstellen“ (Name: Suwar). So kannst du Suwar jederzeit einzeln sperren.')),
    meldung, knopf);
    fuelle(app, form);
  }

  /* ---------- Start ---------- */
  let abgleichTimer = 0;
  function abgleichPlanen() {
    clearInterval(abgleichTimer);
    abgleichTimer = setInterval(() => {
      if (document.visibilityState !== 'visible' || !NC.konto) return;
      if (Date.now() - SuwarLogo.gebete().stand > 6 * 3600000) gebeteAbholen();
      if (Date.now() - Medien.zustand.letzterVoll > 10 * 60000) Medien.vollAbgleich().catch(() => {});
      else Medien.neueAbgleichen().catch(() => {});
    }, 20000);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !NC.konto) return;
    Medien.neueAbgleichen().catch(() => {}); geteiltAbholen().catch(fehler);
    if (Date.now() - SuwarLogo.gebete().stand > 6 * 3600000) gebeteAbholen();
  });
  let malen = 0;
  Medien.beobachten(() => { cancelAnimationFrame(malen); malen = requestAnimationFrame(() => { if (S.sicht === 'galerie' && !ebenen.length) rasterNeu(); }); });

  async function starteMitKonto() {
    const k = kontoLesen();
    if (k && !k.uid) {
      try { k.uid = await NC.benutzerId(); kontoSpeichern(k); NC.setze(k); } catch (e) { fehler(e); }
    }
    await Medien.cacheLaden();
    let eingerichtet = true;
    try { eingerichtet = await NC.existiert(Medien.BAUPLAN); } catch (e) { fehler(e); }
    if (!eingerichtet) S.sicht = 'einrichtung';
    else if (S.sicht === 'einrichtung') S.sicht = 'galerie';
    history.replaceState(null, '', '#' + S.sicht);
    if (S.sicht === 'aufraeumen') aufrStarten();
    zeichne();
    if (eingerichtet) Medien.vollAbgleich().then(() => { if (S.sicht === 'aufraeumen' && !S.aufr.verlauf.length) { aufrStarten(); zeichne(); } }).catch(fehler);
    geteiltAbholen().catch(fehler);
    gebeteAbholen();
    abgleichPlanen();
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  const k = kontoLesen();
  if (k) { NC.setze(k); starteMitKonto(); } else zeigeAnmeldung();
})();
