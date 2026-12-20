import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  TARGET_MINECRAFT_VERSION,
  defaultCachePath,
  fixturePackPath,
} from "../index.js";

export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PUBLIC_ROOT = path.join(PACKAGE_ROOT, "isolation-demo", "public");
export const START_PORT = Number(process.env.MINECRAFT_SESSION_DEMO_PORT || 8770);
export const DEFAULT_SEED = "42";
export const FIXTURE_PACK = fixturePackPath();
export const REAL_PACK_CANDIDATE = path.resolve(PACKAGE_ROOT, "../worldgen-files/fixtures/complete-hill-pack");
export const INCOMPLETE_PACK = path.resolve(PACKAGE_ROOT, "../worldgen-files/fixtures/unloadable-missing-feature");

export function demoDefaults() {
  return {
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    cachePath: defaultCachePath(),
    packFolder: FIXTURE_PACK,
    fixturePackFolder: FIXTURE_PACK,
    realPackCandidate: REAL_PACK_CANDIDATE,
    incompletePackFolder: INCOMPLETE_PACK,
    seed: DEFAULT_SEED,
    mode: "client",
    worldSavePath: "",
    sessionId: "",
  };
}

export function isFixturePack(packFolder) {
  if (!packFolder) return true;
  return path.resolve(packFolder) === path.resolve(FIXTURE_PACK);
}

export function bannersFor({ packFolder, worldSavePath, worldPath, state }) {
  const banners = [];
  banners.push(isFixturePack(packFolder) ? "SAMPLE DATA" : "REAL PACK");
  banners.push("REAL RUNTIME");
  if (worldSavePath) banners.push("REAL WORLD SAVE");
  if (worldPath && ["world-ready", "spectator-ready", "stopping", "stopped", "stopped-without-save", "crashed"].includes(state)) {
    banners.push("GENERATED WORLD");
  }
  return banners;
}
