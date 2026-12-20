import zlib from "node:zlib";
import { AIR, fs, path } from "./runtime.js";

class Reader {
  constructor(buffer) {
    this.buffer = buffer;
    this.offset = 0;
  }

  u8() {
    const value = this.buffer[this.offset];
    this.offset += 1;
    return value;
  }

  i8() {
    const value = this.buffer.readInt8(this.offset);
    this.offset += 1;
    return value;
  }

  i16() {
    const value = this.buffer.readInt16BE(this.offset);
    this.offset += 2;
    return value;
  }

  i32() {
    const value = this.buffer.readInt32BE(this.offset);
    this.offset += 4;
    return value;
  }

  i64() {
    const value = this.buffer.readBigInt64BE(this.offset);
    this.offset += 8;
    return value;
  }

  string() {
    const length = this.buffer.readUInt16BE(this.offset);
    this.offset += 2;
    const value = this.buffer.subarray(this.offset, this.offset + length).toString("utf8");
    this.offset += length;
    return value;
  }
}

function readPayload(reader, type) {
  if (type === 1) return reader.i8();
  if (type === 2) return reader.i16();
  if (type === 3) return reader.i32();
  if (type === 4) return reader.i64();
  if (type === 5) {
    const value = reader.buffer.readFloatBE(reader.offset);
    reader.offset += 4;
    return value;
  }
  if (type === 6) {
    const value = reader.buffer.readDoubleBE(reader.offset);
    reader.offset += 8;
    return value;
  }
  if (type === 7) {
    const length = reader.i32();
    const value = reader.buffer.subarray(reader.offset, reader.offset + length);
    reader.offset += length;
    return value;
  }
  if (type === 8) return reader.string();
  if (type === 9) {
    const elementType = reader.u8();
    const length = reader.i32();
    const items = [];
    for (let i = 0; i < length; i += 1) items.push(readPayload(reader, elementType));
    return items;
  }
  if (type === 10) {
    const object = {};
    while (true) {
      const next = reader.u8();
      if (next === 0) break;
      const name = reader.string();
      object[name] = readPayload(reader, next);
    }
    return object;
  }
  if (type === 11) {
    const length = reader.i32();
    const items = [];
    for (let i = 0; i < length; i += 1) items.push(reader.i32());
    return items;
  }
  if (type === 12) {
    const length = reader.i32();
    const items = [];
    for (let i = 0; i < length; i += 1) items.push(reader.i64());
    return items;
  }
  throw new Error(`Unsupported NBT tag ${type}`);
}

export function parseNbt(buffer) {
  const reader = new Reader(buffer);
  const type = reader.u8();
  if (type === 0) return null;
  reader.string();
  return readPayload(reader, type);
}

function decompressChunk(compression, payload) {
  if (compression === 1) return zlib.gunzipSync(payload);
  if (compression === 2) return zlib.inflateSync(payload);
  if (compression === 3) return payload;
  const error = new Error(`Unsupported chunk compression type ${compression}`);
  error.code = "unsupported-chunk-compression";
  throw error;
}

function paletteName(entry) {
  if (!entry) return AIR;
  if (typeof entry === "string") return entry;
  return entry.Name || entry.name || entry.id || AIR;
}

function bitsForPalette(size) {
  if (size <= 1) return 0;
  return Math.max(4, Math.ceil(Math.log2(size)));
}

function blockIndexInSection(localX, localY, localZ) {
  return (localY * 16 + localZ) * 16 + localX;
}

function readPackedIndex(data, index, bits) {
  if (!bits || !data || data.length === 0) return 0;
  const perLong = Math.floor(64 / bits);
  const longIndex = Math.floor(index / perLong);
  const offset = (index % perLong) * bits;
  const raw = data[longIndex];
  const unsigned = BigInt.asUintN(64, typeof raw === "bigint" ? raw : BigInt(raw));
  return Number((unsigned >> BigInt(offset)) & ((1n << BigInt(bits)) - 1n));
}

