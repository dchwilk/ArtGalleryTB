const { test, expect } = require('@playwright/test');
const net = require('node:net');
const http = require('node:http');
const createServer = require('./server.cjs');
const shardFactory = require('../vetro/artgallerytb/index.js');
const Mqtt = require('../vetro/artgallerytb/mqtt.js');

let server;
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"><rect width="1920" height="1080" fill="tan"/></svg>';
const url = () => 'http://127.0.0.1:' + server.address().port;
test.beforeAll(async () => { server = createServer(); await new Promise(r => server.listen(0, '127.0.0.1', r)); });
test.afterAll(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); });

async function openGallery(page) {
  await page.addInitScript(require('./test-sources.cjs'));
  await page.route('https://**/*', r => r.abort());
  await page.route('https://api.artic.edu/**', r => r.fulfill({ json: { data: [1, 2, 3].map(id => ({ id, image_id: 'img' + id, title: 'Work ' + id, classification_title: 'Painting', date_start: 1880, is_public_domain: true })) } }));
  await page.route('https://www.artic.edu/iiif/**', r => r.fulfill({ contentType: 'image/svg+xml', body: svg }));
}

// A Shard as the gallery sees it on 127.0.0.1:8738, answered inside the browser.
async function fakeShard(page) {
  const shard = {
    settings: { replaceArtMode: false, motion: { enabled: false, minutes: 10 }, night: { enabled: false, from: '23:00', until: '07:00' }, mqtt: { prefix: 'artgallerytb' } },
    requests: [], commands: []
  };
  await page.route('http://127.0.0.1:8738/v1/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/v1/', '');
    const body = request.postData() ? JSON.parse(request.postData()) : null;
    shard.requests.push({ path, body });
    if (path === 'settings') {
      if (body.replaceArtMode != null) shard.settings.replaceArtMode = body.replaceArtMode;
      if (body.motion) Object.assign(shard.settings.motion, body.motion);
      if (body.night) Object.assign(shard.settings.night, body.night);
    }
    if (path === 'commands') {
      const param = new URL(request.url()).searchParams.get('after');
      // Like the Shard: the first request of a gallery only learns where the list stands.
      if (param === null) return route.fulfill({ json: { last: shard.commands.length, commands: [] } });
      const after = +param;
      if (!shard.commands.length || after >= shard.commands.length) { await new Promise(r => setTimeout(r, 300)); }
      return route.fulfill({ json: { last: shard.commands.length, commands: shard.commands.map((cmd, i) => Object.assign({ id: i + 1 }, typeof cmd === 'string' ? { cmd } : cmd)).filter(c => c.id > after) } });
    }
    const reply = { app: 'artgallerytb', version: '0.6.0', artMode: false, screen: true, mqtt: { state: 'connected' }, settings: shard.settings };
    if (path === 'heartbeat' && shard.apply) { reply.apply = shard.apply; shard.apply = null; }
    return route.fulfill({ json: reply });
  });
  return shard;
}

test('with no museum selected every museum is loaded instead of an error', async ({ page }) => {
  await openGallery(page);
  await page.goto(url());
  await page.evaluate(() => { availableSources().forEach(s => { document.getElementById(SOURCE_INPUTS[s]).checked = false; }); return loadAllArtworks(); });
  expect(Object.keys(await page.evaluate(() => sourceStatus)).length).toBe(await page.evaluate(() => availableSources().length));
  await expect(page.locator('#frame')).toBeVisible();
  await expect(page.locator('#loadingText')).not.toHaveText(/mindestens ein Museum/);
});

test('every list ends with Select all and Select none, reachable with the remote', async ({ page }) => {
  await openGallery(page);
  await page.goto(url());
  for (const id of ['sources', 'types', 'periods', 'departments']) {
    await expect(page.locator('#' + id + ' .list-actions button')).toHaveCount(2);
  }
  await page.evaluate(() => { toggleMenu(); switchTab('periods'); });
  await page.locator('#periodsSelectAll').click();
  expect(await page.evaluate(() => [...document.querySelectorAll('#periods input')].every(i => i.checked))).toBe(true);
  await expect(page.locator('[data-checkbox-id="periodBaroque"]')).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem(SETTINGS_KEY)).checkboxes.periodBaroque)).toBe(true);
  await page.locator('#periodsSelectNone').click();
  expect(await page.evaluate(() => [...document.querySelectorAll('#periods input')].some(i => i.checked))).toBe(false);
  // Down from the last museum reaches the last museum before the buttons.
  await page.evaluate(() => { switchTab('sources'); const c = [...document.querySelectorAll('#sources .checkbox-control')]; c[c.length - 2].focus(); navigateContent('down'); });
  await expect(page.locator('#sources .checkbox-control').last()).toBeFocused();
  await page.evaluate(() => navigateContent('down'));
  await expect(page.locator('#sourcesSelectAll')).toBeFocused();
  await page.evaluate(() => setLanguagePreference('en'));
  await expect(page.locator('#sourcesSelectNone')).toHaveText('Select none');
});

