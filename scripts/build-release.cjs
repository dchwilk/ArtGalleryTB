// Builds the release files into build/:
//   ArtGalleryTB-<version>.wgt          the TV app (unsigned; Apps2Samsung or Tizen Studio sign it for the TV)
//   artgallerytb-<version>.vplugin      the Vetro Shard, as Vetro's "Install from a file" reads it
// Usage: node scripts/build-release.cjs [--check]
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'build');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const check = process.argv.includes('--check');
const errors = [];

// ---- WGT: a zip file -------------------------------------------------------------------------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function zip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  // A fixed date keeps the file the same for the same content.
  const dosTime = 0, dosDate = (2026 - 1980) << 9 | 1 << 5 | 1;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const stored = deflated.length >= data.length;
    const body = stored ? data : deflated;
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(stored ? 0 : 8, 8); local.writeUInt16LE(dosTime, 10); local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(stored ? 0 : 8, 10); central.writeUInt16LE(dosTime, 12); central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, body);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

function filesIn(dir, prefix) {
  return fs.readdirSync(dir).sort().flatMap(name => {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) return filesIn(full, prefix + name + '/');
    return [{ name: prefix + name, data: fs.readFileSync(full) }];
  });
}

// Tizen wants three numbers: 0.6.0-beta.1 becomes 0.6.0.
const wgtVersion = pkg.version.replace(/[-+].*$/, '');
if (!/^\d+\.\d+\.\d+$/.test(wgtVersion)) errors.push('package.json version does not start with three numbers');
const config = fs.readFileSync(path.join(root, 'tizen/config.xml'), 'utf8').replace('@VERSION@', wgtVersion);
const wgt = zip([
  { name: 'config.xml', data: Buffer.from(config, 'utf8') },
  { name: 'icon.png', data: fs.readFileSync(path.join(root, 'tizen/icon.png')) },
  { name: 'LICENSE', data: fs.readFileSync(path.join(root, 'LICENSE')) },
  ...filesIn(path.join(root, 'app'), 'app/')
]);

// ---- Vetro Shard: the bundle format of vetro-plugin.cjs pack ---------------------------------------

const shardDir = path.join(root, 'vetro/artgallerytb');
const manifest = JSON.parse(fs.readFileSync(path.join(shardDir, 'manifest.json'), 'utf8'));
const shardFiles = {};
for (const name of fs.readdirSync(shardDir).sort()) {
  if (name === 'manifest.json' || name === 'config.json' || name.startsWith('.')) continue;
  const buf = fs.readFileSync(path.join(shardDir, name));
  if (buf.includes(0)) errors.push('Shard: ' + name + ' is binary');
  shardFiles[name] = buf.toString('utf8');
}
const total = Object.values(shardFiles).reduce((n, t) => n + Buffer.byteLength(t), 0);
if (Object.keys(shardFiles).length > 20) errors.push('Shard: more than 20 files');
if (total > 512 * 1024) errors.push('Shard: more than 512 KB');
if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) errors.push('Shard: version must look like 1.2.3');
if (manifest.version !== wgtVersion) errors.push('Shard version ' + manifest.version + ' differs from the app version ' + wgtVersion);
if (!/^#{1,6}\s+Commands\b/mi.test(shardFiles['README.md'] || '')) errors.push('Shard: README.md needs a "Commands it runs" section');
let acorn = null;
try { acorn = require('acorn'); } catch (e) { console.log('acorn is not installed: the ES5 check is skipped'); }
for (const [name, text] of Object.entries(shardFiles)) {
  if (!name.endsWith('.js')) continue;
  if (/\beval\s*\(|\bnew\s+Function\b/.test(text)) errors.push('Shard: ' + name + ' uses eval or new Function');
  if (acorn) {
    try { acorn.parse(text, { ecmaVersion: 5, allowReturnOutsideFunction: true }); }
    catch (e) { errors.push('Shard: ' + name + ' is not ES5: ' + e.message); }
  }
}
const vplugin = JSON.stringify({ format: 'vetro-plugin', version: 1, manifest, files: shardFiles }) + '\n';

if (errors.length) {
  console.error(errors.map(e => '  ' + e).join('\n'));
  process.exit(1);
}
if (check) { console.log('Release files check out.'); process.exit(0); }
fs.mkdirSync(out, { recursive: true });
const wgtName = 'ArtGalleryTB-' + pkg.version + '.wgt';
const shardName = 'artgallerytb-' + pkg.version + '.vplugin';
fs.writeFileSync(path.join(out, wgtName), wgt);
fs.writeFileSync(path.join(out, shardName), vplugin);
console.log('build/' + wgtName + ' (' + Math.round(wgt.length / 1024) + ' KB)');
console.log('build/' + shardName + ' (' + Math.round(vplugin.length / 1024) + ' KB)');
