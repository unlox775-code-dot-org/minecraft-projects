#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  TARGET_MINECRAFT_VERSION,
  defaultCachePath,
  fixturePackPath,
  generateBlockVolume,
  getGenerationRequest,
  getRuntimeStatus,
  getSweepStatus,
  prepareRuntime,
  releaseVolume,
  summarizeBlockVolume,
  sweepSeeds,
  waitForGenerationRequest,
  writeVolumeFile,
} from "../index.js";
import { parseRegion, parseSeedList } from "./defaults.js";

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

function print(payload) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

function runtimeOptions(parsed) {
  return {
    minecraftVersion: parsed.version || TARGET_MINECRAFT_VERSION,
    cachePath: parsed.cache || defaultCachePath(),
  };
}

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(PACKAGE_ROOT, "../../..");

function existingPath(value, fallback) {
  const raw = value || fallback;
  if (!raw) return raw;
  if (path.isAbsolute(raw) || String(raw).startsWith("vanilla:")) return raw;
  const candidates = [
    path.resolve(process.cwd(), raw),
    path.resolve(PACKAGE_ROOT, raw),
    path.resolve(REPO_ROOT, raw),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0];
}

function packFolder(parsed) {
  return existingPath(parsed.pack, fixturePackPath());
}

async function waitSweep(sweepId, timeoutMs = 240_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const status = await getSweepStatus(sweepId);
    if (status.complete) return status;
    const terminal = (status.seeds || []).every((row) =>
      ["finished", "failed", "cancelled", "missing"].includes(row.status),
    );
    if (terminal && (status.missingSequenceNumbers || []).length === 0) return status;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return getSweepStatus(sweepId);
}

async function runPrepare(parsed) {
  const download = parsed.download === true || parsed["download-missing-game-files"] === true;
  const result = download
    ? await prepareRuntime({ ...runtimeOptions(parsed), downloadMissingGameFiles: true })
    : await prepareRuntime({ ...runtimeOptions(parsed), downloadMissingGameFiles: false });
  print({
    command: "prepare",
    readiness: result.status,
    downloaded: result.downloaded === true,
    minecraftVersion: result.minecraftVersion,
    cachePath: result.cachePath,
    jdkPath: result.jdkPath,
    missingPaths: result.missingPaths,
    eulaStep: result.eulaStep,
    failure: result.failure,
    result,
  });
  return result;
}

async function runGenerate(parsed) {
  const region = parseRegion(parsed.region || "default");
  if (!region) {
    print({ command: "generate", ok: false, failure: { class: "permanent", code: "region-invalid", reason: "Region could not be parsed." } });
    process.exitCode = 1;
    return;
  }
  const runtime = await getRuntimeStatus(runtimeOptions(parsed));
  const accepted = await generateBlockVolume({
    ...runtimeOptions(parsed),
    packFolder: packFolder(parsed),
    seed: parsed.seed == null ? "42" : String(parsed.seed),
    region,
    generationDepth: parsed.depth || "blocks",
  });
  if (!accepted.ok) {
    print({
      command: "generate",
      readiness: runtime.status,
      ok: false,
      requestId: accepted.requestId || null,
      failure: accepted.failure || accepted,
      reason: accepted.reason,
    });
    return;
  }
  const finished = await waitForGenerationRequest(accepted.requestId, { timeoutMs: 180_000 });
  if (!finished.ok || finished.status !== "finished" || !finished.volume) {
    const request = await getGenerationRequest(accepted.requestId);
    print({
      command: "generate",
      readiness: runtime.status,
      requestId: accepted.requestId,
      status: request.status || finished.status || "failed",
      failure: finished.failure || request.failure || finished,
      reason: finished.reason || request.reason,
      packFolder: accepted.packFolder,
      seed: accepted.seed,
      region: accepted.region,
    });
    return;
  }
  const summary = await summarizeBlockVolume(finished.volume);
  let written = null;
  if (parsed.out) {
    fs.mkdirSync(path.dirname(path.resolve(parsed.out)), { recursive: true });
    written = await writeVolumeFile(finished.volume, path.resolve(parsed.out));
  }
  await releaseVolume(accepted.requestId);
  print({
    command: "generate",
    readiness: runtime.status,
    requestId: accepted.requestId,
    status: "finished",
    seed: finished.seed,
    packFolder: finished.packFolder,
    region: finished.region,
    summary,
    volumeFile: written?.volumePath || written?.path || parsed.out || null,
    contentHash: written?.contentHash || null,
    failure: written && written.ok === false ? written.failure : null,
  });
}

async function runSweep(parsed) {
  const region = parseRegion(parsed.region || "default");
  const seedList = parseSeedList(parsed.seeds || parsed.seedList, parsed.seed || "42");
  const runtime = await getRuntimeStatus(runtimeOptions(parsed));
  const accepted = await sweepSeeds({
    ...runtimeOptions(parsed),
    packFolder: packFolder(parsed),
    seedList,
    region,
    generationDepth: parsed.depth || "blocks",
  });
  if (!accepted.ok) {
    print({
      command: "sweep",
      readiness: runtime.status,
      ok: false,
      failure: accepted.failure || accepted,
      reason: accepted.reason,
    });
    return;
  }
  const status = await waitSweep(accepted.sweepId);
  const rows = [];
  if (parsed.out) fs.mkdirSync(path.resolve(parsed.out), { recursive: true });
  for (const row of accepted.seeds) {
    const request = await getGenerationRequest(row.requestId);
    const entry = {
      seed: row.seed,
      sequenceNumber: row.sequenceNumber,
      requestId: row.requestId,
      status: request.status,
      failure: request.failure || null,
      summary: request.summary || null,
      volumeFile: null,
    };
    if (request.status === "finished" && request.volume && parsed.out) {
      const outputPath = path.join(path.resolve(parsed.out), `seed-${row.seed}.chunkvol`);
      const written = await writeVolumeFile(request.volume, outputPath);
      entry.volumeFile = written.volumePath || outputPath;
      entry.contentHash = written.contentHash || null;
      if (written.ok) await releaseVolume(row.requestId);
    } else if (request.status === "finished" && request.volume) {
      await releaseVolume(row.requestId);
    }
    rows.push(entry);
  }
  print({
    command: "sweep",
    readiness: runtime.status,
    sweepId: accepted.sweepId,
    requestIds: accepted.seeds.map((row) => row.requestId),
    complete: status.complete,
    missingSequenceNumbers: status.missingSequenceNumbers,
    seeds: rows,
    failures: rows.filter((row) => row.status === "failed").map((row) => row.failure),
  });
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const command = parsed._[0];
  if (!command || parsed.help) {
    process.stdout.write(`demo-agent commands:
  prepare --version <ver> --cache <path>
  generate --pack <folder> --seed 42 --region default --out <volume-file>
  sweep --pack <folder> --seeds 42,43,44 --region default --out <folder>
`);
    process.exit(command ? 0 : 1);
  }
  if (command === "prepare") await runPrepare(parsed);
  else if (command === "generate") await runGenerate(parsed);
  else if (command === "sweep") await runSweep(parsed);
  else {
    process.stderr.write(`Unknown command: ${command}\n`);
    process.exit(1);
  }
}

main().catch((error) => {
  process.stderr.write(`${error?.stack || error}\n`);
  process.exit(1);
});
