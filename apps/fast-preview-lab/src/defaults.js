import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  TARGET_MINECRAFT_VERSION,
  expectedVanillaCachePath,
} from "../../../packages/lib/worldgen-files/index.js";
import { DEFAULT_REGION, defaultCachePath } from "../../../packages/lib/chunk-sampler/index.js";
import { productionStorePath } from "../../../packages/datastore/experiment-store/index.js";

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(APP_ROOT, "../..");

export const SUGGESTED_FIRST_BIOME = "minecraft:windswept_hills";

export function appRoot() {
  return APP_ROOT;
}

export function repoRoot() {
  return REPO_ROOT;
}

export function defaultMinecraftVersion() {
  return TARGET_MINECRAFT_VERSION;
}

export function defaultPackFolder(minecraftVersion = defaultMinecraftVersion()) {
  return expectedVanillaCachePath(minecraftVersion);
}

export function defaultGameCachePath() {
  return defaultCachePath();
}

export function defaultStorePath() {
  return productionStorePath();
}

export function sampleStorePath() {
  return path.join(REPO_ROOT, ".local", "fast-preview-lab-sample-store");
}

export function defaultWorkingPackFolder() {
  return path.join(APP_ROOT, ".local", "working-pack");
}

export function launchDefaults() {
  const minecraftVersion = defaultMinecraftVersion();
  return {
    minecraftVersion,
    packFolder: defaultPackFolder(minecraftVersion),
    cachePath: defaultGameCachePath(),
    storePath: defaultStorePath(),
    sampleStorePath: sampleStorePath(),
    workingPackFolder: defaultWorkingPackFolder(),
    suggestedFirstBiome: SUGGESTED_FIRST_BIOME,
    firstScreen: "vanilla-biomes",
    previewPackFolder: `vanilla:${minecraftVersion}`,
    previewSeed: "42",
    previewRegion: { ...DEFAULT_REGION },
    previewGenerationDepth: "blocks",
    sweepSeedCount: 8,
    minecraftLabUrl:
      process.env.FAST_PREVIEW_LAB_MINECRAFT_LAB_URL ||
      process.env.MINECRAFT_LAB_URL ||
      `http://127.0.0.1:${process.env.MINECRAFT_LAB_PORT || 4174}`,
  };
}
