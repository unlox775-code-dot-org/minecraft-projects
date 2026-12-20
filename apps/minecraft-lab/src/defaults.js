import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TARGET_MINECRAFT_VERSION, defaultCachePath } from "../../../packages/lib/minecraft-session/index.js";
import { productionStorePath } from "../../../packages/datastore/experiment-store/index.js";

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(APP_ROOT, "../..");

export const DEFAULT_SEED = "42";
export const EULA_URL = "https://aka.ms/MinecraftEULA";
export const EULA_TEXT =
  "Minecraft is owned by Mojang and Microsoft. Starting a session requires accepting the Minecraft End User License Agreement. Minecraft Lab never stores or redistributes game jars, assets, or extracted vanilla dumps. Game files stay in the local gitignored cache.";

export function appRoot() {
  return APP_ROOT;
}

export function repoRoot() {
  return REPO_ROOT;
}

export function defaultMinecraftVersion() {
  return TARGET_MINECRAFT_VERSION;
}

export function defaultGameCachePath() {
  return process.env.MINECRAFT_LAB_CACHE
    ? path.resolve(process.env.MINECRAFT_LAB_CACHE)
    : defaultCachePath();
}

export function defaultStorePath() {
  return process.env.MINECRAFT_LAB_STORE
    ? path.resolve(process.env.MINECRAFT_LAB_STORE)
    : productionStorePath();
}

export function labStateDir() {
  return process.env.MINECRAFT_LAB_STATE
    ? path.resolve(process.env.MINECRAFT_LAB_STATE)
    : path.join(REPO_ROOT, ".local", "minecraft-lab");
}

export function pointerOutboxDir() {
  return path.join(labStateDir(), "pointer-outbox");
}

export function currentSessionPath() {
  return path.join(labStateDir(), "current-session.json");
}

export function defaultPort() {
  return Number(process.env.PORT || process.env.MINECRAFT_LAB_PORT || 4174);
}

export function launchDefaults() {
  return {
    minecraftVersion: defaultMinecraftVersion(),
    cachePath: defaultGameCachePath(),
    storePath: defaultStorePath(),
    seed: DEFAULT_SEED,
    mode: "server",
    firstScreen: "start-session",
    viewport: "1280x800",
    eulaUrl: EULA_URL,
    eulaText: EULA_TEXT,
    hostname: os.hostname(),
  };
}
