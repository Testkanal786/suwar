# Gesten, Handygrößen und Barrierefreiheit – gegen die Nextcloud-Attrappe, wie e2e.py.
# Prüft auf echten Handygrößen (360 × 800 und 412 × 800, Touch): Überlauf von Knöpfen und axe-core
# (bypass_csp nur im Test, damit axe-core eingeschleust werden darf).
# Dazu Gesten mit echten Touch-Ereignissen: Galerie-Zoom mit zwei Fingern, Großansicht (Runterwischen schließt und
# Galerie steht beim Foto, Hochwischen zeigt Infos, kurzes Ziehen federt zurück, Tipp ins Leere schließt),
# Blätter (kurzes Ziehen federt zurück, Runterziehen schließt) und am Laptop Strg + Mausrad.
# Aufruf: python3 test/gesten.py
import os, shutil, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright, expect

HIER = os.path.dirname(os.path.abspath(__file__))
WURZEL = os.path.dirname(HIER)
saat = tempfile.mkdtemp()
shutil.copytree(os.path.join(HIER, 'daten', 'seed'), os.path.join(saat, 'seed'))
mock = subprocess.Popen(['node', os.path.join(HIER, 'mock-nextcloud.js'), '8092', os.path.join(saat, 'seed')], stdout=subprocess.DEVNULL)
web = subprocess.Popen([sys.executable, '-m', 'http.server', '8082', '-d', WURZEL], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.2)
fehler, axe_funde = [], []

def schritt(t): print('•', t, flush=True)

def anmelden(seite):
    seite.goto('http://localhost:8082/')
    seite.fill('input[type=url]', 'http://localhost:8092')
    seite.fill('input[autocomplete=username]', 'elias')
    seite.fill('input[type=password]', 'test-app-passwort')
    seite.click('button[type=submit]')
    seite.wait_for_selector('button:has-text("Einrichten"), .kachel img.da', timeout=20000)
    if seite.get_by_role('button', name='Einrichten').count():
        seite.get_by_role('button', name='Einrichten').click()
        seite.wait_for_selector('text=Fertig.', timeout=20000)
        seite.get_by_role('button', name='Zur Galerie').click()
    seite.wait_for_selector('.kachel img.da', timeout=20000)
    seite.wait_for_timeout(400)

class Finger:
    """Echte Touch-Ereignisse über das Chrome-Protokoll (Playwright selbst kann nur tippen)."""
    def __init__(self, seite):
        self.s = seite
        self.cdp = seite.context.new_cdp_session(seite)
    def _senden(self, art, punkte):
        self.cdp.send('Input.dispatchTouchEvent', {'type': art, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(punkte)]})
    def ziehen(self, x, y, dx, dy, schritte=12, pause=16):
        self._senden('touchStart', [(x, y)])
        for k in range(1, schritte + 1):
            self._senden('touchMove', [(x + dx * k / schritte, y + dy * k / schritte)]); self.s.wait_for_timeout(pause)
        self._senden('touchEnd', [])
    def spreizen(self, x, y, von, bis, schritte=10):
        self._senden('touchStart', [(x - von, y), (x + von, y)])
        for k in range(1, schritte + 1):
            d = von + (bis - von) * k / schritte
            self._senden('touchMove', [(x - d, y), (x + d, y)]); self.s.wait_for_timeout(16)
        self._senden('touchEnd', [])
    def tippen(self, x, y):
        self._senden('touchStart', [(x, y)]); self.s.wait_for_timeout(40); self._senden('touchEnd', [])

def ueberlauf(seite, wo):
    funde = seite.evaluate("""() => [...document.querySelectorAll('button, a.knopf, .chip, input, select')].filter((e) => {
        const r = e.getBoundingClientRect(); if (!r.width || getComputedStyle(e).visibility === 'hidden') return false;
        const seitlich = e.closest('.chips');  // Chip-Leisten scrollen absichtlich seitlich
        return e.scrollWidth > e.clientWidth + 1 || (!seitlich && (r.right > innerWidth + 1 || r.left < -1));
      }).map((e) => (e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 40))""")
    assert not funde, f'Überlauf in {wo}: {funde}'
    assert seite.evaluate('document.documentElement.scrollWidth <= innerWidth'), f'Seite scrollt seitlich in {wo}'

