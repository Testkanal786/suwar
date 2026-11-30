'use strict';
// Suwar – Gästeseite. Die Liste der Dateien steckt im Link selbst (nach dem #), die Bilder kommen direkt aus der
// öffentlichen Nextcloud-Freigabe. Diese Seite schickt nichts an einen Server und braucht keine Anmeldung.
(async () => {
  const wurzel = document.getElementById('gast');
  // Inhalt ersetzen; leere Einträge (null, false) werden übersprungen, verschachtelte Listen geglättet.
  const fuelle = (el, ...kinder) => el.replaceChildren(...kinder.flat(Infinity).filter((k) => k != null && k !== false && k !== ''));
  const h = (tag, attrs, ...kinder) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kind of kinder.flat()) if (kind != null && kind !== false) el.append(kind.nodeType ? kind : document.createTextNode(String(kind)));
    return el;
  };
  // Symbole aus Lucide (js/symbole.js), wie in der App
  function svg(name, groesse = 20) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [k, v] of Object.entries({ width: groesse, height: groesse, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, v);
    s.innerHTML = window.SuwarSymbole[name] || '';
    return s;
  }
  const LADEN = 'laden';
  const fehlerZeigen = (text, link) => fuelle(wurzel, h('div', { class: 'leer' }, h('h2', null, 'Fotos nicht verfügbar'), text, link ? h('p', null, h('a', { href: link, rel: 'noopener' }, 'Zur Nextcloud-Freigabe')) : null));

  async function entpacken(s) {
    const roh = atob(s.slice(1).replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(roh, (c) => c.charCodeAt(0));
    if (s[0] === 'j') return JSON.parse(new TextDecoder().decode(bytes));
    const strom = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return JSON.parse(await new Response(strom).text());
  }
  let d;
  try { d = await entpacken(location.hash.slice(1)); } catch { fehlerZeigen('Dieser Link ist unvollständig. Bitte den ganzen Link noch einmal öffnen.'); return; }
  if (!d || !/^https?:\/\//.test(d.h) || !/^[A-Za-z0-9]+$/.test(d.t) || !Array.isArray(d.f)) { fehlerZeigen('Dieser Link ist ungültig.'); return; }
  const basis = d.h.replace(/\/+$/, '');
  const freigabe = `${basis}/s/${d.t}`;
  const vorschau = (name, px) => `${basis}/index.php/apps/files_sharing/publicpreview/${d.t}?file=${encodeURIComponent('/' + name)}&x=${px}&y=${px}&a=1`;
  const datei = (name) => `${freigabe}/download?path=${encodeURIComponent('/')}&files=${encodeURIComponent(name)}`;
  document.title = d.n || 'Geteilte Fotos';
  const fotos = d.f.filter((x) => !x[1]).length;
  const videos = d.f.length - fotos;

  /* Großansicht mit PhotoSwipe (lib/, MIT): Wischen, Zoomen, Runterziehen und Tipp ins Leere schließen, Aufzoomen aus der Kachel */
  const vorschauBilder = [];
  function gross(i) {
    const daten = d.f.map(([name, video], k) => {
      const t = vorschauBilder[k];
      const w = t && t.naturalWidth ? t.naturalWidth * 2.56 : 1600, hh = t && t.naturalHeight ? t.naturalHeight * 2.56 : 1200;
      return video ? { type: 'video', name, width: w, height: hh, msrc: vorschau(name, 800) }
        : { name, src: vorschau(name, 2048), msrc: vorschau(name, 800), width: Math.round(w), height: Math.round(hh) };
    });
    const pswp = new window.PhotoSwipe({
      dataSource: daten, index: i, bgOpacity: 1,
      showHideAnimationType: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'fade' : 'zoom',
      bgClickAction: 'close', tapAction: (punkt, e) => { const k = e.target.classList; if (k.contains('pswp__item') || k.contains('pswp__zoom-wrap')) pswp.close(); else pswp.element.classList.toggle('pswp--ui-visible'); }, imageClickAction: 'zoom-or-close', wheelToZoom: true,
      secondaryZoomLevel: (z) => z.fit * 2.5, maxZoomLevel: (z) => Math.max(z.fit * 5, 2),
      zoom: false, close: false, counter: false, arrowPrev: false, arrowNext: false, errorMsg: 'Bild nicht geladen',
    });
    pswp.addFilter('thumbEl', (el, data, k) => vorschauBilder[k] || el);
    pswp.on('contentLoad', (e) => {
      if (e.content.type !== 'video') return;
      e.preventDefault();
      const v = h('video', { src: datei(e.content.data.name), controls: true, playsinline: true, preload: 'metadata', poster: e.content.data.msrc });
      v.addEventListener('pointerdown', (ev) => { if (ev.offsetY > v.clientHeight - 64) ev.stopPropagation(); }); // Steuerleiste bedienbar
      e.content.element = h('div', { class: 'video-huelle' }, v);
      e.content.state = 'loaded'; e.content.onLoaded();
    });
    const titel = h('div', { class: 'ansicht-titel' });
    const laden = h('a', { class: 'rund', 'aria-label': 'Herunterladen', rel: 'noopener' }, svg(LADEN));
    pswp.on('uiRegister', () => pswp.ui.registerElement({ name: 'gast-kopf', appendTo: 'root', onInit: (el) => {
      el.classList.add('ansicht-kopf');
      fuelle(el, h('button', { class: 'rund', 'aria-label': 'Schließen', onclick: () => pswp.close() }, svg('zurueck')), titel, laden);
    } }));
    pswp.on('change', () => {
      const { name } = daten[pswp.currIndex];
      fuelle(titel, h('b', null, name), h('span', null, `${pswp.currIndex + 1} von ${d.f.length}`));
      laden.setAttribute('href', datei(name));
      for (const v of document.querySelectorAll('.pswp video')) if (!v.closest('.pswp__item[aria-hidden="false"]')) v.pause();
    });
    pswp.init();
    pswp.element.setAttribute('aria-label', 'Großansicht'); // PhotoSwipe setzt role=dialog ohne Namen
  }

  let fehlgeschlagen = 0;
  const mauer = h('div', { class: 'mauer' }, d.f.map(([name, video], i) => {
    const img = h('img', { src: vorschau(name, 800), alt: video ? `Video ${name}` : name, loading: 'lazy' });
    vorschauBilder[i] = img;
    img.addEventListener('error', () => { if (++fehlgeschlagen === Math.min(3, d.f.length)) fehlerZeigen('Die Freigabe ist abgelaufen, gelöscht oder durch ein Passwort geschützt.', freigabe); });
    return h('button', { 'aria-label': video ? `Video ${name} abspielen` : `${name} groß anzeigen`, onclick: () => gross(i) }, img, video ? h('span', { class: 'marke' }, svg('abspielen', 12), 'Video') : null);
  }));
  const anzahl = [fotos ? `${fotos} ${fotos === 1 ? 'Foto' : 'Fotos'}` : '', videos ? `${videos} ${videos === 1 ? 'Video' : 'Videos'}` : ''].filter(Boolean).join(' · ');
  fuelle(wurzel, 
    h('header', { class: 'g-kopf' },
      h('span', { class: 'klein' }, 'Geteilt über Suwar'),
      h('h1', null, d.n || 'Geteilte Fotos'),
      h('span', { class: 'klein' }, anzahl + (d.d ? ' · ' + new Date(d.d).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' }) : '')),
      h('a', { class: 'knopf haupt', href: `${freigabe}/download`, rel: 'noopener' }, svg(LADEN, 18), 'Alle herunterladen')),
    mauer,
    h('footer', { class: 'g-fuss' }, svg('standort', 16), 'Originalgröße · Standortdaten wurden vor dem Teilen entfernt'));
})();
