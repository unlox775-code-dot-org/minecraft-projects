import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const TAG_END = 0;
const TAG_BYTE = 1;
const TAG_SHORT = 2;
const TAG_INT = 3;
const TAG_LONG = 4;
const TAG_FLOAT = 5;
const TAG_DOUBLE = 6;
const TAG_BYTE_ARRAY = 7;
const TAG_STRING = 8;
const TAG_LIST = 9;
const TAG_COMPOUND = 10;
const TAG_INT_ARRAY = 11;
const TAG_LONG_ARRAY = 12;

function readString(buffer, offset) {
  const length = buffer.readUInt16BE(offset);
  const start = offset + 2;
  const end = start + length;
  return { value: buffer.subarray(start, end).toString("utf8"), offset: end };
}

function readPayload(buffer, offset, type) {
  switch (type) {
    case TAG_BYTE:
      return { value: buffer.readInt8(offset), offset: offset + 1 };
    case TAG_SHORT:
      return { value: buffer.readInt16BE(offset), offset: offset + 2 };
    case TAG_INT:
      return { value: buffer.readInt32BE(offset), offset: offset + 4 };
    case TAG_LONG:
      return { value: buffer.readBigInt64BE(offset), offset: offset + 8 };
    case TAG_FLOAT:
      return { value: buffer.readFloatBE(offset), offset: offset + 4 };
    case TAG_DOUBLE:
      return { value: buffer.readDoubleBE(offset), offset: offset + 8 };
    case TAG_BYTE_ARRAY: {
      const length = buffer.readInt32BE(offset);
      const start = offset + 4;
      return { value: buffer.subarray(start, start + length), offset: start + length };
    }
    case TAG_STRING:
      return readString(buffer, offset);
    case TAG_LIST: {
      const childType = buffer.readUInt8(offset);
      const length = buffer.readInt32BE(offset + 1);
      let cursor = offset + 5;
      const items = [];
      for (let i = 0; i < length; i += 1) {
        const item = readPayload(buffer, cursor, childType);
        items.push(item.value);
        cursor = item.offset;
      }
      return { value: items, offset: cursor };
    }
    case TAG_COMPOUND: {
      const value = {};
      let cursor = offset;
      while (cursor < buffer.length) {
        const childType = buffer.readUInt8(cursor);
        cursor += 1;
        if (childType === TAG_END) break;
        const name = readString(buffer, cursor);
        cursor = name.offset;
        const payload = readPayload(buffer, cursor, childType);
        value[name.value] = payload.value;
        cursor = payload.offset;
      }
      return { value, offset: cursor };
    }
    case TAG_INT_ARRAY: {
      const length = buffer.readInt32BE(offset);
      let cursor = offset + 4;
      const items = [];
      for (let i = 0; i < length; i += 1) {
        items.push(buffer.readInt32BE(cursor));
        cursor += 4;
      }
      return { value: items, offset: cursor };
    }
    case TAG_LONG_ARRAY: {
      const length = buffer.readInt32BE(offset);
      let cursor = offset + 4;
      const items = [];
      for (let i = 0; i < length; i += 1) {
        items.push(buffer.readBigInt64BE(cursor));
        cursor += 8;
      }
      return { value: items, offset: cursor };
    }
    default:
      throw new Error(`Unsupported NBT tag ${type}`);
  }
}

export function parseNbt(buffer) {
  if (!buffer?.length) throw new Error("Empty NBT buffer");
  const type = buffer.readUInt8(0);
  if (type !== TAG_COMPOUND) throw new Error("NBT root is not a compound");
  const name = readString(buffer, 1);
  const payload = readPayload(buffer, name.offset, TAG_COMPOUND);
  return payload.value;
}

function decodeLevelDat(bytes) {
  try {
    return zlib.gunzipSync(bytes);
  } catch {
    return bytes;
  }
}

function seedFromRoot(root) {
  const data = root?.Data || root;
  const worldGen = data?.WorldGenSettings;
  const raw = worldGen?.seed ?? data?.RandomSeed ?? data?.seed;
  if (raw == null) return null;
  return BigInt.asIntN(64, BigInt(raw)).toString();
}

function enabledPacksFromRoot(root) {
  const data = root?.Data || root;
  const enabled = data?.DataPacks?.Enabled;
  return Array.isArray(enabled) ? enabled.map((item) => String(item)) : [];
}

export async function readNbtFile(filePath) {
  if (!filePath || !fsSync.existsSync(filePath)) return null;
  const bytes = await fs.readFile(filePath);
  return parseNbt(decodeLevelDat(bytes));
}

export async function readLevelDat(worldPath) {
  return readNbtFile(path.join(worldPath, "level.dat"));
}

export async function readWorldSeed(worldPath) {
  const root = await readLevelDat(worldPath);
  const fromLevel = root ? seedFromRoot(root) : null;
  if (fromLevel != null) return fromLevel;
  const settings = await readNbtFile(path.join(worldPath, "data", "minecraft", "world_gen_settings.dat"));
  const raw = settings?.data?.seed ?? settings?.Data?.seed ?? settings?.seed;
  if (raw == null) return null;
  return BigInt.asIntN(64, BigInt(raw)).toString();
}

export async function readEnabledDatapacks(worldPath) {
  const root = await readLevelDat(worldPath);
  if (!root) return [];
  return enabledPacksFromRoot(root);
}

export function worldHasLevelDat(worldPath) {
  return Boolean(worldPath) && fsSync.existsSync(path.join(worldPath, "level.dat"));
}