test('fast forward and rewind on Fire TV remotes change how long each picture stays', async ({ page }) => {
  await openGallery(page);
  await page.goto(url());
  await expect(page.locator('#frame')).toBeVisible();
  // Playwright has no such keys; the Fire TV WebView sends them with these key codes.
  const press = (key, keyCode) => page.evaluate(([key, keyCode]) => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key, keyCode, bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keyup', { key, keyCode, bubbles: true }));
  }, [key, keyCode]);
  const before = await page.evaluate(() => timer);
  await press('MediaFastForward', 228);
  expect(await page.evaluate(() => timer)).toBe(before - 15);
  await press('MediaRewind', 227);
  await press('MediaRewind', 227);
  expect(await page.evaluate(() => timer)).toBe(before + 15);
});

test('the Android app opens the gallery and shows up on TV home screens', ({}, info) => {
  test.skip(info.project.name !== 'tv-1080p', 'checked once');
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.join(__dirname, '..');
  const manifest = fs.readFileSync(path.join(root, 'android/AndroidManifest.xml'), 'utf8');
  expect(manifest).toContain('android.intent.category.LEANBACK_LAUNCHER');
  expect(manifest).toContain('android:banner="@drawable/banner"');
  const activity = fs.readFileSync(path.join(root, 'android/src/io/github/dchwilk/artgallerytb/MainActivity.java'), 'utf8');
  expect(activity).toContain('"/app/index.html"');
  expect(activity).not.toMatch(/setWebContentsDebuggingEnabled/);
  // On TVs the app replaces this viewport with the real screen width.
  const viewport = /VIEWPORT = "([^"]+)"/.exec(activity)[1];
  expect(fs.readFileSync(path.join(root, 'app/index.html'), 'utf8')).toContain('content="' + viewport + ',');
});

test('without the Shard the Frame settings stay hidden', async ({ page }) => {
  await openGallery(page);
  await page.route('http://127.0.0.1:8738/**', r => r.abort());
  await page.goto(url());
  await page.evaluate(() => { toggleMenu(); switchTab('settings'); });
  await expect(page.locator('#frameSettings')).toBeHidden();
  expect(await page.evaluate(() => menuItems().some(e => e.id === 'frameScreenOff'))).toBe(false);
});

test('with the Shard the gallery shows its settings, reports the picture and follows MQTT commands', async ({ page }) => {
  await openGallery(page);
  const shard = await fakeShard(page);
  await page.goto(url());
  await page.evaluate(() => { toggleMenu(); switchTab('settings'); });
  await expect(page.locator('#frameSettings')).toBeVisible();
  await expect(page.locator('#frameStatus')).toContainText('MQTT verbunden');
  await page.locator('[data-checkbox-id="frameReplaceArtMode"]').click();
  await expect.poll(() => shard.settings.replaceArtMode).toBe(true);
  await page.locator('#frameMotionLonger').click();
  await expect(page.locator('#frameMotionMinutes')).toHaveText('15');
  // Shard settings are not stored by the gallery.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{"checkboxes":{}}').checkboxes.frameReplaceArtMode)).toBeUndefined();
  await page.evaluate(() => closeMenu());
  await expect.poll(() => shard.requests.some(r => r.path === 'heartbeat' && r.body.artwork && /^Work/.test(r.body.artwork.title))).toBe(true);
  const before = await page.locator('#art').getAttribute('src');
  shard.commands.push('next');
  await expect.poll(() => page.locator('#art').getAttribute('src')).not.toBe(before);
  await page.evaluate(() => { toggleMenu(); switchTab('settings'); });
  await page.locator('#frameScreenOff').click();
  await expect.poll(() => shard.requests.some(r => r.path === 'screen' && r.body.on === false)).toBe(true);
  await expect(page.locator('#menuOverlay')).toBeHidden();
});

