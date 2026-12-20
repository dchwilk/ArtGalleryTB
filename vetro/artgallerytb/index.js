// ArtGalleryTB for Vetro: root features of the gallery on a Samsung TV.
//
//   - shows the gallery when The Frame switches to Art Mode
//   - the power key in the gallery turns the TV off
//   - turns the screen off and on (screen only, the TV keeps running)
//   - turns the screen off when nobody is in the room, from any motion sensor that reaches an MQTT broker
//   - turns the screen off at night
//   - MQTT: state, commands, every setting of the Shard and the gallery, Home Assistant discovery
//
// The gallery on the TV talks to this Shard through a small HTTP service on 127.0.0.1 (port 8738).
// ES5 only, because older TVs run Node 4.4.
'use strict';

var http = require('http');
var fs = require('fs');
var path = require('path');
var Mqtt = require('./mqtt.js');

var VERSION = '0.6.0';
var API_PORT = 8738;
var DISPLAY = 'busctl --timeout=3 call org.tizen.system.deviced /Org/Tizen/System/DeviceD/Display org.tizen.system.deviced.display ';
var WGT_APP = 'ArtGallery.ArtGalleryTB';
// On The Frame a short press of the power key only switches between TV and Art Mode. Holding it turns the TV off.
var POWER_OFF = '/usr/bin/input_keyevent XF86PowerOff down; sleep 3; /usr/bin/input_keyevent XF86PowerOff up';
var COMMANDS = ['next', 'previous', 'info', 'shuffle', 'reload'];

var DEFAULTS = {
    replaceArtMode: false,
    powerOff: true,
    motion: { enabled: false, minutes: 10 },
    night: { enabled: false, from: '23:00', until: '07:00' },
    mqtt: { enabled: false, host: '', port: 1883, username: '', password: '', prefix: 'artgallerytb', motionTopic: '', discovery: true }
};

// ---- settings ---------------------------------------------------------------------------------------

function clone(o) { return JSON.parse(JSON.stringify(o)); }

function bad(message) { var e = new Error(message); e.status = 400; return e; }

function time(value, fallback) {
    if (value == null) return fallback;
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(value));
    if (!m || +m[1] > 23 || +m[2] > 59) throw bad('Times look like 23:00');
    return (m[1].length === 1 ? '0' : '') + m[1] + ':' + m[2];
}

