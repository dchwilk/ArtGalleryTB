const { test, expect } = require('@playwright/test');
const createServer = require('./server.cjs');
let server;
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90"><rect width="120" height="90" fill="tan"/></svg>';
const aicWork = (id, title) => ({ id, title, artist_display: 'Artist', image_id: 'img' + id, classification_title: 'Painting', is_public_domain: true });

test.beforeAll(async () => {
  server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
});
test.afterAll(async () => {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript(require('./test-sources.cjs'));
  await page.route('https://**/*', route => route.abort());
  await page.route('https://www.artic.edu/iiif/**', route => route.fulfill({ contentType: 'image/svg+xml', body: svg }));
  await page.route('https://api.nga.gov/iiif/**', route => route.fulfill({ contentType: 'image/svg+xml', body: svg }));
});
const url = (hash = '') => 'http://127.0.0.1:' + server.address().port + '/' + hash;

for (const [locale, expected, save] of [
  ['fr-FR', 'fr', 'Enregistrer'], ['es-ES', 'es', 'Guardar'], ['it-IT', 'it', 'Salva'],
  ['pl-PL', 'pl', 'Zapisz'], ['en-GB', 'en', 'Save'], ['de-AT', 'de', 'Speichern'], ['ja-JP', 'en', 'Save']
]) {
  test('device language ' + locale + ' selects ' + expected, async ({ browser }) => {
    const context = await browser.newContext({ locale });
    const page = await context.newPage();
    await page.addInitScript(require('./test-sources.cjs'));
    await page.route('https://**/*', route => route.abort());
    await page.goto(url());
    await expect(page.locator('html')).toHaveAttribute('lang', expected);
    await expect(page.locator('#applySettingsButton')).toHaveText(save);
    await context.close();
  });
}

