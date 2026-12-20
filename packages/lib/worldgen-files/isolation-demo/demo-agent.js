#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  explainBiomePack,
  expectedVanillaCachePath,
  getVanillaCacheStatus,
  getVanillaGenerationSource,
  inspectPack,
  listVanillaBiomes,
  readPackFile,
  readVanillaBiome,
  sandboxPackFolder,
  TARGET_MINECRAFT_VERSION,
  writeBiomePack,
} from "../index.js";
import { prepareSandboxFolder } from "../src/runtime.js";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(PACKAGE_ROOT, "../../..");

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

async function existingFolder(value, fallback) {
  const candidates = [];
  const raw = value || fallback;
  if (!raw) return raw;
  if (path.isAbsolute(raw) || String(raw).startsWith("vanilla:")) return raw;
  candidates.push(path.resolve(process.cwd(), raw));
  candidates.push(path.resolve(REPO_ROOT, raw));
  candidates.push(path.resolve(PACKAGE_ROOT, raw));
  const fs = await import("node:fs");
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0];
}

function printResult(command, result) {
  const summary = {
    command,
    ok: result.ok !== false && !result.failure,
    failure: result.failure || null,
  };
  if (command === "list") {
    summary.biomeCount = (result.biomes || []).length;
    summary.biomes = result.biomes || [];
  } else if (command === "read") {
    summary.card = {
      name: result.name,
      label: result.label,
      wholePlace: result.wholePlace,
      files: result.files,
      unknowns: result.unknowns,
    };
  } else if (command === "write") {
    summary.biomeName = result.biomeName;
    summary.namespace = result.namespace;
    summary.files = result.files;
    summary.guessNotes = result.guessNotes;
    summary.uninterpretedPhrases = result.uninterpretedPhrases;
    summary.packContentHash = result.packContentHash;
    summary.waitedBecause = result.waitedBecause;
    summary.filesLanded = result.filesLanded;
    summary.filesMissing = result.filesMissing;
  } else if (command === "explain") {
    summary.biomeName = result.biomeName;
    summary.loadable = result.loadable;
    summary.files = result.files;
    summary.missingReferences = result.missingReferences;
    summary.packContentHash = result.packContentHash;
    summary.waitedForWrite = result.waitedForWrite;
  } else if (command === "inspect") {
    summary.loadable = result.loadable;
    summary.completeForGenerator = result.completeForGenerator;
    summary.completeForSession = result.completeForSession;
    summary.completeForLaunch = result.completeForLaunch;
    summary.packContentHash = result.packContentHash;
    summary.missingReferences = result.missingReferences;
    summary.waitedForWrite = result.waitedForWrite;
    summary.writeState = result.writeState;
    summary.files = (result.files || []).map((file) => file.path);
  } else if (command === "read-file") {
    summary.path = result.path;
    summary.kind = result.kind;
    summary.role = result.role;
    summary.excerpt = result.excerpt;
  }
  process.stdout.write(`${JSON.stringify({ summary, result }, null, 2)}\n`);
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const command = parsed._[0];
  const version = parsed.version || TARGET_MINECRAFT_VERSION;
  await prepareSandboxFolder();
  const cache = expectedVanillaCachePath(version);
  const sandbox = sandboxPackFolder();

  if (!command || parsed.help) {
    process.stdout.write(`demo-agent commands:
  list --version <ver> --pack <folder>
  read --version <ver> --pack <folder> --biome <id>
  write --version <ver> --pack <sandbox> --idea <text> --base <id>
  explain --version <ver> --pack <folder> --biome <id>
  inspect --version <ver> --pack <folder>
  read-file --version <ver> --pack <folder> --path <relative>
  cache-status --version <ver>
  vanilla-source --version <ver>
`);
    process.exit(command ? 0 : 1);
  }

  let result;
  if (command === "list") {
    result = await listVanillaBiomes(version, await existingFolder(parsed.pack, cache));
  } else if (command === "read") {
    result = await readVanillaBiome(version, parsed.biome, await existingFolder(parsed.pack, cache));
  } else if (command === "write") {
    result = await writeBiomePack({
      minecraftVersion: version,
      packFolder: await existingFolder(parsed.pack, sandbox),
      biomeIdea: parsed.idea || "",
      biomeName: parsed.biome || undefined,
      namespace: parsed.namespace || undefined,
      baseBiome: parsed.base || undefined,
    });
  } else if (command === "explain") {
    result = await explainBiomePack(version, await existingFolder(parsed.pack, sandbox), parsed.biome || null);
  } else if (command === "inspect") {
    result = await inspectPack(version, await existingFolder(parsed.pack, sandbox), parsed.biome || null);
  } else if (command === "read-file") {
    result = await readPackFile(version, await existingFolder(parsed.pack, cache), parsed.path);
  } else if (command === "cache-status") {
    result = await getVanillaCacheStatus(version);
  } else if (command === "vanilla-source") {
    result = await getVanillaGenerationSource(version);
  } else {
    process.stderr.write(`Unknown command: ${command}\n`);
    process.exit(1);
  }
  printResult(command, result);
  if (result?.failure && result.ok === false) process.exitCode = 0;
}

main().catch((error) => {
  process.stderr.write(`${error?.stack || error}\n`);
  process.exit(1);
});