test('the gallery only uses JavaScript that Tizen 6 (Chromium 76) understands', ({}, info) => {
  test.skip(info.project.name !== 'tv-1080p', 'runs once');
  const acorn = require('acorn');
  const fs = require('node:fs');
  const path = require('node:path');
  const walk = dir => fs.readdirSync(dir).flatMap(name => {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) return name === 'data' ? [] : walk(full);
    return name.endsWith('.js') ? [full] : [];
  });
  const failures = walk(path.join(__dirname, '../app')).filter(file => {
    const text = fs.readFileSync(file, 'utf8');
    try { acorn.parse(text, { ecmaVersion: 2019 }); } catch (error) { return true; }
    return /\.replaceAll\(|\.at\(-?\d|Object\.hasOwn\(|structuredClone\(|Promise\.any\(/.test(text);
  });
  expect(failures).toEqual([]);
});

test('the styles keep a fallback for Tizen 6 (Chromium 76)', ({}, info) => {
  test.skip(info.project.name !== 'tv-1080p', 'runs once');
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../app/styles.css'), 'utf8');
  // Chromium 76 only knows -webkit-fit-content; without it the mat is stretched and the picture gets white bars.
  const plain = (css.match(/(width|height):\s*fit-content/g) || []).length;
  const prefixed = (css.match(/(width|height):\s*-webkit-fit-content/g) || []).length;
  expect(prefixed).toBeGreaterThanOrEqual(plain);
});

// ---- the Shard itself, with a fake TV and a small MQTT broker ----

test('settings sent over MQTT change the gallery, and the gallery reports them back', async ({ page }) => {
  await openGallery(page);
  const shard = await fakeShard(page);
  await page.goto(url());
  await expect.poll(() => shard.requests.some(r => r.path === 'heartbeat' && r.body.settings)).toBe(true);
  expect(shard.requests.find(r => r.path === 'heartbeat' && r.body.settings).body.settings).toMatchObject({ brightness: 75, brightnessEnabled: true, frameStyle: 'klassisch', info: false });
  // Commands from before the gallery listened are not replayed: wait until it listens.
  await expect.poll(() => shard.requests.filter(r => r.path.startsWith('commands')).length).toBeGreaterThan(1);
  shard.commands.push({ cmd: 'set', values: { brightness: 50, matColor: 5, frameStyle: 'modern', info: true, interval: 45 } });
  await expect.poll(() => page.evaluate(() => document.getElementById('brightnessSlider').value)).toBe('50');
  expect(await page.evaluate(() => [frame.style.filter, colorIndex, styles[styleIndex], infoVisible, timer])).toEqual(['brightness(0.5)', 5, 'modern', true, 45]);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem(SETTINGS_KEY)).brightness)).toBe(50);
  await expect.poll(() => shard.requests.some(r => r.path === 'heartbeat' && r.body.settings && r.body.settings.brightness === 50)).toBe(true);
  // Settings kept by the Shard while the gallery was off arrive with a heartbeat.
  shard.apply = { brightnessEnabled: false, randomMatColor: true };
  await page.evaluate(() => sendHeartbeat());
  await expect.poll(() => page.evaluate(() => frame.style.filter)).toBe('none');
  await expect(page.locator('[data-checkbox-id="randomMatColor"]')).toHaveAttribute('aria-checked', 'true');
  // Values outside the menu's range are ignored.
  shard.commands.push({ cmd: 'set', values: { brightness: 5, frameStyle: 'nonsense', matColor: 99 } });
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => [document.getElementById('brightnessSlider').value, styles[styleIndex], colorIndex])).toEqual(['50', 'modern', 5]);
});

function remainingLength(n) {
  const out = [];
  do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; out.push(b); } while (n);
  return Buffer.from(out);
}

