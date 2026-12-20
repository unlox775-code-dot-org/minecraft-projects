#!/usr/bin/env node
import path from "node:path";
import { launchDefaults } from "./defaults.js";
import {
  cancelSweep,
  declareSeeds,
  explainBiomePack,
  exportPreviewPng,
  generateAndPreview,
  getBlockVolume,
  getExperiment,
  getPackSnapshotFile,
  inspectPack,
  listExperiments,
  listVanillaBiomes,
  listWriteHistory,
  prepareRuntime,
  previewBlockVolume,
  previewSeedSweep,
  proposeBiomePack,
  readPackFile,
  readVanillaBiome,
  recoverExperiments,
  reopenExperiment,
  saveBlockVolume,
  saveExperiment,
  saveSeedFailure,
  sweepSeeds,
  updateNotes,
  waitForSweep,
  watchExperiments,
  writeBiomePack,
  handOffToMinecraftLab,
} from "./operations.js";

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) args[key] = true;
      else {
        args[key] = next;
        i += 1;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

function print(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function help() {
  process.stdout.write(`Fast Preview Lab agent path. Same operations as the screens. No browser.

Commands:
  loop --idea <text> --pack <folder> --seed 42 --png <path> [--cache <path>] [--store <path>]
  preview --pack <folder> --seed 42 --png <path> [--idea <text>] [--cache <path>]
  list-biomes [--version <id>] [--pack <folder>]
  read-biome --biome <name> [--version <id>] [--pack <folder>]
  read-pack-file --pack <folder> --file <relative>
  explain --pack <folder> [--biome <name>]
  inspect --pack <folder>
  write-pack --idea <text> --pack <folder>
  propose --idea <text> --pack <folder> [--seed 42] [--cache <path>]
  generate --pack <folder> --seed 42 [--cache <path>] [--png <path>]
  sweep --pack <folder> [--seeds 42,43] [--cache <path>] [--wait]
  preview-sweep [--seed 42]
  cancel-sweep --sweep-id <id>
  save --idea <text> --pack <folder> [--notes <text>] [--store <path>]
  declare-seeds --id <experimentId> --seeds <list> [--store <path>]
  save-volume --id <experimentId> --seed 42 [--store <path>]
  fail-seed --id <experimentId> --seed <n> --reason <text> [--store <path>]
  update-notes --id <experimentId> --notes <text> [--store <path>]
  list [--filter <idea>] [--store <path>] [--sample]
  get --id <experimentId> [--store <path>]
  pack-file --id <experimentId> --file <relative> [--store <path>]
  volume --volume-id <id> [--store <path>]
  reopen --id <experimentId> [--store <path>]
  watch [--store <path>] [--last-seen <n>]
  recover [--id <experimentId>] [--store <path>]
  history [--id <experimentId>] [--store <path>]
  prepare-runtime [--cache <path>]
  export-png --png <path>
  preview-volume --volume-file <path>
  handoff --id <experimentId> [--seed <decimal>] [--store <path>]

Seeds are decimal strings. Named failures print as JSON with ok: false.
`);
}

function fail(code, message, extras = {}) {
  return {
    ok: false,
    failure: {
      kind: "permanent",
      class: "permanent",
      code,
      message,
      ...extras,
    },
  };
}

function regionFrom(args, defaults) {
  if (!args.region) return defaults.previewRegion;
  if (typeof args.region === "string") {
    try {
      return JSON.parse(args.region);
    } catch {
      return defaults.previewRegion;
    }
  }
  return defaults.previewRegion;
}

function seedListFrom(args) {
  if (!args.seeds && !args["seed-list"]) return undefined;
  return String(args.seeds || args["seed-list"])
    .split(/[,\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

async function runPreviewLoop(args, defaults) {
  const packFolder = args.pack || args.packFolder || defaults.workingPackFolder;
  const seed = String(args.seed || defaults.previewSeed || "42");
  const pngPath = args.png || args.path;
  const idea = args.idea;
  let proposed = null;
  if (idea) {
    proposed = await proposeBiomePack({
      minecraftVersion: args.version || defaults.minecraftVersion,
      packFolder,
      biomeIdea: idea,
      biomeName: args.biome,
      baseBiome: args["base-biome"],
      cachePath: args.cache || defaults.cachePath,
      seed,
      region: regionFrom(args, defaults),
    });
    if (proposed.ok === false) {
      return { ok: false, step: "proposeBiomePack", proposed, failure: proposed.failure || proposed.stopReason };
    }
  }
  const generated = await generateAndPreview({
    minecraftVersion: args.version || defaults.minecraftVersion,
    cachePath: args.cache || defaults.cachePath,
    packFolder: proposed?.packFolder || packFolder,
    seed,
    region: regionFrom(args, defaults),
    generationDepth: args.depth || defaults.previewGenerationDepth,
  });
  if (generated.ok === false) {
    return { ok: false, step: "generateAndPreview", proposed, generated, failure: generated.failure };
  }
  let png = null;
  if (pngPath) {
    png = await exportPreviewPng({ pngPath });
    if (png.ok === false) {
      return { ok: false, step: "exportPreviewPng", proposed, generated, png, failure: png.failure };
    }
  }
  return {
    ok: true,
    proposed,
    generated: {
      seed: generated.seed,
      packFolder: generated.packFolder,
      summary: generated.summary,
      header: generated.header,
    },
    pngPath: png?.pngPath || null,
    volumeSummary: generated.summary,
  };
}

async function dispatch(args) {
  const defaults = launchDefaults();
  const command = args._[0] || (args.help ? "help" : "");
  if (!command || command === "help" || args.help) {
    help();
    return { ok: true, help: true };
  }

  const storePath = args.sample ? defaults.sampleStorePath : args.store || defaults.storePath;
  const packFolder = args.pack || args.packFolder || defaults.workingPackFolder;
  const minecraftVersion = args.version || defaults.minecraftVersion;
  const cachePath = args.cache || defaults.cachePath;

  switch (command) {
    case "loop":
      if (!args.idea) return fail("idea-empty", "loop requires --idea.");
      return runPreviewLoop(args, defaults);
    case "preview":
      return runPreviewLoop(args, defaults);
    case "list-biomes":
      return listVanillaBiomes(minecraftVersion, args.pack || defaults.packFolder);
    case "read-biome":
      if (!args.biome) return fail("biome-name-required", "read-biome requires --biome.");
      return readVanillaBiome(minecraftVersion, args.biome, args.pack || defaults.packFolder);
    case "read-pack-file":
      if (!args.file) return fail("invalid-input", "read-pack-file requires --file.");
      return readPackFile(minecraftVersion, packFolder, args.file);
    case "explain":
      return explainBiomePack({ minecraftVersion, packFolder, biomeName: args.biome });
    case "inspect":
      return inspectPack(minecraftVersion, packFolder, args.biome);
    case "write-pack":
      return writeBiomePack({
        minecraftVersion,
        packFolder,
        biomeIdea: args.idea,
        biomeName: args.biome,
        baseBiome: args["base-biome"],
      });
    case "propose":
      return proposeBiomePack({
        minecraftVersion,
        packFolder,
        biomeIdea: args.idea,
        biomeName: args.biome,
        baseBiome: args["base-biome"],
        cachePath,
        seed: args.seed || "42",
      });
    case "generate": {
      const generated = await generateAndPreview({
        minecraftVersion,
        cachePath,
        packFolder,
        seed: String(args.seed || "42"),
        region: regionFrom(args, defaults),
      });
      if (generated.ok === false) return generated;
      if (args.png) {
        const png = await exportPreviewPng({ pngPath: args.png });
        return { ...generated, png };
      }
      return generated;
    }
    case "sweep": {
      const accepted = await sweepSeeds({
        minecraftVersion,
        cachePath,
        packFolder,
        seedList: seedListFrom(args),
        seed: args.seed,
        experimentId: args.id,
        storePath,
        wait: args.wait === true,
      });
      if (args.wait === true && accepted.ok !== false) {
        return waitForSweep({ timeoutMs: args.timeout });
      }
      return accepted;
    }
    case "preview-sweep":
      return previewSeedSweep({ seed: args.seed });
    case "cancel-sweep":
      return cancelSweep({ sweepId: args["sweep-id"] || args.id });
    case "save":
      return saveExperiment({
        storePath,
        idea: args.idea,
        packSnapshotFolder: packFolder,
        notes: args.notes || "",
        idempotencyKey: args.key,
        minecraftVersion,
        biomeName: args.biome,
      });
    case "declare-seeds":
      return declareSeeds({
        storePath,
        experimentId: args.id,
        seedList: seedListFrom(args),
        idempotencyKey: args.key,
      });
    case "save-volume":
      return saveBlockVolume({
        storePath,
        experimentId: args.id,
        seed: args.seed,
        idempotencyKey: args.key,
      });
    case "fail-seed":
      return saveSeedFailure({
        storePath,
        experimentId: args.id,
        seed: args.seed,
        reason: args.reason,
        idempotencyKey: args.key,
      });
    case "update-notes":
      return updateNotes({
        storePath,
        experimentId: args.id,
        notes: args.notes ?? "",
        idempotencyKey: args.key,
      });
    case "list":
      return listExperiments({ storePath, filter: args.filter ?? "", sample: args.sample === true });
    case "get":
      return getExperiment({ storePath, experimentId: args.id });
    case "pack-file":
      return getPackSnapshotFile({ storePath, experimentId: args.id, fileName: args.file });
    case "volume":
      return getBlockVolume({ storePath, volumeId: args["volume-id"] || args.id });
    case "reopen":
      return reopenExperiment({ storePath, experimentId: args.id, minecraftVersion, seed: args.seed });
    case "watch":
      return watchExperiments({ storePath, lastSeenSequenceNumber: args["last-seen"] });
    case "recover":
      return recoverExperiments({
        storePath,
        experimentId: args.id,
        lastSeenSequenceNumber: args["last-seen"],
        filter: args.filter ?? "",
      });
    case "history":
      return listWriteHistory({ storePath, experimentId: args.id });
    case "prepare-runtime":
      return prepareRuntime({ minecraftVersion, cachePath, jdkPath: args.jdk });
    case "export-png":
      return exportPreviewPng({ pngPath: args.png || args.path, seedSweep: args["seed-sweep"] === true });
    case "preview-volume":
      return previewBlockVolume({ volumePath: args["volume-file"] || args.path, sample: args.sample === true });
    case "handoff":
      return handOffToMinecraftLab({
        storePath,
        experimentId: args.id,
        seed: args.seed,
        packFolder: args.pack,
        openBrowser: false,
      });
    default:
      return fail("unknown-command", `Unknown agent command ${command}.`, { command });
  }
}

const parsed = parseArgs(process.argv.slice(2));
const result = await dispatch(parsed);
if (!parsed.help && parsed._[0] !== "help") {
  print(result);
}
if (result?.ok === false) process.exitCode = 1;
if (result?.pngPath) {
  process.stderr.write(`PNG ${path.resolve(result.pngPath)}\n`);
}