export function blockIdFromChunk(chunk, x, y, z) {
  const sections = chunk?.sections || [];
  const sectionY = Math.floor(y / 16);
  const section = sections.find((item) => Number(item.Y) === sectionY);
  if (!section?.block_states) return AIR;
  const palette = section.block_states.palette || [];
  if (!palette.length) return AIR;
  const localX = ((x % 16) + 16) % 16;
  const localY = ((y % 16) + 16) % 16;
  const localZ = ((z % 16) + 16) % 16;
  const packed = readPackedIndex(
    section.block_states.data,
    blockIndexInSection(localX, localY, localZ),
    bitsForPalette(palette.length),
  );
  return paletteName(palette[packed] ?? palette[0]);
}

function regionFileName(chunkX, chunkZ) {
  return `r.${Math.floor(chunkX / 32)}.${Math.floor(chunkZ / 32)}.mca`;
}

export function overworldRegionDir(worldPath) {
  const modern = path.join(worldPath, "dimensions", "minecraft", "overworld", "region");
  const legacy = path.join(worldPath, "region");
  return { modern, legacy };
}

async function readRegionChunk(regionPath, chunkX, chunkZ) {
  const buffer = await fs.readFile(regionPath);
  const localX = ((chunkX % 32) + 32) % 32;
  const localZ = ((chunkZ % 32) + 32) % 32;
  const headerIndex = 4 * (localX + localZ * 32);
  const offset = buffer.readUIntBE(headerIndex, 3);
  const sectors = buffer[headerIndex + 3];
  if (!offset || !sectors) return null;
  const start = offset * 4096;
  const length = buffer.readUInt32BE(start);
  const compression = buffer[start + 4];
  const payload = buffer.subarray(start + 5, start + 4 + length);
  return parseNbt(decompressChunk(compression, payload));
}

export async function loadChunk(worldPath, chunkX, chunkZ) {
  const dirs = overworldRegionDir(worldPath);
  const fileName = regionFileName(chunkX, chunkZ);
  const candidates = [path.join(dirs.modern, fileName), path.join(dirs.legacy, fileName)];
  for (const candidate of candidates) {
    try {
      const chunk = await readRegionChunk(candidate, chunkX, chunkZ);
      if (chunk) return chunk;
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      throw error;
    }
  }
  return null;
}

export function chunkStatus(chunk) {
  return chunk?.status || chunk?.Status || null;
}

export async function cutRegionFromWorld(worldPath, region) {
  const chunks = new Map();
  const missing = [];
  const incomplete = [];
  const minChunkX = Math.floor(region.originX / 16);
  const maxChunkX = Math.floor((region.originX + region.sizeX - 1) / 16);
  const minChunkZ = Math.floor(region.originZ / 16);
  const maxChunkZ = Math.floor((region.originZ + region.sizeZ - 1) / 16);

  for (let chunkX = minChunkX; chunkX <= maxChunkX; chunkX += 1) {
    for (let chunkZ = minChunkZ; chunkZ <= maxChunkZ; chunkZ += 1) {
      const chunk = await loadChunk(worldPath, chunkX, chunkZ);
      if (!chunk) {
        missing.push(`${chunkX},${chunkZ}`);
        continue;
      }
      const status = chunkStatus(chunk);
      if (status && status !== "minecraft:full") incomplete.push(`${chunkX},${chunkZ}:${status}`);
      chunks.set(`${chunkX},${chunkZ}`, chunk);
    }
  }

  if (missing.length || incomplete.length) {
    const error = new Error(
      missing.length
        ? `Generated world is missing chunks ${missing.join(", ")}.`
        : `Generated chunks are not full yet: ${incomplete.join(", ")}.`,
    );
    error.code = "generator-crash";
    error.transient = true;
    throw error;
  }

  const palette = [];
  const paletteIndex = new Map();
  const indices = [];
  function indexFor(blockId) {
    if (!paletteIndex.has(blockId)) {
      paletteIndex.set(blockId, palette.length);
      palette.push(blockId);
    }
    return paletteIndex.get(blockId);
  }

  for (let x = region.originX; x < region.originX + region.sizeX; x += 1) {
    for (let z = region.originZ; z < region.originZ + region.sizeZ; z += 1) {
      const chunkX = Math.floor(x / 16);
      const chunkZ = Math.floor(z / 16);
      const chunk = chunks.get(`${chunkX},${chunkZ}`);
      for (let y = region.originY; y < region.originY + region.sizeY; y += 1) {
        indices.push(indexFor(blockIdFromChunk(chunk, x, y, z)));
      }
    }
  }

  return { palette, indices };
}
