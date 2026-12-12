// A ZIP file with nothing compressed: enough for the formats that are zips (PowerPoint), and small enough to read at a glance.
const text = (value) => new TextEncoder().encode(value);

const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // a fixed date keeps the file the same each time
const WRITE = { 2: "setUint16", 4: "setUint32" };

/** @param {{ name: string, data: Uint8Array | string }[]} files   in this order: a format may want its first entry first */
export function buildZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  const record = (size, fill) => {
    const bytes = new Uint8Array(size);
    const view = new DataView(bytes.buffer);
    fill((at, width, value) => view[WRITE[width]](at, value, true));
    return bytes;
  };
  for (const file of files) {
    const name = text(file.name);
    const data = typeof file.data === "string" ? text(file.data) : file.data;
    const crc = crc32(data);
    const header = record(30, (put) => {
      put(0, 4, 0x04034b50); put(4, 2, 20); put(6, 2, 0x0800); put(8, 2, 0); put(10, 2, 0); put(12, 2, DOS_DATE);
      put(14, 4, crc); put(18, 4, data.length); put(22, 4, data.length); put(26, 2, name.length); put(28, 2, 0);
    });
    central.push(record(46, (put) => {
      put(0, 4, 0x02014b50); put(4, 2, 20); put(6, 2, 20); put(8, 2, 0x0800); put(10, 2, 0); put(12, 2, 0); put(14, 2, DOS_DATE);
      put(16, 4, crc); put(20, 4, data.length); put(24, 4, data.length); put(28, 2, name.length); put(42, 4, offset);
    }), name);
    parts.push(header, name, data);
    offset += header.length + name.length + data.length;
  }
  const size = central.reduce((sum, part) => sum + part.length, 0);
  const end = record(22, (put) => {
    put(0, 4, 0x06054b50); put(8, 2, files.length); put(10, 2, files.length); put(12, 4, size); put(16, 4, offset);
  });
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of all) (out.set(part, at), (at += part.length));
  return out;
}
