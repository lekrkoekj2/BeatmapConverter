// Reading and writing ZIP files with the browser's own (de)compression, so no library is needed.

const crcTable = new Uint32Array(256).map((_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});
function crc32(bytes) {
  let crc = -1;
  for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255];
  return ~crc >>> 0;
}

const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

function decodeName(bytes, isUtf8) {
  try {
    return new TextDecoder("utf-8", { fatal: !isUtf8 }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** @returns {Promise<Map<string, Uint8Array>>} every file in the ZIP, by path */
export async function readZip(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("This isn't a ZIP file, or it's damaged.");

  const files = new Map();
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new Error("This ZIP file is damaged.");
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packedSize = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = decodeName(bytes.subarray(at + 46, at + 46 + nameLength), flags & 0x800).replaceAll("\\", "/");
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);

    if (name.endsWith("/") || name.startsWith("/") || name.split("/").includes("..")) continue;
    if (flags & 1) throw new Error("This ZIP file has a password. Remove it and try again.");
    if (packedSize === 0xffffffff || local === 0xffffffff) throw new Error("ZIP64 files aren't supported. Make a normal ZIP file of the map.");

    if (local + 30 > bytes.length) throw new Error("This ZIP file is damaged.");
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const packed = bytes.subarray(start, start + packedSize);
    let data;
    if (method === 0) data = packed;
    else if (method === 8) data = await pipe(packed, new DecompressionStream("deflate-raw")).catch(() => null);
    else throw new Error(`"${name}" uses a compression method that isn't supported. Make a normal ZIP file of the map.`);
    if (!data || crc32(data) !== crc) throw new Error(`"${name}" in the ZIP file is damaged.`);
    files.set(name, data);
  }
  return files;
}

const STORED = /\.(egg|ogg|wav|mp3|mp4|webm|png|jpe?g|gif|zip)$/i; // already compressed, or needed as is

/** @param {Map<string, Uint8Array>} files */
export async function writeZip(files) {
  const parts = [], directory = [];
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  let offset = 0;

  for (const [path, data] of files) {
    const name = new TextEncoder().encode(path);
    const store = STORED.test(path);
    const packed = store ? data : await pipe(data, new CompressionStream("deflate-raw"));
    // The fields that the local header and the directory entry share
    const shared = new DataView(new ArrayBuffer(26));
    shared.setUint16(0, 20, true);
    shared.setUint16(2, 0x800, true); // UTF-8 names
    shared.setUint16(4, store ? 0 : 8, true);
    shared.setUint16(6, time, true);
    shared.setUint16(8, date, true);
    shared.setUint32(10, crc32(data), true);
    shared.setUint32(14, packed.length, true);
    shared.setUint32(18, data.length, true);
    shared.setUint16(22, name.length, true);
    const signature = (value) => new Uint8Array(new Uint32Array([value]).buffer);

    parts.push(signature(0x04034b50), shared.buffer, name, packed);
    const tail = new DataView(new ArrayBuffer(14));
    tail.setUint32(10, offset, true);
    directory.push(signature(0x02014b50), new Uint8Array([20, 0]), shared.buffer, tail.buffer, name);
    offset += 30 + name.length + packed.length;
  }

  const directorySize = directory.reduce((sum, part) => sum + part.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.size, true);
  end.setUint16(10, files.size, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, end.buffer], { type: "application/zip" });
}