// Just enough of an MQTT broker for the tests: CONNECT, SUBSCRIBE (with "+" at the end), PUBLISH and PING.
function fakeBroker() {
  const clients = [];
  const broker = net.createServer(socket => {
    const client = { socket, subs: [], buffer: Buffer.alloc(0) };
    clients.push(client);
    socket.on('data', chunk => {
      client.buffer = Buffer.concat([client.buffer, chunk]);
      while (client.buffer.length >= 2) {
        let mul = 1, len = 0, pos = 1, b;
        do { b = client.buffer[pos++]; len += (b & 127) * mul; mul *= 128; } while (b & 128);
        if (client.buffer.length < pos + len) return;
        const type = client.buffer[0] >> 4, body = client.buffer.slice(pos, pos + len);
        client.buffer = client.buffer.slice(pos + len);
        if (type === 1) socket.write(Buffer.from([0x20, 2, 0, 0]));
        if (type === 8) {
          let at = 2;
          while (at < body.length) { const l = body.readUInt16BE(at); client.subs.push(body.slice(at + 2, at + 2 + l).toString()); at += 3 + l; }
          socket.write(Buffer.from([0x90, 3, body[0], body[1], 0]));
        }
        if (type === 3) {
          const l = body.readUInt16BE(0), topic = body.slice(2, 2 + l).toString(), payload = body.slice(2 + l).toString();
          broker.published.push({ topic, payload });
          const matches = f => f === topic || (f.endsWith('/+') && topic.startsWith(f.slice(0, -1)) && topic.slice(f.length - 1).indexOf('/') < 0);
          clients.filter(c => c.subs.some(matches)).forEach(c => c.socket.write(Buffer.concat([Buffer.from([0x30]), remainingLength(body.length), body])));
        }
        if (type === 12) socket.write(Buffer.from([0xD0, 0]));
      }
    });
    socket.on('error', () => {});
  });
  broker.published = [];
  broker.clients = clients;
  return broker;
}

function fakeTv() {
  const tv = { artMode: false, screen: true, commands: [], apps: "\t'TizenBrewInstaller'\t 'xvvl3S1bTI.TizenBrewStandalone'\n\t'TizenBrewNextGeneration'\t 'xvvl3S1bvH.TizenBrewStandalone'\n\t'ArtGalleryTB'\t 'ArtGallery.ArtGalleryTB'\n" };
  tv.ctx = {
    id: 'artgallerytb', dir: __dirname, saved: {}, apiPort: 18738,
    config: { get: () => tv.ctx.saved, set: v => { tv.ctx.saved = JSON.parse(JSON.stringify(v)); } },
    execute: cmd => {
      tv.commands.push(cmd);
      let out = '';
      if (/^app_launcher -l/.test(cmd)) out = tv.apps;
      if (/GetAmbientMode/.test(cmd)) out = (tv.artMode ? 's "fullpower"' : 's "off"') + '|' + (tv.standby ? 's "standby"' : tv.screen ? 's "lcdon"' : 's "lcdoff"');
      if (/ChangeState s lcdoff/.test(cmd)) tv.screen = false;
      if (/ChangeState s lcdon/.test(cmd)) tv.screen = true;
      if (/^date/.test(cmd)) out = '+0100';
      return Promise.resolve({ stdout: out });
    }
  };
  return tv;
}

function api(method, path, body, origin = 'https://cdn.jsdelivr.net') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: 18738, path: '/v1/' + path, method, headers: { Origin: origin, 'Content-Type': 'application/json' } }, res => {
      let data = '';
      res.on('data', c => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, cors: res.headers['access-control-allow-origin'], json: data ? JSON.parse(data) : null }));
    });
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