function topic(value, fallback, allowWildcards) {
    if (value == null) return fallback;
    var t = String(value).trim();
    if (t.length > 120 || /[\u0000-\u001f]/.test(t) || (!allowWildcards && /[#+]/.test(t))) throw bad('Not a usable MQTT topic: ' + t);
    return t;
}

// Merges an update into the current settings. Unknown keys are ignored.
function merge(input, current) {
    if (!input || typeof input !== 'object') throw bad('Settings must be an object');
    var out = clone(current);
    if (input.replaceArtMode != null) out.replaceArtMode = !!input.replaceArtMode;
    if (input.powerOff != null) out.powerOff = !!input.powerOff;
    if (input.motion && typeof input.motion === 'object') {
        if (input.motion.enabled != null) out.motion.enabled = !!input.motion.enabled;
        if (input.motion.minutes != null) {
            var minutes = Math.round(+input.motion.minutes);
            if (!(minutes >= 1 && minutes <= 240)) throw bad('Minutes must be between 1 and 240');
            out.motion.minutes = minutes;
        }
    }
    if (input.night && typeof input.night === 'object') {
        if (input.night.enabled != null) out.night.enabled = !!input.night.enabled;
        out.night.from = time(input.night.from, out.night.from);
        out.night.until = time(input.night.until, out.night.until);
    }
    var q = input.mqtt;
    if (q && typeof q === 'object') {
        if (q.enabled != null) out.mqtt.enabled = !!q.enabled;
        if (q.host != null) {
            var host = String(q.host).trim();
            if (host && !/^[A-Za-z0-9.:\-\[\]]{1,253}$/.test(host)) throw bad('The broker address is a host name or an IP address');
            // The TV has no multicast DNS: names like homeassistant.local do not resolve there.
            if (/\.local\.?$/i.test(host)) throw bad('The TV cannot resolve .local names. Use the IP address of the broker.');
            out.mqtt.host = host;
        }
        if (q.port != null) {
            var port = +q.port;
            if (!(port >= 1 && port <= 65535 && Math.floor(port) === port)) throw bad('The port is a number from 1 to 65535');
            out.mqtt.port = port;
        }
        if (q.username != null) out.mqtt.username = String(q.username).slice(0, 120);
        // An empty password field keeps the saved one; clearPassword removes it.
        if (q.password) out.mqtt.password = String(q.password).slice(0, 200);
        if (q.clearPassword) out.mqtt.password = '';
        out.mqtt.prefix = topic(q.prefix, out.mqtt.prefix, false) || DEFAULTS.mqtt.prefix;
        out.mqtt.motionTopic = topic(q.motionTopic, out.mqtt.motionTopic, true);
        if (q.discovery != null) out.mqtt.discovery = !!q.discovery;
    }
    return out;
}

function load(saved) {
    var out = clone(DEFAULTS);
    try { out = merge(saved || {}, out); } catch (e) { /* keep what is valid: the defaults */ }
    if (saved && saved.mqtt && saved.mqtt.password) out.mqtt.password = String(saved.mqtt.password);
    return out;
}

// What a page may see: everything but the password.
function visible(cfg) {
    var out = clone(cfg);
    out.mqtt.passwordSet = !!cfg.mqtt.password;
    delete out.mqtt.password;
    return out;
}

// Reads a motion message: plain ON/OFF, true/false, 1/0, or JSON from zigbee2mqtt, Shelly, Tasmota, ESPHome...
function motionValue(payload) {
    var value = String(payload).trim();
    try {
        var json = JSON.parse(value);
        if (json && typeof json === 'object') {
            var keys = ['occupancy', 'motion', 'presence', 'detected', 'state', 'value', 'status'];
            value = null;
            for (var i = 0; i < keys.length; i++) {
                if (json[keys[i]] != null) { value = json[keys[i]]; break; }
            }
            if (value === null) return null;
        } else {
            value = json;
        }
    } catch (e) { /* plain text */ }
    if (value === true || value === 1) return true;
    if (value === false || value === 0) return false;
    var text = String(value).toLowerCase();
    if (/^(on|true|1|yes|detected|motion|occupied|active|open)$/.test(text)) return true;
    if (/^(off|false|0|no|clear|none|idle|unoccupied|inactive|closed)$/.test(text)) return false;
    return null;
}

function minutesOf(hhmm) { var p = hhmm.split(':'); return +p[0] * 60 + +p[1]; }

function inWindow(now, from, until) {
    var a = minutesOf(from), b = minutesOf(until);
    if (a === b) return false;
    return a < b ? now >= a && now < b : now >= a || now < b;
}

// ---- settings over MQTT -----------------------------------------------------------------------------
// One table for <prefix>/set/<key>, <prefix>/state/<key> and the Home Assistant entities.
// "shard" settings live here, "gallery" settings in the gallery on the TV.

var MAT_COLORS = ['eggshell', 'sand', 'stone', 'anthracite', 'light grey', 'white', 'black', 'blue grey', 'pink'];
var FRAME_STYLES = ['klassisch', 'modern', 'smart', 'crop', 'cropMax', 'none', 'cropMaxBorderless'];
var LANGUAGES = ['auto', 'de', 'en', 'fr', 'es', 'it', 'pl'];

function onOffValue(payload) {
    var v = motionValue(payload);
    if (v === null) throw bad('Expected ON or OFF');
    return v;
}

function numberValue(min, max) {
    return function (payload) {
        var n = parseFloat(String(payload).trim());
        if (!(n >= min && n <= max)) throw bad('Expected a number from ' + min + ' to ' + max);
        return n;
    };
}

function choiceValue(list) {
    return function (payload) {
        var text = String(payload).trim();
        for (var i = 0; i < list.length; i++) if (list[i].toLowerCase() === text.toLowerCase()) return list[i];
        throw bad('Expected one of: ' + list.join(', '));
    };
}

function listValue(payload) {
    var text = String(payload).trim(), list;
    try { list = JSON.parse(text); } catch (e) { list = text ? text.split(/[\s,;]+/) : []; }
    if (!Array.isArray(list)) throw bad('Expected a list like rijks, nga');
    return list.map(function (x) { return String(x).trim().toLowerCase(); }).filter(Boolean).slice(0, 50);
}

function onOffText(v) { return v ? 'ON' : 'OFF'; }

var SETTINGS = [
    { key: 'replace_art_mode', owner: 'shard', kind: 'switch', name: 'Instead of Art Mode', icon: 'mdi:image-frame',
        parse: onOffValue, update: function (v) { return { replaceArtMode: v }; }, read: function (c) { return onOffText(c.replaceArtMode); } },
    { key: 'power_off', owner: 'shard', kind: 'switch', name: 'Power key turns the TV off', icon: 'mdi:power',
        parse: onOffValue, update: function (v) { return { powerOff: v }; }, read: function (c) { return onOffText(c.powerOff); } },
    { key: 'motion', owner: 'shard', kind: 'switch', name: 'Screen off without motion', icon: 'mdi:motion-sensor',
        parse: onOffValue, update: function (v) { return { motion: { enabled: v } }; }, read: function (c) { return onOffText(c.motion.enabled); } },
    { key: 'motion_minutes', owner: 'shard', kind: 'number', name: 'Minutes without motion', icon: 'mdi:timer-outline', min: 1, max: 240, step: 1, unit: 'min',
        parse: numberValue(1, 240), update: function (v) { return { motion: { minutes: v } }; }, read: function (c) { return String(c.motion.minutes); } },
    { key: 'night', owner: 'shard', kind: 'switch', name: 'Screen off at night', icon: 'mdi:weather-night',
        parse: onOffValue, update: function (v) { return { night: { enabled: v } }; }, read: function (c) { return onOffText(c.night.enabled); } },
    { key: 'night_from', owner: 'shard', kind: 'text', name: 'Night from', icon: 'mdi:clock-start', pattern: '^\\d{1,2}:\\d{2}$',
        parse: function (v) { return String(v).trim(); }, update: function (v) { return { night: { from: v } }; }, read: function (c) { return c.night.from; } },
    { key: 'night_until', owner: 'shard', kind: 'text', name: 'Night until', icon: 'mdi:clock-end', pattern: '^\\d{1,2}:\\d{2}$',
        parse: function (v) { return String(v).trim(); }, update: function (v) { return { night: { until: v } }; }, read: function (c) { return c.night.until; } },
    { key: 'brightness', owner: 'gallery', kind: 'number', name: 'Brightness', icon: 'mdi:brightness-6', min: 20, max: 100, step: 5, unit: '%',
        parse: numberValue(20, 100), field: 'brightness', read: function (g) { return String(g.brightness); } },
    { key: 'brightness_enabled', owner: 'gallery', kind: 'switch', name: 'Dim the picture', icon: 'mdi:brightness-auto',
        parse: onOffValue, field: 'brightnessEnabled', read: function (g) { return onOffText(g.brightnessEnabled); } },
    { key: 'interval', owner: 'gallery', kind: 'number', name: 'Seconds per picture', icon: 'mdi:timer-sand', min: 5, max: 86400, step: 5, unit: 's',
        parse: numberValue(5, 86400), field: 'interval', read: function (g) { return String(g.interval); } },
    { key: 'mat_color', owner: 'gallery', kind: 'select', name: 'Mat color', icon: 'mdi:palette', options: MAT_COLORS,
        parse: choiceValue(MAT_COLORS), field: 'matColor', write: function (v) { return MAT_COLORS.indexOf(v); }, read: function (g) { return MAT_COLORS[g.matColor] || ''; } },
    { key: 'frame_style', owner: 'gallery', kind: 'select', name: 'Frame style', icon: 'mdi:image-frame', options: FRAME_STYLES,
        parse: choiceValue(FRAME_STYLES), field: 'frameStyle', read: function (g) { return g.frameStyle; } },
    { key: 'random_mat_color', owner: 'gallery', kind: 'switch', name: 'Random mat color', icon: 'mdi:shuffle-variant',
        parse: onOffValue, field: 'randomMatColor', read: function (g) { return onOffText(g.randomMatColor); } },
    { key: 'language', owner: 'gallery', kind: 'select', name: 'Language', icon: 'mdi:translate', options: LANGUAGES,
        parse: choiceValue(LANGUAGES), field: 'language', read: function (g) { return g.language; } },
    { key: 'info', owner: 'gallery', kind: 'switch', name: 'Picture info on screen', icon: 'mdi:information-outline',
        parse: onOffValue, field: 'info', read: function (g) { return onOffText(g.info); } },
    { key: 'museums', owner: 'gallery', kind: 'text', name: 'Museums', icon: 'mdi:bank',
        parse: listValue, field: 'museums', read: function (g) { return (g.museums || []).join(', '); } }
];

function settingByKey(key) {
    for (var i = 0; i < SETTINGS.length; i++) if (SETTINGS[i].key === key) return SETTINGS[i];
    return null;
}

// Reads <prefix>/set as JSON: shard settings as in the dashboard, gallery settings under "gallery"
// or by their MQTT key. Returns { shard: {...}, gallery: {...} }.
function splitSettings(json) {
    if (!json || typeof json !== 'object' || Array.isArray(json)) throw bad('Expected a JSON object');
    var shard = {}, gallery = {};
    ['replaceArtMode', 'powerOff', 'motion', 'night'].forEach(function (k) { if (json[k] != null) shard[k] = json[k]; });
    var g = json.gallery && typeof json.gallery === 'object' ? json.gallery : {};
    Object.keys(g).forEach(function (k) { gallery[k] = g[k]; });
    Object.keys(json).forEach(function (k) {
        var s = settingByKey(k);
        // "motion" and "night" may also come as objects, the way the dashboard sends them.
        if (!s || (json[k] && typeof json[k] === 'object' && !Array.isArray(json[k]))) return;
        var v = s.parse(typeof json[k] === 'boolean' ? onOffText(json[k]) : (Array.isArray(json[k]) ? JSON.stringify(json[k]) : json[k]));
        if (s.owner === 'shard') shard = deepMerge(shard, s.update(v));
        else gallery[s.field] = s.write ? s.write(v) : v;
    });
    if (typeof gallery.matColor === 'string') gallery.matColor = MAT_COLORS.indexOf(gallery.matColor.toLowerCase());
    return { shard: shard, gallery: gallery };
}

function deepMerge(a, b) {
    var out = clone(a);
    Object.keys(b).forEach(function (k) {
        if (b[k] && typeof b[k] === 'object' && out[k] && typeof out[k] === 'object') out[k] = deepMerge(out[k], b[k]);
        else out[k] = b[k];
    });
    return out;
}

// ---- the Shard --------------------------------------------------------------------------------------

module.exports = function (ctx) {
    var cfg = load(ctx.config.get());
    var apiPort = ctx.apiPort || API_PORT;   // Vetro gives no apiPort; the tests use another port
    var server = null, sockets = [], poller = null, ticker = null, mqtt = null, running = false;
    var log = [];
    var state = {
        artMode: null, screen: null, screenOffBy: '', lastVisibleAt: 0, galleryVisible: false,
        lastMotionAt: Date.now(), motion: null, utcOffset: 0, apps: { wgt: false, tizenbrew: '' },
        artwork: null, launchedAt: 0, hiddenAt: 0, poweredOffAt: 0, gallery: null, publishedActive: null
    };
    var pendingGallery = null;   // settings for a gallery that is not on screen yet
    var commands = [], commandId = 0, waiting = [];

    function note(level, text) {
        log.unshift({ at: new Date().toISOString(), level: level, text: String(text).slice(0, 200) });
        if (log.length > 30) log.length = 30;
    }

    function exec(cmd, timeout) {
        return ctx.execute(cmd, timeout || 8000).then(function (r) { return r && r.stdout ? String(r.stdout) : ''; });
    }

    function save() {
        try { ctx.config.set(cfg); } catch (e) { note('error', 'Could not save the settings: ' + e.message); }
    }

    function galleryActive() { return Date.now() - state.lastVisibleAt < 70000; }

    // ---- TV ------------------------------------------------------------------------------------------

    function findApps() {
        // The full list is long (about 20 KB): only the two lines that matter come back.
        return exec("app_launcher -l 2>/dev/null | grep -E \"'" + WGT_APP + "'|TizenBrewStandalone\"", 15000).then(function (out) {
            state.apps.wgt = out.indexOf("'" + WGT_APP + "'") >= 0;
            // The TizenBrew installer has an id ending in .TizenBrewStandalone too: its line is left out.
            var lines = out.split('\n').filter(function (line) { return line.indexOf('TizenBrewInstaller') < 0; });
            var tb = /'([A-Za-z0-9]{10}\.TizenBrewStandalone)'/.exec(lines.join('\n'));
            state.apps.tizenbrew = tb ? tb[1] : '';
        }, function (e) { note('warn', 'Could not list the apps: ' + e.message); });
    }

    function launchGallery(reason) {
        return findApps().then(function () {
            var app = state.apps.wgt ? WGT_APP : state.apps.tizenbrew;
            if (!app) { note('warn', 'Neither the ArtGalleryTB app nor TizenBrew is installed'); return false; }
            state.launchedAt = Date.now();
            note('info', 'Starting ' + app + ' (' + reason + ')');
            return exec('app_launcher -s ' + app, 15000).then(function () { return true; });
        });
    }

    function setScreen(on, reason) {
        return exec(DISPLAY + 'ChangeState s ' + (on ? 'lcdon' : 'lcdoff'), 6000).then(function () {
            state.screen = on;
            state.screenOffBy = on ? '' : reason;
            if (on) state.lastMotionAt = Date.now();
            note('info', 'Screen ' + (on ? 'on' : 'off') + ' (' + reason + ')');
            publishState();
            return true;
        });
    }

    var reading = false;
    function readTv() {
        if (reading) return Promise.resolve();
        reading = true;
        return exec('printf "%s|%s" "$(' + DISPLAY + 'GetAmbientMode)" "$(' + DISPLAY + 'GetState)"', 6000).then(function (out) {
            var parts = out.split('|');
            // In standby The Frame still reports its Art Mode as "fullpower".
            var standby = /standby/.test(parts[1] || '');
            var artMode = /fullpower|low/.test(parts[0]) && !/"off"/.test(parts[0]) && !standby;
            var screen = !/lcdoff/.test(parts[1] || '') && !standby;
            var changed = artMode !== state.artMode || screen !== state.screen;
            var entered = artMode && state.artMode === false;
            reading = false;
            state.artMode = artMode;
            state.screen = screen;
            if (screen && state.screenOffBy) {
                // Someone turned it back on: the wait for motion starts again.
                state.screenOffBy = '';
                state.lastMotionAt = Date.now();
            }
            if (changed) publishState();
            if (entered) enteredArtMode();
        }, function (e) { reading = false; note('warn', 'Could not read the display state: ' + e.message); });
    }

    // The Frame enters Art Mode when the power key is pressed. From the gallery that means "off";
    // from anything else the gallery replaces Art Mode if the user wants that.
    function enteredArtMode() {
        var now = Date.now();
        if (now - state.poweredOffAt < 30000) return;   // on its way off, the TV may pass through Art Mode
        var fromGallery = (state.galleryVisible && now - state.lastVisibleAt < 30000) || now - state.hiddenAt < 10000;
        if (fromGallery && cfg.powerOff) {
            note('info', 'Power key in the gallery: turning the TV off');
            powerOff().then(null, function (e) { note('error', 'Power off failed: ' + e.message); });
        } else if (!fromGallery && cfg.replaceArtMode && now - state.launchedAt > 20000) {
            launchGallery('Art Mode').then(null, function (e) { note('error', 'Start failed: ' + e.message); });
        }
    }

    function powerOff() {
        state.poweredOffAt = Date.now();
        return exec(POWER_OFF, 15000).then(function () { return true; });
    }

    function readClock() {
        exec('date +%z', 4000).then(function (out) {
            var m = /([+-])(\d\d)(\d\d)/.exec(out);
            if (m) state.utcOffset = (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]);
        }, function () { /* keep UTC */ });
    }

    function localMinutes() {
        var d = new Date();
        return ((d.getUTCHours() * 60 + d.getUTCMinutes() + state.utcOffset) % 1440 + 1440) % 1440;
    }

    function nightNow() { return cfg.night.enabled && inWindow(localMinutes(), cfg.night.from, cfg.night.until); }

    // Every 15 seconds: night and motion decide whether the screen of the gallery should be off.
    function tick() {
        if (galleryActive() !== state.publishedActive) publishState();
        if (state.motion === true) state.lastMotionAt = Date.now();
        var night = nightNow();
        if (state.screenOffBy === 'night' && !night) {
            // A TV that went to standby during the night stays off.
            if (galleryActive()) setScreen(true, 'morning').then(null, function () {});
            else state.screenOffBy = '';
            return;
        }
        if (!galleryActive() || state.screen === false) return;
        if (night) { setScreen(false, 'night').then(null, function () {}); return; }
        if (cfg.motion.enabled && Date.now() - state.lastMotionAt > cfg.motion.minutes * 60000) {
            setScreen(false, 'motion').then(null, function () {});
        }
    }

    function motion(value) {
        if (value === null) return;
        state.motion = value;
        if (!value) return;
        state.lastMotionAt = Date.now();
        if (cfg.motion.enabled && state.screenOffBy === 'motion') setScreen(true, 'motion').then(null, function () {});
    }

    // ---- commands for the gallery --------------------------------------------------------------------

    function command(cmd, values) {
        if (cmd === 'start') return launchGallery('command');
        if (cmd === 'off') return powerOff();
        if (cmd !== 'set' && COMMANDS.indexOf(cmd) < 0) return Promise.resolve(false);
        commandId++;
        var entry = { id: commandId, cmd: cmd, at: Date.now() };
        if (values) entry.values = values;
        commands.push(entry);
        if (commands.length > 20) commands.shift();
        var list = waiting;
        waiting = [];
        list.forEach(function (w) { w(); });
        return Promise.resolve(true);
    }

    // Gallery settings reach a gallery on screen at once, otherwise with its next heartbeat.
    function setGallery(values) {
        if (!Object.keys(values).length) return;
        if (galleryActive()) { command('set', values); return; }
        pendingGallery = deepMerge(pendingGallery || {}, values);
        note('info', 'Gallery settings kept until the gallery runs');
    }

    function changeSettings(parts) {
        if (Object.keys(parts.shard).length) applySettings(parts.shard);
        setGallery(parts.gallery);
    }

    // ---- MQTT ----------------------------------------------------------------------------------------

    function nodeId() { return 'artgallerytb_' + cfg.mqtt.prefix.replace(/[^A-Za-z0-9]/g, '_'); }

    function publishState() {
        if (!mqtt || !mqtt.connected) return;
        var p = cfg.mqtt.prefix;
        if (state.screen !== null) mqtt.publish(p + '/screen', onOffText(state.screen), true);
        if (state.artMode !== null) mqtt.publish(p + '/artmode', onOffText(state.artMode), true);
        state.publishedActive = galleryActive();
        mqtt.publish(p + '/gallery', onOffText(state.publishedActive), true);
        mqtt.publish(p + '/artwork', state.artwork || { title: '' }, true);
        var all = { shard: {}, gallery: state.gallery };
        SETTINGS.forEach(function (s) {
            var source = s.owner === 'shard' ? cfg : state.gallery;
            if (!source) return;
            var value = s.read(source);
            if (s.owner === 'shard') all.shard[s.key] = value;
            mqtt.publish(p + '/state/' + s.key, value, true);
        });
        mqtt.publish(p + '/settings', all, true);
    }

    function discovery() {
        var p = cfg.mqtt.prefix, id = nodeId();
        var device = { identifiers: [id], name: 'ArtGalleryTB', manufacturer: 'ArtGalleryTB', model: 'Samsung TV with Vetro', sw_version: VERSION };
        var base = { availability_topic: p + '/availability', device: device };
        function entity(kind, key, extra) {
            var c = clone(base);
            Object.keys(extra).forEach(function (k) { c[k] = extra[k]; });
            c.unique_id = id + '_' + key;
            mqtt.publish('homeassistant/' + kind + '/' + id + '/' + key + '/config', c, true);
        }
        entity('switch', 'screen', { name: 'Screen', command_topic: p + '/screen/set', state_topic: p + '/screen', icon: 'mdi:television' });
        entity('binary_sensor', 'artmode', { name: 'Art Mode', state_topic: p + '/artmode', icon: 'mdi:image-frame' });
        entity('binary_sensor', 'gallery', { name: 'Gallery on screen', state_topic: p + '/gallery', icon: 'mdi:palette' });
        entity('sensor', 'artwork', { name: 'Artwork', state_topic: p + '/artwork', value_template: '{{ value_json.title }}', json_attributes_topic: p + '/artwork', icon: 'mdi:image' });
        [['start', 'Start gallery'], ['next', 'Next picture'], ['previous', 'Previous picture'], ['info', 'Show or hide picture info'],
            ['shuffle', 'Shuffle'], ['reload', 'Reload pictures'], ['off', 'Turn the TV off']].forEach(function (b) {
            entity('button', b[0], { name: b[1], command_topic: p + '/command', payload_press: b[0] });
        });
        SETTINGS.forEach(function (s) {
            var e = { name: s.name, icon: s.icon, command_topic: p + '/set/' + s.key, state_topic: p + '/state/' + s.key, entity_category: 'config' };
            if (s.kind === 'number') { e.min = s.min; e.max = s.max; e.step = s.step; e.mode = 'box'; e.unit_of_measurement = s.unit; }
            if (s.kind === 'select') e.options = s.options;
            if (s.kind === 'text' && s.pattern) e.pattern = s.pattern;
            if (s.key === 'info' || s.key === 'brightness') delete e.entity_category;
            entity(s.kind, s.key, e);
        });
    }

    function startMqtt() {
        stopMqtt();
        var q = cfg.mqtt;
        if (!q.enabled || !q.host) return;
        var p = q.prefix;
        mqtt = new Mqtt.Client({
            host: q.host, port: q.port, username: q.username, password: q.password, keepalive: 60,
            clientId: 'artgallerytb-' + Math.random().toString(16).slice(2, 10),
            will: { topic: p + '/availability', payload: 'offline', retain: true }
        });
        var topics = [p + '/command', p + '/screen/set', p + '/motion', p + '/set', p + '/set/+'];
        if (q.motionTopic && topics.indexOf(q.motionTopic) < 0) topics.push(q.motionTopic);
        mqtt.subscribe(topics);
        mqtt.on('connect', function () {
            note('info', 'MQTT connected to ' + q.host + ':' + q.port);
            mqtt.publish(p + '/availability', 'online', true);
            if (q.discovery) discovery();
            publishState();
        });
        mqtt.on('close', function () { note('warn', 'MQTT connection lost: ' + (mqtt && mqtt.error || 'closed')); });
        mqtt.on('message', function (t, payload, retained) {
            if (t === p + '/command') {
                if (!retained) command(payload.trim().toLowerCase()).then(null, function () {});
            } else if (t === p + '/set' || t.indexOf(p + '/set/') === 0) {
                // Retained settings would come back at every connect and undo later changes.
                if (retained) return;
                try {
                    var json;
                    if (t === p + '/set') {
                        try { json = JSON.parse(payload); } catch (x) { throw bad('Expected JSON'); }
                    } else {
                        var s = settingByKey(t.slice(p.length + 5));
                        if (!s) throw bad('Unknown setting ' + t);
                        json = {};
                        json[s.key] = payload;
                    }
                    changeSettings(splitSettings(json));
                } catch (e) { note('warn', 'MQTT ' + t + ': ' + e.message); }
            } else if (t === p + '/screen/set') {
                if (retained) return;
                var on = motionValue(payload);
                if (on !== null) setScreen(on, 'mqtt').then(null, function (e) { note('error', e.message); });
            } else {
                motion(motionValue(payload));
            }
        });
    }

    function stopMqtt() {
        if (!mqtt) return;
        mqtt.end({ topic: cfg.mqtt.prefix + '/availability', payload: 'offline', retain: true });
        mqtt = null;
    }

    function mqttStatus() {
        if (!cfg.mqtt.enabled) return { state: 'off' };
        if (!cfg.mqtt.host) return { state: 'incomplete' };
        if (!mqtt) return { state: 'off' };
        return { state: mqtt.connected ? 'connected' : 'connecting', error: mqtt.error };
    }

    function applySettings(update) {
        var next = merge(update, cfg);
        var mqttChanged = JSON.stringify(next.mqtt) !== JSON.stringify(cfg.mqtt);
        if (next.motion.enabled && !cfg.motion.enabled) state.lastMotionAt = Date.now();
        cfg = next;
        save();
        if (mqttChanged && running) startMqtt();
        schedulePoll();
        publishState();
        return status();
    }

    function status() {
        return {
            app: 'artgallerytb', version: VERSION, artMode: state.artMode, screen: state.screen, screenOffBy: state.screenOffBy,
            galleryActive: galleryActive(), night: nightNow(), motion: state.motion,
            motionIdleSeconds: Math.round((Date.now() - state.lastMotionAt) / 1000),
            apps: state.apps, artwork: state.artwork, gallery: state.gallery, mqtt: mqttStatus(), settings: visible(cfg)
        };
    }

    function schedulePoll() {
        clearInterval(poller);
        if (!running) return;
        // Art Mode has to be noticed quickly only when the gallery replaces it or turns the TV off.
        poller = setInterval(function () { readTv(); }, cfg.replaceArtMode || cfg.powerOff ? 2500 : 10000);
    }

    // ---- HTTP: the gallery on the TV ----------------------------------------------------------------

    var ARTWORK_FIELDS = { title: 200, artist: 200, date: 80, museum: 120, origin: 120, medium: 200, size: 200, credit: 300, image: 500 };

    function artworkReport(a) {
        var out = {};
        Object.keys(ARTWORK_FIELDS).forEach(function (k) { out[k] = String(a[k] || '').slice(0, ARTWORK_FIELDS[k]); });
        return out;
    }

    // What the gallery reports about its settings, checked and cut to size.
    function galleryReport(g) {
        return {
            brightness: +g.brightness || 100, brightnessEnabled: !!g.brightnessEnabled, interval: +g.interval || 30,
            matColor: +g.matColor || 0, frameStyle: String(g.frameStyle || '').slice(0, 40), randomMatColor: !!g.randomMatColor,
            language: String(g.language || 'auto').slice(0, 10), info: !!g.info,
            museums: Array.isArray(g.museums) ? g.museums.slice(0, 50).map(function (m) { return String(m).slice(0, 40); }) : []
        };
    }

    function allowedOrigin(origin) {
        if (!origin || origin === 'null' || origin === 'file://') return true;
        return /^https:\/\/(cdn\.jsdelivr\.net|dchwilk\.github\.io)$/.test(origin) || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
    }

    function readBody(req, done) {
        var chunks = [], size = 0;
        req.on('data', function (c) {
            size += c.length;
            if (size > 16384) { req.destroy(); return; }
            chunks.push(c);
        });
        req.on('end', function () {
            var body = {};
            try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; } catch (e) { body = null; }
            done(body);
        });
        req.on('error', function () { done(null); });
    }

    function send(res, code, data, headers) {
        var text = JSON.stringify(data);
        var h = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
        Object.keys(headers || {}).forEach(function (k) { h[k] = headers[k]; });
        res.writeHead(code, h);
        res.end(text);
    }

    function answer(res, promise, cors) {
        Promise.resolve(promise).then(function (data) { send(res, 200, data, cors); }, function (e) {
            send(res, e && e.status || 500, { error: String(e && e.message || e) }, cors);
        });
    }

    function galleryRequest(req, res) {
        var origin = req.headers.origin;
        // The Host check keeps out pages that point a domain of their own at 127.0.0.1.
        var host = String(req.headers.host || '').replace(/:\d+$/, '');
        if ((host !== '127.0.0.1' && host !== 'localhost') || !allowedOrigin(origin)) { send(res, 403, { error: 'Not allowed' }); return; }
        var cors = origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET, POST', 'Vary': 'Origin' } : {};
        if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
        var url = req.url.split('?'), route = url[0], query = url[1] || '';
        if (req.method === 'GET' && route === '/v1/status') { send(res, 200, status(), cors); return; }
        if (req.method === 'GET' && route === '/v1/commands') {
            // Without "after" (a gallery that just started) or with an "after" from before a restart of this
            // Shard, the answer only tells where the list stands.
            var match = /after=(\d+)/.exec(query);
            var after = match ? +match[1] : -1;
            var reply = function () {
                if (res.finished) return;
                send(res, 200, { last: commandId, commands: commands.filter(function (c) { return c.id > after && Date.now() - c.at < 60000; }) }, cors);
            };
            if (after < 0 || after > commandId) { after = commandId; reply(); return; }
            if (commandId > after) { reply(); return; }
            waiting.push(reply);
            var timer = setTimeout(function () { waiting = waiting.filter(function (w) { return w !== reply; }); reply(); }, 25000);
            req.on('close', function () { clearTimeout(timer); waiting = waiting.filter(function (w) { return w !== reply; }); });
            return;
        }
        if (req.method !== 'POST') { send(res, 404, { error: 'Not found' }, cors); return; }
        readBody(req, function (body) {
            try { galleryPost(route, body, res, cors); } catch (e) { send(res, 500, { error: 'Internal error' }, cors); }
        });
    }

    function galleryPost(route, body, res, cors) {
            if (!body) { send(res, 400, { error: 'Body must be JSON' }, cors); return; }
            if (route === '/v1/heartbeat') {
                var wasActive = galleryActive();
                if (state.galleryVisible && !body.visible) state.hiddenAt = Date.now();
                state.galleryVisible = !!body.visible;
                if (body.visible) {
                    state.lastVisibleAt = Date.now();
                    if (!wasActive) state.lastMotionAt = Date.now();
                }
                if (body.artwork && typeof body.artwork === 'object') state.artwork = artworkReport(body.artwork);
                if (body.settings && typeof body.settings === 'object') state.gallery = galleryReport(body.settings);
                if (wasActive !== galleryActive() || body.artwork || body.settings) publishState();
                var reply = status();
                if (pendingGallery && body.visible) { reply.apply = pendingGallery; pendingGallery = null; }
                send(res, 200, reply, cors);
            } else if (route === '/v1/screen') {
                answer(res, setScreen(!!body.on, 'gallery').then(status), cors);
            } else if (route === '/v1/settings') {
                // The gallery may change what it shows, not the broker.
                var update = { replaceArtMode: body.replaceArtMode, powerOff: body.powerOff, motion: body.motion, night: body.night };
                answer(res, new Promise(function (ok) { ok(applySettings(update)); }), cors);
            } else {
                send(res, 404, { error: 'Not found' }, cors);
            }
    }

    // ---- dashboard ---------------------------------------------------------------------------------

    var page = null;
    function uiPage() {
        if (page) return page;
        var places = [path.join(__dirname, 'ui.html'), path.join(ctx.dir || '', 'ui.html')];
        for (var i = 0; i < places.length; i++) {
            try { page = fs.readFileSync(places[i], 'utf8'); return page; } catch (e) { /* next */ }
        }
        return '<!doctype html><meta charset="utf-8"><p>ui.html is missing from the Shard folder.</p>';
    }

    function action(name) {
        if (name === 'screenOff') return setScreen(false, 'dashboard');
        if (name === 'screenOn') return setScreen(true, 'dashboard');
        if (name === 'start') return launchGallery('dashboard');
        if (COMMANDS.indexOf(name) >= 0) return command(name);
        return Promise.reject(bad('Unknown action'));
    }

    function rows() {
        return [
            { id: 'start', label: 'Start the gallery' },
            { id: 'screen', label: 'Screen', value: state.screen === false ? 'off' : 'on' },
            { id: 'artmode', label: 'Instead of Art Mode', value: cfg.replaceArtMode ? 'on' : 'off' },
            { id: 'next', label: 'Next picture' }
        ];
    }

    return {
        start: function () {
            running = true;
            server = http.createServer(function (req, res) {
                try { galleryRequest(req, res); } catch (e) { try { send(res, 500, { error: 'Internal error' }); } catch (x) { /* gone */ } }
            });
            server.on('error', function (e) { note('error', 'Port ' + apiPort + ': ' + e.message); });
            // Open connections would keep reaching this instance after stop(): they are closed there.
            server.on('connection', function (socket) {
                sockets.push(socket);
                socket.on('close', function () { sockets = sockets.filter(function (s) { return s !== socket; }); });
            });
            server.listen(apiPort, '127.0.0.1');
            readClock();
            findApps();
            readTv();
            schedulePoll();
            ticker = setInterval(function () {
                try { tick(); } catch (e) { note('error', e.message); }
                if (localMinutes() % 60 === 0) readClock();
            }, 15000);
            startMqtt();
            note('info', 'Started');
        },
        stop: function () {
            running = false;
            clearInterval(poller);
            clearInterval(ticker);
            poller = ticker = null;
            stopMqtt();
            waiting.forEach(function (w) { try { w(); } catch (e) { /* closed */ } });
            waiting = [];
            if (server) { try { server.close(); } catch (e) { /* closed */ } server = null; }
            sockets.forEach(function (s) { try { s.destroy(); } catch (e) { /* gone */ } });
            sockets = [];
            // A screen this Shard turned off does not stay dark when it is switched off.
            if (state.screenOffBy) exec(DISPLAY + 'ChangeState s lcdon', 6000).then(null, function () {});
        },
        status: function () {
            var s = mqttStatus();
            return {
                artMode: state.artMode, screen: state.screen, gallery: galleryActive(),
                mqtt: s.state + (s.error ? ' (' + s.error + ')' : ''), app: state.apps.wgt ? WGT_APP : (state.apps.tizenbrew || 'not found')
            };
        },
        route: function (req, res, sub) {
            if (sub === 'ui') {
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
                res.end(uiPage());
                return true;
            }
            if (sub === 'state' && req.method === 'GET') { send(res, 200, { status: status(), log: log }); return true; }
            if ((sub === 'settings' || sub === 'action') && req.method === 'POST') {
                readBody(req, function (body) {
                    if (!body) { send(res, 400, { error: 'Body must be JSON' }); return; }
                    if (sub === 'settings') answer(res, new Promise(function (ok) { ok(applySettings(body)); }));
                    else answer(res, action(String(body.action || '')).then(function () { return status(); }));
                });
                return true;
            }
            return false;
        },
        card: function () {
            return { rows: rows(), note: state.artMode ? 'Art Mode is on' : (galleryActive() ? 'Gallery on screen' : '') };
        },
        cardSelect: function (rowId) {
            var done;
            if (rowId === 'start') done = launchGallery('Control center');
            else if (rowId === 'screen') done = setScreen(state.screen === false, 'Control center');
            else if (rowId === 'artmode') { applySettings({ replaceArtMode: !cfg.replaceArtMode }); done = Promise.resolve(true); }
            else if (rowId === 'next') done = command('next');
            else return Promise.resolve({ ok: false, note: 'Unknown row' });
            return done.then(function () { return { ok: true, rows: rows() }; }, function (e) { return { ok: false, note: String(e.message).slice(0, 80) }; });
        }
    };
};

module.exports.motionValue = motionValue;
module.exports.inWindow = inWindow;
module.exports.merge = merge;
module.exports.splitSettings = splitSettings;
module.exports.SETTINGS = SETTINGS;
module.exports.DEFAULTS = DEFAULTS;
