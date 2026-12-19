// Builds the POS download (zip) from a POS source folder, putting in the given public key.
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const SKIP = new Set(['node_modules', 'data', 'dist', 'demo', '.git']);
function collect(dir) {
  const files = [];
  (function walk(d, rel) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (SKIP.has(e.name) || e.name.startsWith('.') || /\.pem$/.test(e.name)) continue;
      const full = path.join(d, e.name), r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walk(full, r); else files.push([r, fs.readFileSync(full), fs.statSync(full).mtime]);
    }
  })(dir, '');
  return files;
}
function zip(entries) {
  const parts = [], central = []; let offset = 0;
  const dos = (d) => [((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff, (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff];
  for (const [name, data, mtime] of entries) {
    const comp = zlib.deflateRawSync(data, { level: 9 }), crc = zlib.crc32(data), nameB = Buffer.from(name, 'utf8'), [t, d] = dos(mtime);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8); h.writeUInt16LE(t, 10); h.writeUInt16LE(d, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nameB.length, 26);
    parts.push(h, nameB, comp);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10); c.writeUInt16LE(t, 12); c.writeUInt16LE(d, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nameB.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, nameB); offset += 30 + nameB.length + comp.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}
function buildPosZip(posDir, publicKeyPem) {
  const entries = collect(posDir).map(([n, d, m]) => ['zynverix-pos/' + n, d, m]);
  entries.push(['zynverix-pos/license-public.pem', Buffer.from(publicKeyPem), new Date()]);
  return zip(entries);
}
module.exports = { buildPosZip };
