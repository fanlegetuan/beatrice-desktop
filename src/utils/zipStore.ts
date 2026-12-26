/**
 * [INPUT]:  Array of `{ path: string; bytes: Uint8Array }` entries from a picked local folder.
 * [OUTPUT]: Valid uncompressed (STORE, method 0, UTF-8 flag bit 11) ZIP archive bytes (`Uint8Array`)
 *           for uploading local Skill / Plugin directories to the Execution Node without external deps.
 * [POS]:    Pure-TS ZIP STORE builder (`src/utils/zipStore.ts`).
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */

export interface ZipStoreEntry {
  path: string;
  bytes: Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writeU16(view: DataView, offset: number, value: number): void {
  view.setUint16(offset, value & 0xffff, true);
}

function writeU32(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value >>> 0, true);
}

/** Builds a standards-compliant STORE (method 0) ZIP archive from in-memory files. */
export function buildStoreZip(entries: readonly ZipStoreEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const prepared = entries
    .map((e) => {
      const normalized = e.path
        .replace(/\\/g, "/")
        .replace(/^\/+/, "")
        .split("/")
        .filter((seg) => seg && seg !== "." && seg !== "..")
        .join("/");
      return {
        nameBytes: encoder.encode(normalized),
        data: e.bytes,
        crc: crc32(e.bytes),
      };
    })
    .filter((e) => e.nameBytes.length > 0);

  let localTotal = 0;
  let centralTotal = 0;
  for (const item of prepared) {
    localTotal += 30 + item.nameBytes.length + item.data.length;
    centralTotal += 46 + item.nameBytes.length;
  }
  const eocdSize = 22;
  const out = new Uint8Array(localTotal + centralTotal + eocdSize);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  const offsets: number[] = [];
  let cursor = 0;
  for (const item of prepared) {
    offsets.push(cursor);
    writeU32(view, cursor, 0x04034b50); // local file header signature
    writeU16(view, cursor + 4, 20); // version needed: 2.0
    writeU16(view, cursor + 6, 0x0800); // UTF-8 filename flag
    writeU16(view, cursor + 8, 0); // compression method: STORE
    writeU16(view, cursor + 10, 0); // mod time
    writeU16(view, cursor + 12, 0); // mod date
    writeU32(view, cursor + 14, item.crc);
    writeU32(view, cursor + 18, item.data.length);
    writeU32(view, cursor + 22, item.data.length);
    writeU16(view, cursor + 26, item.nameBytes.length);
    writeU16(view, cursor + 28, 0); // extra len
    out.set(item.nameBytes, cursor + 30);
    out.set(item.data, cursor + 30 + item.nameBytes.length);
    cursor += 30 + item.nameBytes.length + item.data.length;
  }

  const centralOffset = cursor;
  for (let i = 0; i < prepared.length; i += 1) {
    const item = prepared[i];
    writeU32(view, cursor, 0x02014b50); // central dir header signature
    writeU16(view, cursor + 4, 20); // version made by
    writeU16(view, cursor + 6, 20); // version needed
    writeU16(view, cursor + 8, 0x0800); // UTF-8 filename flag
    writeU16(view, cursor + 10, 0); // compression method: STORE
    writeU16(view, cursor + 12, 0); // mod time
    writeU16(view, cursor + 14, 0); // mod date
    writeU32(view, cursor + 16, item.crc);
    writeU32(view, cursor + 20, item.data.length);
    writeU32(view, cursor + 24, item.data.length);
    writeU16(view, cursor + 28, item.nameBytes.length);
    writeU16(view, cursor + 30, 0); // extra len
    writeU16(view, cursor + 32, 0); // comment len
    writeU16(view, cursor + 34, 0); // disk number
    writeU16(view, cursor + 36, 0); // internal attrs
    writeU32(view, cursor + 38, 0); // external attrs
    writeU32(view, cursor + 42, offsets[i]);
    out.set(item.nameBytes, cursor + 46);
    cursor += 46 + item.nameBytes.length;
  }

  // End of central directory record
  writeU32(view, cursor, 0x06054b50);
  writeU16(view, cursor + 4, 0);
  writeU16(view, cursor + 6, 0);
  writeU16(view, cursor + 8, prepared.length);
  writeU16(view, cursor + 10, prepared.length);
  writeU32(view, cursor + 12, centralTotal);
  writeU32(view, cursor + 16, centralOffset);
  writeU16(view, cursor + 20, 0);

  return out;
}
