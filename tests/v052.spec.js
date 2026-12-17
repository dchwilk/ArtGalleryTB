const { test, expect } = require('@playwright/test');
const createServer = require('./server.cjs');
let server;
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90"><rect width="120" height="90" fill="tan"/></svg>';
const aicWork = id => ({ id, title: 'Work ' + id, artist_display: 'Artist', image_id: 'img' + id, classification_title: 'Painting', is_public_domain: true });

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
  await page.route('https://api.artic.edu/**', route => route.fulfill({ json: { data: [1, 2, 3, 4, 5, 6].map(aicWork) } }));
});
const url = (hash = '') => 'http://127.0.0.1:' + server.address().port + '/' + hash;

test('first start dims to 75 percent', async ({ page }) => {
  await page.goto(url('#fresh'));
  await expect(page.locator('#brightnessEnabled')).toBeChecked();
  await expect(page.locator('#brightnessLabel')).toHaveText('75 %');
  await expect(page.locator('#frame')).toHaveCSS('filter', 'brightness(0.75)');
});

test('a saved brightness choice is kept', async ({ page }) => {
  await page.addInitScript(() => {
    if (location.hash !== '#saved') return;
    localStorage.setItem('artgallerytb.settings.v1', JSON.stringify({ version: 1, filterSchema: 3, brightness: 100,
      checkboxes: { sourceAIC: true, sourceNGA: false, sourceRijks: false, brightnessEnabled: false } }));
  });
  await page.goto(url('#saved'));
  await expect(page.locator('#brightnessEnabled')).not.toBeChecked();
  await expect(page.locator('#frame')).toHaveCSS('filter', 'none');
});

test('random mat color is off by default and changes the color with every picture when enabled', async ({ page }) => {
  await page.goto(url());
  await expect(page.locator('#loadingInfo')).toBeHidden();
  await expect(page.locator('#randomMatColor')).not.toBeChecked();
  const color = () => page.evaluate(() => colorIndex);
  const style = await page.evaluate(() => styleIndex);
  const before = await color();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#loadingInfo')).toBeHidden();
  expect(await color()).toBe(before);

  await page.evaluate(() => { toggleMenu(); switchTab('settings'); });
  await page.locator('[data-checkbox-id="randomMatColor"]').click();
  await expect(page.locator('#randomMatColor')).toBeChecked();
  await page.keyboard.press('Escape');
  for (let i = 0; i < 4; i++) {
    const previous = await color();
    const src = await page.locator('#art').getAttribute('src');
    await page.keyboard.press(i % 2 ? 'ArrowLeft' : 'ArrowRight');
    await expect(page.locator('#art')).not.toHaveAttribute('src', src);
    const current = await color();
    expect(current).not.toBe(previous);
    const rgb = await page.evaluate(index => { const probe = document.createElement('div'); probe.style.color = matColors[index]; document.body.appendChild(probe);
      const value = getComputedStyle(probe).color; probe.remove(); return value; }, current);
    await expect(page.locator('#passepartout')).toHaveCSS('background-color', rgb);
    await expect(page.locator('#colorLabel')).toHaveText(await page.evaluate(index => t('color.' + index), current));
  }
  // Only the color changes, never the mat style.
  expect(await page.evaluate(() => styleIndex)).toBe(style);
  await page.reload();
  await expect(page.locator('#randomMatColor')).toBeChecked();
});

test('the new option is translated', async ({ page }) => {
  await page.goto(url());
  for (const [language, text] of [['en', 'Pick a random color for every picture'], ['pl', 'Losowy kolor dla każdego obrazu']]) {
    await page.evaluate(code => setLanguagePreference(code), language);
    await expect(page.locator('[data-i18n="settings.randomMatColor"]')).toHaveText(text);
  }
});
