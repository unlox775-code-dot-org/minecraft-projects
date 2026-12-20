import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_REGION,
  TARGET_MINECRAFT_VERSION,
  defaultCachePath,
  fixturePackPath,
  fixtureVolumePath,
} from "../index.js";

export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PUBLIC_ROOT = path.join(PACKAGE_ROOT, "isolation-demo", "public");
export const START_PORT = Number(process.env.CHUNK_SAMPLER_DEMO_PORT || 8765);
export const DEFAULT_SEED = "42";
export const DEFAULT_SEED_COUNT = 8;
export const DEFAULT_GENERATION_DEPTH = "blocks";

export function sequentialSeeds(startSeed, count = DEFAULT_SEED_COUNT) {
  const seeds = [];
  let current = BigInt(String(startSeed));
  for (let index = 0; index < count; index += 1) {
    seeds.push(String(current));
    current += 1n;
  }
  return seeds;
}

export function demoDefaults() {
  const packFolder = fixturePackPath();
  return {
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath: defaultCachePath(),
    packFolder,
    fixturePackFolder: packFolder,
    fixtureVolumePath: fixtureVolumePath(),
    seed: DEFAULT_SEED,
    seedList: sequentialSeeds(DEFAULT_SEED),
    region: { ...DEFAULT_REGION },
    generationDepth: DEFAULT_GENERATION_DEPTH,
    sandboxFolder: "",
    dataMode: "fixture",
  };
}

export function isFixturePack(packFolder) {
  if (!packFolder) return true;
  return path.resolve(packFolder) === path.resolve(fixturePackPath());
}

export function parseRegion(value) {
  if (value == null || value === "" || value === "default") return { ...DEFAULT_REGION };
  if (typeof value === "object") {
    const region = {
      originX: Number(value.originX),
      originY: Number(value.originY),
      originZ: Number(value.originZ),
      sizeX: Number(value.sizeX),
      sizeY: Number(value.sizeY),
      sizeZ: Number(value.sizeZ),
    };
    if (Object.values(region).every((item) => Number.isInteger(item))) return region;
    return null;
  }
  const text = String(value).trim();
  if (text === "default") return { ...DEFAULT_REGION };
  if (text.startsWith("{")) {
    try {
      return parseRegion(JSON.parse(text));
    } catch {
      return null;
    }
  }
  const parts = text.split(/[,\s]+/).filter(Boolean).map(Number);
  if (parts.length === 6 && parts.every((item) => Number.isInteger(item))) {
    return {
      originX: parts[0],
      originY: parts[1],
      originZ: parts[2],
      sizeX: parts[3],
      sizeY: parts[4],
      sizeZ: parts[5],
    };
  }
  return null;
}

export function parseSeedList(value, fallbackStart = DEFAULT_SEED) {
  if (Array.isArray(value)) return value.map((seed) => String(seed));
  if (value == null || value === "") return sequentialSeeds(fallbackStart);
  return String(value)
    .split(",")
    .map((seed) => seed.trim())
    .filter(Boolean);
}

export function serializeGrid(grid) {
  if (!grid || grid.ok === false) return grid;
  return {
    ...grid,
    indices: Array.from(grid.indices || []),
  };
}

export function publicVolumeView(volume) {
  if (!volume) return null;
  return {
    requestId: volume.requestId || null,
    sweepId: volume.sweepId || null,
    sequenceNumber: volume.sequenceNumber ?? null,
    packFolder: volume.packFolder,
    packContentHash: volume.packContentHash,
    generationSource: volume.generationSource,
    minecraftVersion: volume.minecraftVersion,
    seed: volume.seed,
    region: volume.region,
    generationDepth: volume.generationDepth,
    generationTimeMs: volume.generationTimeMs,
    palette: volume.palette,
    axisOrder: volume.axisOrder,
  };
}