test('the language setting overrides the device language, persists and re-renders texts', async ({ page }) => {
  await page.route('https://api.artic.edu/**', route => route.fulfill({ json: { data: [aicWork(1, 'Work one')] } }));
  await page.goto(url());
  await expect(page.locator('#loadingInfo')).toBeHidden();
  await page.evaluate(() => { toggleMenu(); switchTab('settings'); });
  await page.locator('[data-language="it"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'it');
  await expect(page.locator('#applySettingsButton')).toHaveText('Salva');
  await expect(page.locator('#colorLabel')).toHaveText('Guscio d’uovo');
  await expect(page.locator('[data-language="it"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#infoBox')).toContainText('Fonte:');
  await page.reload();
  await expect(page.locator('#applySettingsButton')).toHaveText('Salva');
  await page.evaluate(() => setLanguagePreference('auto'));
  await expect(page.locator('#applySettingsButton')).toHaveText('Speichern');
});

test('information before the first image explains loading, failures and progress', async ({ page }) => {
  let release;
  await page.route('https://api.artic.edu/**', route => { release = route; });
  await page.goto(url());
  await page.keyboard.down('ArrowUp'); await page.keyboard.up('ArrowUp');
  await expect(page.locator('#infoBox')).toBeVisible();
  await expect(page.locator('#infoBox')).toContainText('Lade Kunstwerke');
  await expect(page.locator('#infoBox')).toContainText('Art Institute of Chicago');
  await expect(page.locator('#infoBox')).toContainText('lädt');
  await expect.poll(() => Boolean(release)).toBe(true);
  await release.fulfill({ status: 503, body: 'down' });
  await expect(page.locator('#infoBox')).toContainText('HTTP-Fehler 503');
  await expect(page.locator('#loadingText')).toContainText('Keine passenden Werke geladen');
});

test('artwork information shows the progress only until the collection is complete', async ({ page }) => {
  const pages = [];
  await page.route('https://api.artic.edu/**', route => {
    const number = new URL(route.request().url()).searchParams.get('page');
    if (number === '1') return route.fulfill({ json: { data: Array.from({ length: 40 }, (_, i) => aicWork(i + 1, 'Work ' + i)) } });
    pages.push(route);
  });
  await page.goto(url());
  await expect(page.locator('#loadingInfo')).toBeHidden();
  await page.evaluate(() => toggleInfo());
  await expect(page.locator('#infoBox .loading-progress')).toContainText('bisher 40');
  await expect.poll(() => pages.length).toBe(1);
  await pages[0].fulfill({ json: { data: [] } });
  await expect(page.locator('#infoBox .loading-progress')).toHaveCount(0);
});

test('the spinner never stays over a displayed image when later images fail', async ({ page }) => {
  let later;
  await page.route('https://api.artic.edu/**', route => {
    const number = new URL(route.request().url()).searchParams.get('page');
    if (number === '1') return route.fulfill({ json: { data: Array.from({ length: 40 }, (_, i) => aicWork(i + 1, 'Work ' + i)) } });
    later = route;
  });
  await page.goto(url());
  await expect(page.locator('#loadingInfo')).toBeHidden();
  await expect.poll(() => Boolean(later)).toBe(true);
  // Every other loaded image is broken while more works are still on their way.
  await page.evaluate(() => {
    clearTimeout(interval);
    const current = randomizedOrder[currentIndex];
    artworks.forEach((work, index) => { if (index !== current) failedImages.add(index); });
    failedImages.add(current);
    showArtwork();
  });
  await expect(page.locator('#loadingInfo')).toBeHidden();
  await expect(page.locator('#frame')).toBeVisible();
  await later.fulfill({ json: { data: [aicWork(100, 'Fresh work')] } });
  await expect(page.locator('#art')).toHaveAttribute('src', /img100/);
  await expect(page.locator('#loadingInfo')).toBeHidden();
});

test('the watchdog removes a leftover spinner once an image is shown', async ({ page }) => {
  await page.route('https://api.artic.edu/**', route => route.fulfill({ json: { data: [aicWork(1, 'Only work')] } }));
  await page.goto(url());
  await expect(page.locator('#loadingInfo')).toBeHidden();
  await page.evaluate(() => {
    // Simulate a race that leaves the overlay visible.
    loadingInfo.style.display = 'flex'; loadingInfo.classList.add('is-loading'); loadingBusy = true;
  });
  await expect(page.locator('#loadingInfo')).toBeHidden({ timeout: 3000 });
});

test('the old untouched default (Chicago + SMK) moves to the robust default; own choices stay', async ({ page }) => {
  await page.goto(url('#fresh'));
  await page.evaluate(() => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ version: 1, filterSchema: 2,
    checkboxes: { sourceAIC: true, sourceSMK: true, sourceMET: false, sourceNGA: false, sourceRijks: false } })));
  await page.reload();
  expect(await page.evaluate(() => getSelectedSources())).toEqual(['rijks', 'nga']);
  await page.evaluate(() => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ version: 1, filterSchema: 2,
    checkboxes: { sourceAIC: true, sourceSMK: true, sourceMET: true, sourceNGA: false, sourceRijks: false } })));
  await page.reload();
  expect(await page.evaluate(() => getSelectedSources())).toEqual(['aic', 'met']);
  await page.evaluate(() => localStorage.setItem(SETTINGS_KEY, JSON.stringify({ version: 1, filterSchema: 3,
    checkboxes: { sourceSMK: true, sourceCleveland: true, sourceAIC: false, sourceNGA: false, sourceRijks: false } })));
  await page.reload();
  expect(await page.evaluate(() => getSelectedSources())).toEqual(['rijks', 'nga']);
});

test('disabled museums are neither offered nor requested', async ({ page }) => {
  const requested = [];
  page.on('request', request => requested.push(request.url()));
  await page.goto(url('#fresh'));
  await expect(page.locator('#loadingInfo')).toBeHidden();
  for (const id of ['sourceSMK', 'sourceCleveland', 'sourceKarlsruhe']) await expect(page.locator('#' + id)).toHaveCount(0);
  expect(requested.filter(u => /smk\.dk|clevelandart|bsz-bw/.test(u))).toEqual([]);
});

test('every language has every key of the German interface', async ({ page }) => {
  await page.goto(url());
  const missing = await page.evaluate(() => {
    const keys = Object.keys(TRANSLATIONS.de);
    const used = Array.from(document.querySelectorAll('[data-i18n],[data-i18n-title],[data-i18n-aria],[data-i18n-alt]'))
      .flatMap(el => [el.dataset.i18n, el.dataset.i18nTitle, el.dataset.i18nAria, el.dataset.i18nAlt]).filter(Boolean);
    return SUPPORTED_LANGUAGES.flatMap(lang => [...new Set([...keys, ...used])].filter(key => !(key in TRANSLATIONS[lang])).map(key => lang + ':' + key));
  });
  expect(missing).toEqual([]);
});