test.describe('Vetro Shard', () => {
  test.describe.configure({ mode: 'serial' });
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'tv-1080p', 'runs once'));

  test('motion messages are read from common sensor formats', () => {
    const read = shardFactory.motionValue;
    expect(['ON', 'off', '{"occupancy":true}', '{"presence":false}', '1', 'detected', '{"battery":80}', 'maybe'].map(read))
      .toEqual([true, false, true, false, true, true, null, null]);
    expect(shardFactory.inWindow(23 * 60 + 30, '23:00', '07:00')).toBe(true);
    expect(shardFactory.inWindow(12 * 60, '23:00', '07:00')).toBe(false);
    expect(() => shardFactory.merge({ motion: { minutes: 0 } }, shardFactory.DEFAULTS)).toThrow();
    expect(() => shardFactory.merge({ mqtt: { host: 'a b' } }, shardFactory.DEFAULTS)).toThrow();
  });

  test('the gallery API, Art Mode, motion and MQTT work together', async () => {
    const broker = fakeBroker();
    await new Promise(r => broker.listen(0, '127.0.0.1', r));
    const tv = fakeTv();
    tv.ctx.saved = { mqtt: { enabled: true, host: '127.0.0.1', port: broker.address().port, prefix: 'test', motionTopic: 'zigbee2mqtt/hall', discovery: true, password: 's3cret-value' } };
    const shard = shardFactory(tv.ctx);
    shard.start();
    try {
      await expect.poll(async () => (await api('GET', 'status').catch(() => ({ json: {} }))).json.app).toBe('artgallerytb');
      const status = await api('GET', 'status');
      expect(status.cors).toBe('https://cdn.jsdelivr.net');
      expect(JSON.stringify(status.json)).not.toContain('s3cret-value');
      expect(status.json.settings.mqtt.passwordSet).toBe(true);
      expect(status.json.apps).toEqual({ wgt: true, tizenbrew: 'xvvl3S1bvH.TizenBrewStandalone' });
      expect((await api('GET', 'status', null, 'https://evil.example')).status).toBe(403);
      // The gallery may not change the broker.
      await api('POST', 'settings', { replaceArtMode: true, mqtt: { host: 'evil.example' } });
      expect(tv.ctx.saved.replaceArtMode).toBe(true);
      expect(tv.ctx.saved.mqtt.host).toBe('127.0.0.1');

      await expect.poll(() => broker.published.some(p => p.topic === 'test/availability' && p.payload === 'online')).toBe(true);
      expect(broker.published.some(p => p.topic === 'homeassistant/switch/artgallerytb_test/screen/config')).toBe(true);
      expect(broker.clients[0].subs).toEqual(expect.arrayContaining(['test/command', 'test/screen/set', 'test/motion', 'zigbee2mqtt/hall']));

      // Art Mode starts the gallery app.
      tv.artMode = true;
      await expect.poll(() => tv.commands.some(c => c === 'app_launcher -s ArtGallery.ArtGalleryTB'), { timeout: 15000 }).toBe(true);

      // Picture and visibility from the gallery go to MQTT.
      await api('POST', 'heartbeat', { visible: true, artwork: { title: 'Starry Night', artist: 'Vincent van Gogh' } });
      await expect.poll(() => broker.published.some(p => p.topic === 'test/artwork' && p.payload.includes('Starry Night'))).toBe(true);
      expect((await api('GET', 'status')).json.artwork.title).toBe('Starry Night');

      // A command from MQTT reaches the gallery's long request.
      const waiting = api('GET', 'commands?after=0');
      const publisher = new Mqtt.Client({ host: '127.0.0.1', port: broker.address().port, clientId: 'tester' });
      await expect.poll(() => publisher.connected).toBe(true);
      publisher.publish('test/command', 'next');
      expect((await waiting).json.commands.map(c => c.cmd)).toEqual(['next']);

      // Screen off from MQTT.
      publisher.publish('test/screen/set', 'OFF');
      await expect.poll(() => tv.screen).toBe(false);
      await expect.poll(() => broker.published.some(p => p.topic === 'test/screen' && p.payload === 'OFF')).toBe(true);
      await api('POST', 'settings', { motion: { enabled: true } });
      publisher.publish('test/screen/set', 'OFF');
      await expect.poll(() => tv.screen).toBe(false);
      // Motion from the sensor's own topic is read, but only a screen turned off for lack of motion comes back with it.
      publisher.publish('zigbee2mqtt/hall', '{"occupancy":true}');
      await expect.poll(async () => (await api('GET', 'status')).json.motion).toBe(true);
      expect(tv.screen).toBe(false);
      expect((await api('GET', 'status')).json.screenOffBy).toBe('mqtt');
      publisher.end();
    } finally {
      shard.stop();
      broker.clients.forEach(c => c.socket.destroy());
      await new Promise(r => broker.close(r));
    }
  });

  test('MQTT reads and changes every setting, and the power key in the gallery turns the TV off', async () => {
    const parts = shardFactory.splitSettings({ brightness: 60, night: true, mat_color: 'white', museums: ['rijks', 'NGA'], gallery: { interval: 20 } });
    expect(parts).toEqual({ shard: { night: { enabled: true } }, gallery: { interval: 20, brightness: 60, matColor: 5, museums: ['rijks', 'nga'] } });
    expect(() => shardFactory.splitSettings({ brightness: 7 })).toThrow();
    expect(() => shardFactory.merge({ mqtt: { host: 'schlauhaus.local' } }, shardFactory.DEFAULTS)).toThrow(/IP address/);

    const broker = fakeBroker();
    await new Promise(r => broker.listen(0, '127.0.0.1', r));
    const tv = fakeTv();
    tv.ctx.saved = { mqtt: { enabled: true, host: '127.0.0.1', port: broker.address().port, prefix: 'test', discovery: true } };
    const shard = shardFactory(tv.ctx);
    shard.start();
    const publisher = new Mqtt.Client({ host: '127.0.0.1', port: broker.address().port, clientId: 'tester' });
    try {
      await expect.poll(() => broker.published.some(p => p.topic === 'test/availability' && p.payload === 'online')).toBe(true);
      await expect.poll(() => publisher.connected).toBe(true);
      expect(broker.clients[0].subs).toEqual(expect.arrayContaining(['test/set', 'test/set/+']));
      for (const config of ['number/artgallerytb_test/brightness', 'select/artgallerytb_test/mat_color', 'switch/artgallerytb_test/power_off', 'button/artgallerytb_test/info', 'text/artgallerytb_test/museums']) {
        expect(broker.published.some(p => p.topic === 'homeassistant/' + config + '/config')).toBe(true);
      }
      expect(broker.published.find(p => p.topic === 'test/state/power_off').payload).toBe('ON');

      // The gallery reports its settings; they go to MQTT.
      await api('POST', 'heartbeat', { visible: true, settings: { brightness: 75, brightnessEnabled: true, interval: 30, matColor: 0, frameStyle: 'klassisch', randomMatColor: false, language: 'auto', info: false, museums: ['rijks'] } });
      await expect.poll(() => broker.published.some(p => p.topic === 'test/state/brightness' && p.payload === '75')).toBe(true);
      expect(broker.published.some(p => p.topic === 'test/state/mat_color' && p.payload === 'eggshell')).toBe(true);
      expect(broker.published.some(p => p.topic === 'test/state/museums' && p.payload === 'rijks')).toBe(true);

      // A gallery that starts, or one that still counts from before a restart of the Shard, learns where the list stands.
      expect((await api('GET', 'commands')).json).toEqual({ last: 0, commands: [] });
      expect((await api('GET', 'commands?after=99')).json).toEqual({ last: 0, commands: [] });

      // One setting per topic, and several as JSON.
      let waiting = api('GET', 'commands?after=0');
      publisher.publish('test/set/brightness', '60');
      expect((await waiting).json.commands).toEqual([expect.objectContaining({ cmd: 'set', values: { brightness: 60 } })]);
      waiting = api('GET', 'commands?after=1');
      publisher.publish('test/set', JSON.stringify({ replace_art_mode: true, motion_minutes: 20, mat_color: 'white', info: true }));
      expect((await waiting).json.commands).toEqual([expect.objectContaining({ cmd: 'set', values: { matColor: 5, info: true } })]);
      expect(tv.ctx.saved.replaceArtMode).toBe(true);
      expect(tv.ctx.saved.motion.minutes).toBe(20);
      await expect.poll(() => broker.published.some(p => p.topic === 'test/state/replace_art_mode' && p.payload === 'ON')).toBe(true);
      // Bad values change nothing.
      publisher.publish('test/set/motion_minutes', '9999');
      await new Promise(r => setTimeout(r, 300));
      expect(tv.ctx.saved.motion.minutes).toBe(20);

      // The power key in the gallery: Art Mode starts while the gallery is on screen, the TV turns off.
      tv.artMode = true;
      await expect.poll(() => tv.commands.some(c => /input_keyevent XF86PowerOff down/.test(c)), { timeout: 10000 }).toBe(true);
      // On its way off the TV may pass through Art Mode again: that neither starts the gallery nor repeats the key.
      tv.artMode = false;
      await new Promise(r => setTimeout(r, 3000));
      tv.artMode = true;
      await new Promise(r => setTimeout(r, 3000));
      expect(tv.commands.filter(c => /XF86PowerOff down/.test(c)).length).toBe(1);
      expect(tv.commands.some(c => /^app_launcher -s/.test(c))).toBe(false);
      // In standby The Frame still reports Art Mode; the Shard does not.
      tv.standby = true;
      await expect.poll(async () => (await api('GET', 'status')).json.artMode, { timeout: 10000 }).toBe(false);
    } finally {
      publisher.end();
      shard.stop();
      broker.clients.forEach(c => c.socket.destroy());
      await new Promise(r => broker.close(r));
    }
  });
});
