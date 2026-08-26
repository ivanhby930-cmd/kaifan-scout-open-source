let crcTable;

function table() {
  if (crcTable) return crcTable;
  crcTable = new Uint32Array(256);
  for (let value = 0; value < 256; value += 1) {
    let current = value;
    for (let bit = 0; bit < 8; bit += 1) {
      current = current & 1 ? 0xedb88320 ^ (current >>> 1) : current >>> 1;
    }
    crcTable[value] = current >>> 0;
  }
  return crcTable;
}

function utf8(value) {
  const source = String(value);
  if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(source);
  const encoded = unescape(encodeURIComponent(source));
  const bytes = new Uint8Array(encoded.length);
  for (let index = 0; index < encoded.length; index += 1) bytes[index] = encoded.charCodeAt(index);
  return bytes;
}

function crc32(bytes) {
  const values = table();
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    crc = values[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function join(parts) {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(size);
  let offset = 0;
  parts.forEach((part) => {
    result.set(part, offset);
    offset += part.length;
  });
  return result;
}

function dosDateTime(value) {
  const date = new Date(value || Date.now());
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

function header(size) {
  return new Uint8Array(size);
}

function u16(view, offset, value) {
  view.setUint16(offset, value, true);
}

function u32(view, offset, value) {
  view.setUint32(offset, value >>> 0, true);
}

function buildZip(files, now = new Date()) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const stamp = dosDateTime(now);
  Object.keys(files).forEach((filename) => {
    const name = utf8(filename);
    const content = files[filename] instanceof Uint8Array ? files[filename] : utf8(files[filename]);
    const checksum = crc32(content);

    const localHeader = header(30);
    const localView = new DataView(localHeader.buffer);
    u32(localView, 0, 0x04034b50);
    u16(localView, 4, 20);
    u16(localView, 6, 0x0800);
    u16(localView, 8, 0);
    u16(localView, 10, stamp.time);
    u16(localView, 12, stamp.date);
    u32(localView, 14, checksum);
    u32(localView, 18, content.length);
    u32(localView, 22, content.length);
    u16(localView, 26, name.length);
    u16(localView, 28, 0);
    const local = join([localHeader, name, content]);
    localParts.push(local);

    const centralHeader = header(46);
    const centralView = new DataView(centralHeader.buffer);
    u32(centralView, 0, 0x02014b50);
    u16(centralView, 4, 20);
    u16(centralView, 6, 20);
    u16(centralView, 8, 0x0800);
    u16(centralView, 10, 0);
    u16(centralView, 12, stamp.time);
    u16(centralView, 14, stamp.date);
    u32(centralView, 16, checksum);
    u32(centralView, 20, content.length);
    u32(centralView, 24, content.length);
    u16(centralView, 28, name.length);
    u16(centralView, 30, 0);
    u16(centralView, 32, 0);
    u16(centralView, 34, 0);
    u16(centralView, 36, 0);
    u32(centralView, 38, 0);
    u32(centralView, 42, offset);
    centralParts.push(join([centralHeader, name]));
    offset += local.length;
  });

  const localData = join(localParts);
  const centralData = join(centralParts);
  const end = header(22);
  const endView = new DataView(end.buffer);
  u32(endView, 0, 0x06054b50);
  u16(endView, 4, 0);
  u16(endView, 6, 0);
  u16(endView, 8, centralParts.length);
  u16(endView, 10, centralParts.length);
  u32(endView, 12, centralData.length);
  u32(endView, 16, localData.length);
  u16(endView, 20, 0);
  return join([localData, centralData, end]);
}

module.exports = {
  utf8,
  crc32,
  buildZip,
};