test('Wikimedia Commons museums: random deepcat search, only public domain files, readable titles', async ({ page }) => {
  const searches = [];
  await page.route('https://commons.wikimedia.org/w/api.php?**', route => {
    const params = new URL(route.request().url()).searchParams;
    searches.push(params.get('gsrsearch') + '|' + params.get('gsrsort') + '|' + params.get('origin'));
    const info = (license, extra = {}) => [{ url: 'https://upload.wikimedia.org/a.jpg', thumburl: 'https://upload.wikimedia.org/thumb/a.jpg/1920px-a.jpg',
      width: 3000, height: 2000, thumbwidth: 1920, thumbheight: 1280,
      extmetadata: Object.assign({ LicenseShortName: { value: license }, Artist: { value: '<a href="x">Jean-Baptiste Greuze</a>' },
        DateTimeOriginal: { value: 'circa 1765' } }, extra) }];
    route.fulfill({ json: { query: { pages: {
      1: { pageid: 1, title: 'File:Jean-Baptiste Greuze - The Broken Pitcher - WGA10771.jpg', imageinfo: info('Public domain') },
      2: { pageid: 2, title: 'File:Visitor photo.jpg', imageinfo: info('CC BY-SA 4.0') },
      3: { pageid: 3, title: 'File:Greuze detail of the pitcher.jpg', imageinfo: info('Public domain') },
      4: { pageid: 4, title: 'File:Jean-Baptiste Greuze 012.jpg', imageinfo: info('Public domain') },
      5: { pageid: 5, title: 'File:Named.jpg', imageinfo: info('CC0', { ObjectName: { value: '<i>La Laitière</i>' } }) }
    } } } });
  });
  await page.goto(url());
  const works = await page.evaluate(() => COLLECTION_LOADERS.louvre()(() => {}, { filters: getSelectedFilters() }));
  expect(searches[0]).toBe('deepcat:"Paintings in the Louvre" filetype:bitmap|random|*');
  expect(works.map(work => work.title)).toEqual(['The Broken Pitcher', 'Jean-Baptiste Greuze', 'La Laitière']);
  expect(works[0]).toMatchObject({ source: 'louvre', artist_display: 'Jean-Baptiste Greuze', date_start: 1765,
    imageWidth: 1920, imageHeight: 1280, is_public_domain: true, museumName: 'Musée du Louvre, Paris' });
  // Commons holds paintings only: other kinds are not requested at all.
  const before = searches.length;
  expect(await page.evaluate(() => COLLECTION_LOADERS.prado()(() => {}, { filters: Object.assign(getSelectedFilters(), { types: ['photograph'] }) }))).toEqual([]);
  expect(searches.length).toBe(before);
});

test('Wikimedia Commons rate limits are retried once', async ({ page }) => {
  let calls = 0;
  await page.route('https://commons.wikimedia.org/w/api.php?**', route => {
    calls++;
    if (calls === 1) return route.fulfill({ status: 429, body: 'slow down' });
    route.fulfill({ json: { query: { pages: {} } } });
  });
  await page.goto(url());
  expect(await page.evaluate(() => COLLECTION_LOADERS.uffizi()(() => {}, { filters: getSelectedFilters() }))).toEqual([]);
  expect(calls).toBe(2);
});

test('Minneapolis uses the random endpoint, public domain works and measures the 800 px image', async ({ page }) => {
  let query;
  await page.route('https://search.artsmia.org/**', route => {
    query = new URL(route.request().url()).searchParams.get('q');
    route.fulfill({ json: [
      { _source: { id: 529, title: 'Lucretia', artist: 'Rembrandt van Rijn', life_date: 'Dutch, 1606–1669', dated: '1666', classification: 'Paintings',
        department: 'European Art', country: 'Netherlands', rights_type: 'Public Domain', image: 'valid', image_width: 4812, image_height: 5787, room: 'G311' } },
      { _source: { id: 7, title: 'Protected', rights_type: 'In Copyright', image: 'valid' } }
    ] });
  });
  await page.goto(url());
  const works = await page.evaluate(() => loadMiaData(() => {}, { filters: getSelectedFilters() }));
  expect(query).toContain('classification:"Paintings"');
  expect(query).toContain('rights_type:"Public Domain"');
  expect(works.length).toBe(3); // three random rounds, one eligible work each
  expect(works[0]).toMatchObject({ source: 'mia', imageUrl: 'https://1.api.artsmia.org/800/529.jpg', date_start: 1666, is_on_view: true });
  expect(works[0].imageWidth).toBeNull();
  expect(await page.evaluate(work => normalizeArtwork(work).categories.regions, works[0])).toEqual(['european']);
});

