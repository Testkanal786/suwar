'use strict';
// Suwar – lebendiges Logo. Der Blick im Stern zeigt den Himmel zur Tageszeit:
// Nacht → Morgengrauen (Fajr) → Vormittag → Mittag (Dhuhr) → Nachmittag (Asr) → Abend (Maghrib) → Nacht (Isha).
// Der Stern selbst bleibt immer Suwar-Blau.
// Die Zeiten kommen wie in Indibat aus der Nextcloud-Aufgabenliste „Gebete“ (app.js lädt sie, gebeteSetzen()).
// Suwar rechnet keine Gebetszeiten selbst. Nur der Sonnenaufgang wird aus der Liste abgeleitet:
// Dhuhr liegt in der Mitte zwischen Sonnenaufgang und Maghrib, also Sonnenaufgang = Dhuhr − (Maghrib − Dhuhr).
// Sonne und Mond sind nie gleichzeitig zu sehen: Die Sonne geht hinter dem Berg unter,
// erst danach kommen Mond und Sterne – morgens umgekehrt.
// Die Zeitlogik läuft auch in Node (für Tests), die Zeichnung nur im Browser.
(function (global) {
  const BLAU = '#2B5291';
  const BERG = 'M35 65 L35 57.25 L44.75 49.25 L52.25 56.75 L56.3 52.7 L65 60.5 L65 65 Z';
  const STERNE = [[41, 41, 0.8], [47, 38, 0.6], [62, 52, 0.6], [60, 39, 0.5], [39, 49, 0.5]];
  const FARBEN = {
    nacht: { himmel: '#1B2540', sonne: '#F6A96B', berg: '#0C1426' },
    daemmerung: { himmel: '#5E5A8C', sonne: '#F6A96B', berg: '#1E2340' },
    morgen: { himmel: '#F4C7B5', sonne: '#EE8A45', berg: '#2E3B55' },
    tag: { himmel: '#E6ECF5', sonne: '#E8B04B', berg: '#214071' }, // = App-Symbol
    nachmittag: { himmel: '#EBD9B4', sonne: '#E8A33D', berg: '#2B3556' },
    abend: { himmel: '#F2A07B', sonne: '#F6D365', berg: '#3A2433' },
  };
  const GEBETE = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
  const MIN = 60000;
  const STUNDE = 60 * MIN;
  const klemme = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const weich = (x) => x * x * (3 - 2 * x);
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  /* ---------- Gebetszeiten aus Indibat ---------- */
  const SCHLUESSEL = 'suwar-gebete';
  let speicher = null;
  function gebete() {
    if (speicher) return speicher;
    try { speicher = JSON.parse(global.localStorage.getItem(SCHLUESSEL)); } catch { /* leer */ }
    if (!speicher || typeof speicher.tage !== 'object' || !speicher.tage) speicher = { quelle: null, stand: 0, tage: {} };
    return speicher;
  }
  const vollstaendig = (t) => !!t && GEBETE.every((k) => /^\d{1,2}:\d{2}$/.test(t[k] || ''));

  // Zeiten für den Kalendertag von ms. Fehlt der Tag in der Liste, gelten die Uhrzeiten des nächstgelegenen
  // Tags innerhalb einer Woche (sie ändern sich nur um ein bis zwei Minuten am Tag). Sonst null.
  function tagZeiten(ms, tage = gebete().tage) {
    const d = new Date(ms);
    let eintrag = null, von = null;
    for (let i = 0; i <= 7 && !eintrag; i++) {
      for (const s of i ? [-i, i] : [0]) {
        const k = ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + s));
        if (tage && vollstaendig(tage[k])) { eintrag = tage[k]; von = k; break; }
      }
    }
    if (!eintrag) return null;
    const um = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime(); };
    const z = Object.fromEntries(GEBETE.map((k) => [k, um(eintrag[k])]));
    if (z.isha < z.maghrib) z.isha += 24 * STUNDE; // Isha nach Mitternacht (Sommer)
    if (!(z.fajr < z.dhuhr && z.dhuhr < z.asr && z.asr < z.maghrib && z.maghrib < z.isha)) return null;
    z.aufgang = klemme(2 * z.dhuhr - z.maghrib, z.fajr + 20 * MIN, z.dhuhr - STUNDE);
    z.untergang = z.maghrib;
    z.tag = von;
    z.genau = von === ymd(d);
    return z;
  }

  // Farben im OKLab-Raum mischen: Übergänge bleiben gleich hell und werden nicht grau-matschig wie bei RGB-Mischung
  const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const srgb = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  function oklab(c) {
    const [r, g, b] = hex(c).map(lin);
    const [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b,
      0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  }
  function ausOklab([L, A, B]) {
    const [l, m, s] = [L + 0.3963377774 * A + 0.2158037573 * B, L - 0.1055613458 * A - 0.0638541728 * B, L - 0.0894841775 * A - 1.291485548 * B].map((x) => x ** 3);
    return '#' + [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((v) => Math.round(klemme(srgb(klemme(v))) * 255).toString(16).padStart(2, '0')).join('');
  }
  function mischen(a, b, t) {
    if (a === b || t <= 0) return a.toLowerCase();
    if (t >= 1) return b.toLowerCase();
    const x = oklab(a), y = oklab(b);
    return ausOklab(x.map((v, i) => v + (y[i] - v) * t));
  }

  // Bergkante: Höhe (y) des Berges an der Stelle x – die Sonne geht genau dahinter auf und unter
  const KANTE = [[35, 57.25], [44.75, 49.25], [52.25, 56.75], [56.3, 52.7], [65, 60.5]];
  function kante(x) {
    for (let i = 0; i < KANTE.length - 1; i++) {
      const [x0, y0] = KANTE[i], [x1, y1] = KANTE[i + 1];
      if (x <= x1) return y0 + (y1 - y0) * klemme((x - x0) / (x1 - x0));
    }
    return KANTE[KANTE.length - 1][1];
  }
  const SONNE_R = 3.6;

  // Alles, was das Logo zu einem Zeitpunkt zeigt. Ohne Zeiten: der Mittagshimmel wie im App-Symbol.
  function zustand(ms = Date.now(), tage) {
    const z = tagZeiten(ms, tage);
    if (!z) return { ...FARBEN.tag, sonneX: 50, sonneY: 42, sonneSicht: 1, nacht: 0, phase: null, zeiten: null };
    const { fajr, aufgang: a, dhuhr: m, asr, untergang: u, isha } = z;
    const marken = [
      [fajr, 'nacht'], [fajr + 0.55 * (a - fajr), 'daemmerung'], [a, 'morgen'], [a + 0.4 * (m - a), 'tag'],
      [asr, 'tag'], [asr + 0.5 * (u - asr), 'nachmittag'], [u - 0.15 * (u - asr), 'abend'], [u, 'abend'],
      [u + 0.45 * (isha - u), 'daemmerung'], [isha, 'nacht'],
    ];
    let farben = FARBEN.nacht;
    for (let i = 0; i < marken.length - 1; i++) {
      const [t0, f0] = marken[i], [t1, f1] = marken[i + 1];
      if (ms >= t0 && ms < t1) {
        const t = weich(klemme((ms - t0) / (t1 - t0)));
        farben = { himmel: mischen(FARBEN[f0].himmel, FARBEN[f1].himmel, t), sonne: mischen(FARBEN[f0].sonne, FARBEN[f1].sonne, t), berg: mischen(FARBEN[f0].berg, FARBEN[f1].berg, t) };
        break;
      }
    }
    // Sonne: Bogen von links (Aufgang) nach rechts (Maghrib), mittags oben. Zu Aufgang und Maghrib steht sie
    // genau hinter der Bergkante; davor und danach sinkt sie weiter ab. Der Berg verdeckt sie – kein Ausblenden.
    const p = (ms - a) / (u - a);
    const sonneX = 39 + 22 * klemme(p, -0.1, 1.1);
    const horizont = kante(sonneX) + SONNE_R;
    const tief = Math.min(Math.abs(ms - a), Math.abs(ms - u)) / MIN; // Minuten vor Aufgang / nach Untergang
    const sonneY = p >= 0 && p <= 1 ? horizont - (horizont - 42) * Math.sin(Math.PI * p) : Math.min(horizont + 0.25 * tief, 72);
    const sonneSicht = klemme((horizont - sonneY) / (2 * SONNE_R)); // Anteil über der Bergkante
    // Mond und Sterne: erst, wenn die Sonne weg ist (frühestens 8 min nach Maghrib), voll zu Isha;
    // morgens ab Fajr verblassend, weg spätestens 8 min bevor die Sonne auftaucht
    const abendAb = Math.max(u + 8 * MIN, u + 0.55 * (isha - u)), abendVoll = Math.max(isha, abendAb + MIN);
    const morgenBis = Math.max(fajr + MIN, Math.min(fajr + 0.5 * (a - fajr), a - 8 * MIN));
    let nacht;
    if (ms < fajr || ms >= abendVoll) nacht = 1;
    else if (ms < a) nacht = 1 - weich(klemme((ms - fajr) / (morgenBis - fajr)));
    else if (ms > u) nacht = weich(klemme((ms - abendAb) / (abendVoll - abendAb)));
    else nacht = 0;
    nacht *= 1 - sonneSicht;
    const phase = ms < fajr || ms >= isha ? 'Nacht · Isha' : ms < a ? 'Morgengrauen · Fajr' : ms < m ? 'Vormittag'
      : ms < asr ? 'Mittag · Dhuhr' : ms < u ? 'Nachmittag · Asr' : 'Abend · Maghrib';
    return { ...farben, sonneX, sonneY, sonneSicht, nacht, phase, zeiten: z };
  }

  // Für das Abspielen: liefert zu einem Fortschritt 0…1 die Uhrzeit, so dass sich das Bild gleichmäßig verändert.
  // Dazu den Tag in 4-Minuten-Schritten abtasten und die sichtbare Veränderung je Schritt aufsummieren.
  function zeitweg(von, schritte = 360) {
    const merkmal = (z) => [...oklab(z.himmel), ...oklab(z.berg), z.sonneSicht * z.sonneX / 20, z.sonneSicht * z.sonneY / 20, z.sonneSicht, z.nacht].map((v, i) => (i < 6 ? v * 3 : v));
    const summe = [0];
    let alt = merkmal(zustand(von));
    for (let i = 1; i <= schritte; i++) {
      const neu = merkmal(zustand(von + (i / schritte) * 24 * STUNDE));
      summe.push(summe[i - 1] + Math.hypot(...neu.map((v, k) => v - alt[k])) + 0.004); // + Grundtempo, damit nichts stehen bleibt
      alt = neu;
    }
    const gesamt = summe[schritte];
    return (x) => {
      const ziel = x * gesamt;
      let lo = 0, hi = schritte;
      while (hi - lo > 1) { const mitte = (lo + hi) >> 1; if (summe[mitte] < ziel) lo = mitte; else hi = mitte; }
      const t = (ziel - summe[lo]) / ((summe[hi] - summe[lo]) || 1);
      return von + ((lo + klemme(t)) / schritte) * 24 * STUNDE;
    };
  }

  /* ---------- Zeichnung (nur im Browser) ---------- */
  const ruhig = () => !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
  let zaehler = 0;
  const lebende = new Set();

  function svgText(n, { groesse, kachel, schmuck, funkeln }) {
    // Funkeln: sanft über die Deckkraft, jeder Stern mit eigener Dauer und Versatz – nie alle im Gleichtakt
    const blink = (r, i) => funkeln ? `<animate attributeName="opacity" values="1;0.35;1" keyTimes="0;0.5;1" calcMode="spline" keySplines="0.45 0 0.55 1;0.45 0 0.55 1" dur="${(2.6 + i * 0.7).toFixed(1)}s" begin="-${(i * 0.9).toFixed(1)}s" repeatCount="indefinite"/>` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${kachel ? '0 0 100 100' : '13.5 13.5 73 73'}" width="${groesse}" height="${groesse}" ${schmuck ? 'aria-hidden="true"' : 'role="img" aria-label="Suwar"'}>`
      + (kachel ? '<rect x="1.25" y="1.25" width="97.5" height="97.5" rx="22.5" fill="#FFFFFF" stroke="#D9D9D4" stroke-width="2.5"/>' : '')
      + `<g fill="${BLAU}"><rect x="25" y="25" width="50" height="50" rx="4"/><rect x="25" y="25" width="50" height="50" rx="4" transform="rotate(45 50 50)"/></g>`
      + `<clipPath id="suwar-blick-${n}"><circle cx="50" cy="50" r="15"/></clipPath>`
      + `<mask id="suwar-mond-${n}"><circle cx="56" cy="44" r="4.2" fill="#fff"/><circle cx="58" cy="42.6" r="3.61" fill="#000"/></mask>`
      + `<g clip-path="url(#suwar-blick-${n})"><rect data-r="himmel" x="35" y="35" width="30" height="30"/>`
      + `<g data-r="nacht">${STERNE.map(([x, y, r], i) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#F5EFE3">${blink(r, i)}</circle>`).join('')}`
      + `<g data-r="mond"><circle cx="56" cy="44" r="4.2" fill="#F5EFE3" mask="url(#suwar-mond-${n})"/></g></g>`
      + `<circle data-r="sonne" cx="50" cy="42" r="${SONNE_R}"/><path data-r="berg" d="${BERG}"/></g></svg>`;
  }
  const teile = (el) => Object.fromEntries(['himmel', 'berg', 'sonne', 'nacht', 'mond'].map((k) => [k, el.querySelector(`[data-r="${k}"]`)]));

  function anwenden(r, z) {
    r.himmel.setAttribute('fill', z.himmel);
    r.berg.setAttribute('fill', z.berg);
    r.sonne.setAttribute('fill', z.sonne);
    r.sonne.setAttribute('cx', z.sonneX.toFixed(2));
    r.sonne.setAttribute('cy', z.sonneY.toFixed(2));
    r.nacht.setAttribute('opacity', z.nacht.toFixed(3));
    // Der Mond steigt mit der Nacht hinter dem Berg auf und sinkt morgens wieder ab
    r.mond.setAttribute('transform', `translate(${((1 - z.nacht) * 3).toFixed(2)} ${((1 - z.nacht) * 12).toFixed(2)})`);
  }

  // Ein Logo erstellen. groesse in Pixeln; kachel = mit weißer Kachel wie das App-Symbol; schmuck = für Vorlesehilfen ausblenden
  function erstellen({ groesse = 32, kachel = false, schmuck = false } = {}) {
    const n = ++zaehler;
    const doc = new global.DOMParser().parseFromString(svgText(n, { groesse, kachel, schmuck, funkeln: !ruhig() }), 'image/svg+xml');
    const el = global.document.importNode(doc.documentElement, true);
    const r = teile(el);
    let spielt = null, zuletzt = null;
    const logo = {
      el,
      zeichne(ms = Date.now()) {
        const z = zustand(ms);
        anwenden(r, z);
        zuletzt = ms;
        if (!schmuck) el.setAttribute('aria-label', z.phase ? `Suwar – Himmel jetzt: ${z.phase}` : 'Suwar');
        return z;
      },
      // Einen ganzen Tag ablaufen lassen (von jetzt bis jetzt), danach wieder die echte Tageszeit
      // Die Uhrzeit läuft nicht gleichmäßig: Ruhige Stunden (tiefe Nacht, heller Mittag) werden übersprungen,
      // Morgen- und Abenddämmerung bekommen Zeit. So sieht man jede Veränderung, ohne dass es ruckt.
      abspielen(dauer = 7000) {
        if (ruhig() || spielt || !zustand().zeiten) return;
        const jetzt = Date.now(), weg = zeitweg(jetzt);
        const start = performance.now();
        const schritt = (t) => {
          const x = klemme((t - start) / dauer);
          anwenden(r, zustand(weg(-(Math.cos(Math.PI * x) - 1) / 2)));
          if (x < 1 && el.isConnected) spielt = requestAnimationFrame(schritt);
          else { spielt = null; logo.zeichne(); }
        };
        spielt = requestAnimationFrame(schritt);
      },
    };
    // Kehrt man nach längerer Zeit in die App zurück, springt der Himmel nicht, sondern läuft kurz zur jetzigen Zeit
    logo.nachziehen = () => {
      const jetzt = Date.now(), von = zuletzt;
      if (spielt || ruhig() || von === null || jetzt - von < 5 * MIN || jetzt - von > 24 * STUNDE || !el.isConnected) { if (!spielt) logo.zeichne(jetzt); return; }
      const spanne = (jetzt - von) / (24 * STUNDE);
      const dauer = 600 + 900 * Math.min(1, spanne * 4), start = performance.now();
      const schritt = (t) => {
        const x = klemme((t - start) / dauer);
        anwenden(r, zustand(von + (jetzt - von) * (1 - (1 - x) ** 3))); // Ausrollen wie --kurve-standard
        if (x < 1 && el.isConnected) spielt = requestAnimationFrame(schritt);
        else { spielt = null; logo.zeichne(jetzt); }
      };
      spielt = requestAnimationFrame(schritt);
    };
    logo.zeichne();
    lebende.add(logo);
    return logo;
  }

  // Browser-Tab: dasselbe Logo als Favicon (nur der Stern)
  function favicon() {
    const doc = new global.DOMParser().parseFromString(svgText(++zaehler, { groesse: 64, kachel: false, schmuck: true, funkeln: false }), 'image/svg+xml');
    const el = doc.documentElement;
    anwenden(teile(el), zustand());
    let link = global.document.querySelector('link[rel="icon"][type="image/svg+xml"]');
    if (!link) { link = global.document.createElement('link'); link.rel = 'icon'; link.type = 'image/svg+xml'; global.document.head.append(link); }
    link.href = 'data:image/svg+xml,' + encodeURIComponent(new global.XMLSerializer().serializeToString(el));
  }

  function alleNeu() {
    if (!global.document) return;
    for (const l of lebende) if (!l.el.isConnected) lebende.delete(l); else l.nachziehen();
    favicon();
  }

  // Gebetszeiten übernehmen (null = löschen). Behalten werden 10 Tage zurück bis 60 Tage voraus.
  function gebeteSetzen(tage, quelle = 'Indibat') {
    if (!tage) {
      speicher = { quelle: null, stand: 0, tage: {} };
      try { global.localStorage.removeItem(SCHLUESSEL); } catch { /* egal */ }
      alleNeu();
      return;
    }
    const heute = Date.now(), neu = {};
    for (const [k, v] of Object.entries({ ...gebete().tage, ...tage })) {
      const t = Date.parse(k + 'T12:00:00');
      if (vollstaendig(v) && t > heute - 10 * 24 * STUNDE && t < heute + 60 * 24 * STUNDE) neu[k] = v;
    }
    speicher = { quelle, stand: heute, tage: neu };
    try { global.localStorage.setItem(SCHLUESSEL, JSON.stringify(speicher)); } catch { /* egal */ }
    alleNeu();
  }

  if (global.document) {
    favicon();
    setInterval(() => { if (global.document.visibilityState !== 'hidden') alleNeu(); }, 60000);
    global.document.addEventListener('visibilitychange', () => { if (global.document.visibilityState === 'visible') alleNeu(); });
  }

  global.SuwarLogo = { erstellen, zustand, zeitweg, tagZeiten, gebete, gebeteSetzen, FARBEN };
})(typeof window !== 'undefined' ? window : globalThis);