def axe(seite, wo):
    seite.add_script_tag(path=os.path.join(HIER, 'vendor', 'axe.min.js'))
    erg = seite.evaluate("async () => (await axe.run(document, { resultTypes: ['violations'] })).violations.map((v) => ({ id: v.id, wirkung: v.impact, n: v.nodes.length, ziel: v.nodes[0].target.join(' ') }))")
    for v in erg:
        if v['wirkung'] in ('serious', 'critical'): axe_funde.append(f"{wo}: {v['id']} ({v['wirkung']}, {v['n']}×, z. B. {v['ziel']})")

spalten = lambda s: s.evaluate("getComputedStyle(document.querySelector('.raster')).gridTemplateColumns.split(' ').length")

try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path='/usr/bin/google-chrome')
        for breite, schema in ((360, 'light'), (412, 'dark')):
            schritt(f'Handy {breite} × 800 ({"hell" if schema == "light" else "dunkel"}): Überlauf und Barrierefreiheit')
            ctx = b.new_context(viewport={'width': breite, 'height': 800}, device_scale_factor=2, has_touch=True, is_mobile=True, bypass_csp=True, color_scheme=schema)
            seite = ctx.new_page()
            seite.on('pageerror', lambda e: fehler.append(str(e)))
            seite.goto('http://localhost:8082/')
            seite.wait_for_selector('input[type=url]')
            ueberlauf(seite, 'Anmeldung'); axe(seite, 'Anmeldung')
            anmelden(seite)
            ueberlauf(seite, 'Galerie'); axe(seite, 'Galerie')
            seite.get_by_role('button', name='Filter').tap(); seite.wait_for_timeout(500)
            ueberlauf(seite, 'Filter-Blatt'); axe(seite, 'Filter-Blatt')
            seite.locator('.blatt').get_by_role('button', name='Schließen').tap()
            expect(seite.locator('.blatt')).to_have_count(0, timeout=3000)
            seite.get_by_role('button', name='Personen', exact=True).tap(); seite.wait_for_timeout(500)
            ueberlauf(seite, 'Personen-Blatt'); axe(seite, 'Personen-Blatt')
            seite.locator('.blatt').get_by_role('button', name='Schließen').tap()
            expect(seite.locator('.blatt')).to_have_count(0, timeout=3000)
            seite.locator('.kachel').first.tap(); seite.wait_for_timeout(900)
            ueberlauf(seite, 'Großansicht'); axe(seite, 'Großansicht')
            seite.locator('.pswp').get_by_role('button', name='Schließen').tap()
            expect(seite.locator('.pswp')).to_have_count(0, timeout=3000)
            seite.get_by_role('button', name='Einstellungen').tap(); seite.wait_for_timeout(600)
            ueberlauf(seite, 'Einstellungen'); axe(seite, 'Einstellungen')
            for zeile in ('Kategorien', 'Eigene Orte', 'Quellordner'):
                seite.locator('.eintrag', has_text=zeile).tap(); seite.wait_for_timeout(500)
                ueberlauf(seite, f'Blatt {zeile}'); axe(seite, f'Blatt {zeile}')
                seite.locator('.blatt').get_by_role('button', name='Schließen').tap()
                expect(seite.locator('.blatt')).to_have_count(0, timeout=3000)
            seite.locator('.kopf').get_by_role('button', name='Zurück').tap(); seite.wait_for_timeout(500)
            seite.locator('.leiste').get_by_role('button', name='Aufräumen').tap(); seite.wait_for_timeout(800)
            ueberlauf(seite, 'Aufräumen'); axe(seite, 'Aufräumen')
            ctx.close()

        ctx = b.new_context(viewport={'width': 390, 'height': 520}, device_scale_factor=2, has_touch=True, is_mobile=True, bypass_csp=True)
        seite = ctx.new_page()
        seite.on('pageerror', lambda e: fehler.append(str(e)))
        anmelden(seite)
        finger = Finger(seite)

        schritt('Galerie: zwei Finger ändern die Kachelgröße, nicht die Seite')
        assert spalten(seite) == 4, spalten(seite)
        k = seite.locator('.kachel').first.bounding_box()
        mitte_y = k['y'] + k['height'] / 2
        finger.spreizen(195, mitte_y, 30, 150)
        seite.wait_for_timeout(500)
        assert spalten(seite) < 4, f'Spreizen: {spalten(seite)} Spalten'
        assert seite.evaluate('visualViewport.scale') == 1, 'Seite wurde gezoomt'
        for _ in range(4):
            if spalten(seite) <= 2: break
            finger.spreizen(195, mitte_y, 30, 150); seite.wait_for_timeout(400)
        assert spalten(seite) == 2, spalten(seite)
        seite.reload(); seite.wait_for_selector('.kachel img.da', timeout=20000)
        assert spalten(seite) == 2, 'Spaltenzahl nicht gemerkt'

        schritt('Großansicht: Runterwischen schließt, Galerie steht beim Foto')
        assert seite.evaluate('document.documentElement.scrollHeight > innerHeight'), 'Seite zu kurz für den Test'
        seite.locator('.kachel').first.tap(); seite.wait_for_timeout(900)
        for _ in range(2): finger.ziehen(330, 260, -260, 0); seite.wait_for_timeout(700)
        titel = seite.inner_text('.ansicht-titel')
        assert '3 von 3' in titel, titel
        seite.evaluate('window.scrollTo(0, 0)')  # Galerie absichtlich verschoben
        finger.ziehen(195, 220, 0, 240)
        expect(seite.locator('.pswp')).to_have_count(0, timeout=3000)
        assert seite.evaluate('scrollY') > 0, 'Galerie steht noch oben'
        r = seite.locator('.kachel').nth(2).bounding_box()
        assert 0 <= r['y'] and r['y'] + r['height'] <= 520, f'Foto nicht im Blick: {r}'

        schritt('Großansicht: Hochwischen zeigt Infos, kurzes Ziehen federt zurück, Tipp ins Leere schließt')
        seite.locator('.kachel').first.tap(); seite.wait_for_timeout(900)
        finger.ziehen(195, 330, 0, -160)
        expect(seite.locator('.pswp .info.offen')).to_have_count(1, timeout=2000)
        seite.keyboard.press('i'); seite.wait_for_timeout(400)
        finger.ziehen(195, 260, 0, 36, schritte=4, pause=60)
        seite.wait_for_timeout(700)
        expect(seite.locator('.pswp')).to_have_count(1)
        bild = seite.locator('.pswp__item[aria-hidden="false"] img.pswp__img').last.bounding_box()
        kopf = seite.locator('.pswp .ansicht-kopf').bounding_box()
        oben = kopf['y'] + kopf['height']
        assert bild['y'] - oben > 20, f'kein freier Bereich über dem Bild: {bild}, Kopf bis {oben}'
        finger.tippen(195, (oben + bild['y']) / 2)
        expect(seite.locator('.pswp')).to_have_count(0, timeout=3000)

        schritt('Großansicht: Tipp aufs Bild blendet die Leisten aus, nicht zu')
        seite.locator('.kachel').first.tap(); seite.wait_for_timeout(900)
        bild = seite.locator('.pswp__item[aria-hidden="false"] img.pswp__img').last.bounding_box()
        finger.tippen(bild['x'] + bild['width'] / 2, bild['y'] + bild['height'] / 2)
        seite.wait_for_timeout(500)
        expect(seite.locator('.pswp')).to_have_count(1)
        assert not seite.evaluate("document.querySelector('.pswp').classList.contains('pswp--ui-visible')"), 'Leisten noch sichtbar'
        seite.keyboard.press('Escape')
        expect(seite.locator('.pswp')).to_have_count(0, timeout=3000)

        schritt('Blatt: kurzes Ziehen federt zurück, Runterziehen am Kopf schließt')
        seite.get_by_role('button', name='Filter').tap(); seite.wait_for_timeout(600)
        kopf = seite.locator('.blatt-kopf h2').bounding_box()
        finger.ziehen(kopf['x'] + 10, kopf['y'] + 8, 0, 36, schritte=4, pause=60)
        seite.wait_for_timeout(700)
        expect(seite.locator('.blatt')).to_have_count(1)
        versatz = seite.evaluate("new DOMMatrix(getComputedStyle(document.querySelector('.blatt')).transform).m42")
        assert abs(versatz) < 2, f'Blatt nicht zurückgefedert: {versatz}'
        finger.ziehen(kopf['x'] + 10, kopf['y'] + 8, 0, 400)
        expect(seite.locator('.blatt')).to_have_count(0, timeout=3000)
        ctx.close()

        schritt('PC 1440 × 900: Seitenleiste, Überlauf, Barrierefreiheit, Fotos hineinziehen lädt hoch')
        for schema in ('light', 'dark'):
            ctx = b.new_context(viewport={'width': 1440, 'height': 900}, color_scheme=schema, bypass_csp=True)
            seite = ctx.new_page()
            seite.on('pageerror', lambda e: fehler.append(str(e)))
            anmelden(seite)
            nav = seite.locator('nav.leiste').bounding_box()
            assert nav['x'] == 0 and nav['width'] == 240 and nav['height'] == 900, f'Seitenleiste: {nav}'
            assert seite.locator('.suche .konto-knopf').is_hidden()
            ueberlauf(seite, f'PC Galerie {schema}'); axe(seite, f'PC Galerie {schema}')
            seite.locator('nav.leiste').get_by_role('button', name='Einstellungen').click(); seite.wait_for_timeout(500)
            ueberlauf(seite, f'PC Einstellungen {schema}'); axe(seite, f'PC Einstellungen {schema}')
            seite.locator('nav.leiste').get_by_role('button', name='Aufräumen').click(); seite.wait_for_timeout(600)
            ueberlauf(seite, f'PC Aufräumen {schema}'); axe(seite, f'PC Aufräumen {schema}')
            if schema == 'light':
                seite.locator('nav.leiste').get_by_role('button', name='Galerie').click(); seite.wait_for_timeout(500)
                vorher = seite.locator('.kachel').count()
                seite.evaluate('''() => {
                  const dt = new DataTransfer();
                  const b64 = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
                  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
                  dt.items.add(new File([bytes], 'abgelegt.jpg', { type: 'image/jpeg' }));
                  for (const t of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true }));
                }''')
                expect(seite.locator('.toast')).to_contain_text('Hochgeladen', timeout=10000)
                expect(seite.locator('.ablage')).to_have_count(0, timeout=3000)
            ctx.close()

        schritt('Laptop: Strg + Mausrad ändert die Kachelgröße')
        ctx = b.new_context(viewport={'width': 1280, 'height': 800})
        seite = ctx.new_page()
        seite.on('pageerror', lambda e: fehler.append(str(e)))
        anmelden(seite)
        vorher = spalten(seite)
        seite.mouse.move(400, 300)
        seite.keyboard.down('Control')
        for _ in range(3): seite.mouse.wheel(0, -40)
        seite.keyboard.up('Control')
        seite.wait_for_timeout(400)
        assert spalten(seite) == vorher - 1, (vorher, spalten(seite))
        assert seite.evaluate('visualViewport.scale') == 1
        b.close()
finally:
    mock.terminate(); web.terminate(); shutil.rmtree(saat, ignore_errors=True)

if axe_funde: print('Barrierefreiheit (axe-core, schwer/kritisch):\n  ' + '\n  '.join(dict.fromkeys(axe_funde)))
assert not fehler, fehler
assert not axe_funde, 'axe-core meldet schwere Fehler'
print('GESTEN OK')