test('Princeton reads full records and only keeps works whose makers died long ago', async ({ page }) => {
  const records = {
    1: { objectid: 1, displaytitle: 'Old master', classification: 'Paintings', nowebuse: 'False', restrictions: null, dateend: 1690,
      makers: [{ displaymaker: 'Painter, 1633–1690', dateend: 1690 }], media: [{ isprimary: 1, restrictions: null, uri: 'https://media.artmuseum.princeton.edu/iiif/3/collection/INV1' }] },
    2: { objectid: 2, displaytitle: 'Modern', classification: 'Paintings', nowebuse: 'False', restrictions: null, dateend: 1960,
      makers: [{ dateend: 1999 }], media: [{ isprimary: 1, uri: 'https://media.artmuseum.princeton.edu/iiif/3/collection/INV2' }] },
    3: { objectid: 3, displaytitle: 'No web use', classification: 'Paintings', nowebuse: 'True', dateend: 1500,
      makers: [{ dateend: 1520 }], media: [{ isprimary: 1, uri: 'https://media.artmuseum.princeton.edu/iiif/3/collection/INV3' }] }
  };
  await page.route('https://data.artmuseum.princeton.edu/**', route => {
    const address = new URL(route.request().url());
    if (address.pathname === '/search') return route.fulfill({ json: { hits: { total: 3, hits: [1, 2, 3].map(objectid => ({ _source: { objectid } })) } } });
    route.fulfill({ json: records[address.pathname.split('/').pop()] });
  });
  await page.goto(url());
  const works = await page.evaluate(() => loadPrincetonData(() => {}, { filters: getSelectedFilters() }));
  expect(works.map(work => work.title)).toEqual(['Old master']);
  expect(works[0].imageUrl).toBe('https://media.artmuseum.princeton.edu/iiif/3/collection/INV1/full/!1920,1080/0/default.jpg');
});

test('the museum list offers the new museums with translated group text', async ({ page }) => {
  await page.goto(url());
  await page.evaluate(() => { toggleMenu(); switchTab('sources'); });
  for (const id of ['sourceMia', 'sourcePrinceton', 'sourceLouvre', 'sourcePrado', 'sourceUffizi', 'sourceVanGogh'])
    await expect(page.locator('[data-checkbox-id="' + id + '"]')).toBeVisible();
  await expect(page.locator('h4.source-group')).toHaveText('Über Wikimedia Commons');
  await page.evaluate(() => setLanguagePreference('es'));
  await expect(page.locator('h4.source-group')).toHaveText('A través de Wikimedia Commons');
  expect(await page.evaluate(() => availableSources().length)).toBe(23);
});

test('back shows the pictures seen before, also after the order was reshuffled', async ({ page }) => {
  await page.route('https://api.artic.edu/**', route => route.fulfill({ json: { data: [1, 2, 3, 4, 5, 6, 7, 8].map(id => aicWork(id, 'Work ' + id)) } }));
  await page.goto(url());
  const art = page.locator('#art');
  await expect(page.locator('#loadingInfo')).toBeHidden();
  const shown = [await art.getAttribute('src')];
  // Nothing older yet: back keeps the first picture.
  await page.keyboard.press('ArrowLeft');
  await expect(art).toHaveAttribute('src', shown[0]);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('ArrowRight');
    await expect(art).not.toHaveAttribute('src', shown[shown.length - 1]);
    shown.push(await art.getAttribute('src'));
  }
  // New works from a museum reshuffle the upcoming order.
  await page.evaluate(() => { const current = randomizedOrder[currentIndex]; randomizedOrder = [current, ...buildRandomizedOrder(current).filter(i => i !== current)]; currentIndex = 0; });
  for (let i = shown.length - 2; i >= 0; i--) {
    await page.keyboard.press('ArrowLeft');
    await expect(art).toHaveAttribute('src', shown[i]);
  }
  // Forward again walks through the same pictures before new ones follow.
  for (let i = 1; i < shown.length; i++) {
    await page.keyboard.press('ArrowRight');
    await expect(art).toHaveAttribute('src', shown[i]);
  }
  await page.keyboard.press('ArrowRight');
  await expect(art).not.toHaveAttribute('src', shown[shown.length - 1]);
  await page.keyboard.press('ArrowLeft');
  await expect(art).toHaveAttribute('src', shown[shown.length - 1]);
});
