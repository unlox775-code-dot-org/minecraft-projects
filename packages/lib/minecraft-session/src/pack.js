import crypto from "node:crypto";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import {
  getVanillaGenerationSource,
  inspectPack,
} from "../../worldgen-files/index.js";
import { readEnabledDatapacks, readWorldSeed, worldHasLevelDat } from "./nbt.js";
import { PACK_PREFLIGHT_BUDGET_MS, isVanillaPackToken, sleep } from "./runtime.js";
import { waitForCallerPackWrite } from "./write-wait.js";

const SIDECAR_NAME = ".minecraft-session-pack.json";

function producerFailure(inspection) {
  return inspection?.failure || {};
}

function missingIdsOf(inspection) {
  const failure = producerFailure(inspection);
  const ids = inspection?.missingReferences || failure.missingReferences || inspection?.filesMissing || [];
  return [...new Set((ids || []).map((id) => String(id)).filter(Boolean))];
}

function isInside(parent, child) {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function sidecarPath(worldPath) {
  return path.join(worldPath, SIDECAR_NAME);
}

export async function readWorldPackSidecar(worldPath) {
  const filePath = sidecarPath(worldPath);
  if (!worldPath || !fsSync.existsSync(filePath)) return null;
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch {
    return null;
  }
}

export async function writeWorldPackSidecar(worldPath, record) {
  await fs.mkdir(worldPath, { recursive: true });
  const filePath = sidecarPath(worldPath);
  const temp = `${filePath}.partial-${process.pid}-${Date.now()}`;
  await fs.writeFile(temp, `${JSON.stringify(record, null, 2)}\n`);
  await fs.rename(temp, filePath);
}

function mapInspectionFailure(inspection, extras) {
  const failure = producerFailure(inspection);
  const code = failure.code || inspection?.code || null;
  const klass = failure.kind === "transient" || inspection?.kind === "transient" ? "transient" : "permanent";
  const missingIds = missingIdsOf(inspection);
  const named = {
    packFolder: extras.packFolder,
    seed: extras.seed,
    worldPath: extras.worldPath || null,
    sessionId: extras.sessionId || null,
    minecraftVersion: extras.minecraftVersion,
    missingIds,
    missingReferences: missingIds,
  };

  if (code === "io-busy" || code === "write-wait-timeout" || klass === "transient") {
    return {
      class: "transient",
      code: code || "io-busy",
      message: failure.message || `Pack folder ${extras.packFolder} stayed busy during preflight.`,
      ...named,
    };
  }
  if (code === "version-mismatch") {
    return {
      class: "permanent",
      code: "version-mismatch",
      message: failure.message || `Pack format does not match Minecraft ${extras.minecraftVersion}. Pack folder: ${extras.packFolder}.`,
      ...named,
    };
  }
  if (code === "requires-loader") {
    return {
      class: "permanent",
      code: "requires-loader",
      message: failure.message || `Pack folder ${extras.packFolder} cannot load as a data pack.`,
      ...named,
    };
  }
  if (code === "pack-folder-missing") {
    return {
      class: "permanent",
      code: "pack-folder-missing",
      message: failure.message || `Pack folder ${extras.packFolder} is missing.`,
      ...named,
    };
  }
  if (code === "path-outside-pack") {
    return {
      class: "permanent",
      code: "path-outside-pack",
      message: failure.message || `Pack folder ${extras.packFolder} contains a path outside the pack.`,
      ...named,
    };
  }

  const incomplete =
    inspection?.completeForSession === false ||
    inspection?.loadable === false ||
    inspection?.writeState === "write-incomplete" ||
    code === "write-incomplete" ||
    code === "pack-mcmeta-missing" ||
    code === "no-biome-files" ||
    code === "missing-feature" ||
    code === "missing-reference" ||
    code === "not-a-datapack";
  if (incomplete) {
    const missingText = missingIds.length ? ` Missing ids: ${missingIds.join(", ")}.` : "";
    return {
      class: "permanent",
      code: "pack-incomplete",
      message: `${failure.message || `Pack folder ${extras.packFolder} is incomplete for session start.`}${missingText}`.trim(),
      ...named,
    };
  }

  return {
    class: klass,
    code: code || "unreadable-pack",
    message: failure.message || `Pack folder ${extras.packFolder} failed inspection.`,
    ...named,
  };
}

async function inspectOnce({ minecraftVersion, packFolder, sourceHint }) {
  if (sourceHint) {
    return inspectPack(minecraftVersion, packFolder, { sourceHint });
  }
  return inspectPack(minecraftVersion, packFolder);
}

export async function inspectPackForSession({
  minecraftVersion,
  packFolder,
  seed,
  sessionId,
  worldPath,
  sourceHint,
  cachePath,
  budgetMs = PACK_PREFLIGHT_BUDGET_MS,
}) {
  const started = Date.now();
  let delay = 50;
  let lastTransient = null;
  let waitedForWrite = false;

  if (cachePath && packFolder && !isVanillaPackToken(packFolder)) {
    const callerWait = await waitForCallerPackWrite(cachePath, packFolder, budgetMs);
    waitedForWrite = waitedForWrite || callerWait.waited;
    if (callerWait.timedOut) {
      return {
        ok: false,
        timedOut: true,
        waitedForWrite,
        durationMs: Date.now() - started,
        error: {
          class: "transient",
          code: "pack-inspect-timeout",
          message: `Pack preflight exceeded ${budgetMs} ms waiting for an in-flight write to ${packFolder}. Session ${sessionId} stays readable.`,
          packFolder,
          seed,
          sessionId,
          worldPath,
        },
      };
    }
  }

  while (Date.now() - started <= budgetMs) {
    const remaining = budgetMs - (Date.now() - started);
    let inspection;
    try {
      inspection = await Promise.race([
        inspectOnce({ minecraftVersion, packFolder, sourceHint }),
        sleep(Math.max(1, remaining)).then(() => ({ timedOut: true })),
      ]);
    } catch (error) {
      lastTransient = {
        class: "transient",
        code: "io-busy",
        message: error.message || `Pack inspection stayed busy for ${packFolder}.`,
        packFolder,
        seed,
        sessionId,
        worldPath,
      };
      inspection = null;
    }

    if (inspection?.timedOut) {
      return {
        ok: false,
        timedOut: true,
        waitedForWrite,
        durationMs: Date.now() - started,
        error: {
          class: "transient",
          code: "pack-inspect-timeout",
          message: `Pack preflight exceeded ${budgetMs} ms for ${packFolder}. Session ${sessionId} stays readable.`,
          packFolder,
          seed,
          sessionId,
          worldPath,
        },
      };
    }

    if (inspection) {
      waitedForWrite = waitedForWrite || Boolean(inspection.waitedForWrite);
      const failure = producerFailure(inspection);
      const transient =
        failure.kind === "transient" ||
        failure.code === "io-busy" ||
        failure.code === "write-wait-timeout";
      const ready =
        inspection.ok === true &&
        inspection.completeForSession === true &&
        inspection.loadable === true;
      if (ready) {
        return {
          ok: true,
          inspection,
          waitedForWrite,
          durationMs: Date.now() - started,
          packContentHash: inspection.packContentHash || null,
          generationSource: inspection.generationSource || null,
          files: inspection.files || [],
          suggestedWorldDatapackName: inspection.suggestedWorldDatapackName || "workshop-pack",
        };
      }
      if (!transient) {
        return {
          ok: false,
          inspection,
          waitedForWrite,
          durationMs: Date.now() - started,
          error: mapInspectionFailure(inspection, {
            packFolder,
            seed,
            sessionId,
            worldPath,
            minecraftVersion,
          }),
        };
      }
      lastTransient = mapInspectionFailure(inspection, {
        packFolder,
        seed,
        sessionId,
        worldPath,
        minecraftVersion,
      });
    }

    const left = budgetMs - (Date.now() - started);
    if (left <= 0) break;
    await sleep(Math.min(delay, left));
    delay = Math.min(delay * 2, 1_000);
  }

  return {
    ok: false,
    timedOut: true,
    waitedForWrite,
    durationMs: Date.now() - started,
    error: {
      class: "transient",
      code: lastTransient?.code === "write-wait-timeout" || lastTransient?.code === "io-busy"
        ? "pack-inspect-timeout"
        : lastTransient?.code || "pack-inspect-timeout",
      message:
        lastTransient?.message ||
        `Pack preflight exceeded ${budgetMs} ms for ${packFolder}. Session ${sessionId} stays readable.`,
      packFolder,
      seed,
      sessionId,
      worldPath,
    },
  };
}

export async function resolveVanillaPackFolder(minecraftVersion, packFolder) {
  const source = await getVanillaGenerationSource(minecraftVersion);
  if (!source?.ok) {
    return {
      ok: false,
      error: {
        class: source?.failure?.kind || "permanent",
        code: source?.failure?.code || "vanilla-generation-source-missing",
        message:
          source?.failure?.message ||
          `Vanilla generation source for Minecraft ${minecraftVersion} is missing.`,
        packFolder,
        minecraftVersion,
      },
    };
  }
  return {
    ok: true,
    packFolder: source.packFolder || `vanilla:${minecraftVersion}`,
    generationSource: source.generationSource || "vanilla-datapack",
  };
}

export async function copyInspectedPack({ packFolder, files, worldPath, datapackName }) {
  const destination = path.join(worldPath, "datapacks", datapackName);
  await fs.mkdir(destination, { recursive: true });
  let copied = 0;
  for (const file of files || []) {
    const relative = String(file.path || "");
    if (!relative || relative.includes("\0") || path.isAbsolute(relative) || relative.split("/").includes("..")) {
      const error = new Error(`Pack file path ${relative} escapes ${packFolder}.`);
      error.permanent = true;
      error.code = "path-outside-pack";
      throw error;
    }
    const from = path.resolve(packFolder, relative);
    if (!isInside(packFolder, from)) {
      const error = new Error(`Pack file path ${relative} escapes ${packFolder}.`);
      error.permanent = true;
      error.code = "path-outside-pack";
      throw error;
    }
    const to = path.join(destination, relative);
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.copyFile(from, to);
    copied += 1;
  }
  return { destination, copied };
}

export async function hashWorldDatapack({ minecraftVersion, worldPath, datapackName }) {
  if (!worldPath || !datapackName || datapackName === "vanilla") return null;
  const folder = path.join(worldPath, "datapacks", datapackName);
  if (!fsSync.existsSync(folder)) return null;
  const inspection = await inspectPack(minecraftVersion, folder);
  if (inspection?.ok && inspection.packContentHash && inspection.completeForSession) {
    return {
      hash: inspection.packContentHash,
      complete: true,
      inspection,
    };
  }
  return {
    hash: inspection?.packContentHash || null,
    complete: false,
    inspection,
  };
}

export async function findWorldDatapackName(worldPath, preferredName) {
  if (preferredName && preferredName !== "vanilla") {
    const preferred = path.join(worldPath, "datapacks", preferredName);
    if (fsSync.existsSync(preferred)) return preferredName;
  }
  const sidecar = await readWorldPackSidecar(worldPath);
  if (sidecar?.worldDatapackName && sidecar.worldDatapackName !== "vanilla") {
    const folder = path.join(worldPath, "datapacks", sidecar.worldDatapackName);
    if (fsSync.existsSync(folder)) return sidecar.worldDatapackName;
  }
  const datapacks = path.join(worldPath, "datapacks");
  if (!fsSync.existsSync(datapacks)) return preferredName || null;
  const entries = await fs.readdir(datapacks, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (fsSync.existsSync(path.join(datapacks, entry.name, "pack.mcmeta"))) return entry.name;
  }
  return preferredName || null;
}

export async function copiedDatapackEnabled({ worldPath, datapackName, logText }) {
  if (!datapackName || datapackName === "vanilla") return true;
  const folder = path.join(worldPath, "datapacks", datapackName);
  if (!fsSync.existsSync(path.join(folder, "pack.mcmeta"))) return false;
  const enabled = await readEnabledDatapacks(worldPath);
  if (enabled.some((name) => name === datapackName || name === `file/${datapackName}` || name.endsWith(datapackName))) {
    return true;
  }
  if (logText && new RegExp(datapackName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(logText)) {
    return true;
  }
  return fsSync.existsSync(folder);
}

export async function preflightSessionPack(session) {
  const started = Date.now();
  const extrasBase = {
    packFolder: session.packFolder,
    seed: session.seed,
    sessionId: session.sessionId,
    worldPath: session.worldPath,
    minecraftVersion: session.minecraftVersion,
  };
  const reopen = Boolean(session.worldPath && worldHasLevelDat(session.worldPath));
  session.sourcePackFolderMissing = false;

  let inspectFolder = session.packFolder;
  let vanilla = isVanillaPackToken(session.packFolder);
  if (vanilla) {
    const resolved = await resolveVanillaPackFolder(session.minecraftVersion, session.packFolder);
    if (!resolved.ok) {
      return { ok: false, error: { ...resolved.error, ...extrasBase }, durationMs: Date.now() - started };
    }
    inspectFolder = resolved.packFolder;
    session.generationSource = resolved.generationSource || "vanilla-datapack";
  }

  if (reopen) {
    let worldSeed = null;
    try {
      worldSeed = await readWorldSeed(session.worldPath);
    } catch {
      worldSeed = null;
    }
    if (worldSeed == null) {
      return {
        ok: false,
        durationMs: Date.now() - started,
        error: {
          class: "permanent",
          code: "world-unreadable",
          message: `World save path ${session.worldPath} cannot be opened.`,
          ...extrasBase,
        },
      };
    }
    if (String(worldSeed) !== String(session.seed)) {
      return {
        ok: false,
        durationMs: Date.now() - started,
        error: {
          class: "permanent",
          code: "world-seed-mismatch",
          message: `World ${session.worldPath} seed ${worldSeed} does not match requested seed ${session.seed}.`,
          ...extrasBase,
          worldSeed,
          requestedSeed: session.seed,
        },
      };
    }
  }

  const sourceMissing = !vanilla && !fsSync.existsSync(session.packFolder);
  if (sourceMissing && !reopen) {
    return {
      ok: false,
      durationMs: Date.now() - started,
      error: {
        class: "permanent",
        code: "pack-folder-missing",
        message: `Pack folder ${session.packFolder} is missing.`,
        ...extrasBase,
      },
    };
  }

  let inspectionResult = null;
  if (!sourceMissing) {
    inspectionResult = await inspectPackForSession({
      minecraftVersion: session.minecraftVersion,
      packFolder: inspectFolder,
      seed: session.seed,
      sessionId: session.sessionId,
      worldPath: session.worldPath,
      sourceHint: session.sourceHint || null,
      cachePath: session.cachePath,
    });
    session.waitedForWrite = Boolean(inspectionResult.waitedForWrite);
    session.packInspectDurationMs = inspectionResult.durationMs;
    if (!inspectionResult.ok) {
      return {
        ok: false,
        durationMs: Date.now() - started,
        error: inspectionResult.error,
      };
    }
  }

  if (reopen) {
    const sidecar = await readWorldPackSidecar(session.worldPath);
    const datapackName = vanilla
      ? "vanilla"
      : await findWorldDatapackName(
          session.worldPath,
          inspectionResult?.suggestedWorldDatapackName || sidecar?.worldDatapackName || session.worldDatapackName,
        );
    session.worldDatapackName = datapackName;
    let worldHash = sidecar?.packContentHash || null;
    if (!vanilla) {
      const worldCopy = await hashWorldDatapack({
        minecraftVersion: session.minecraftVersion,
        worldPath: session.worldPath,
        datapackName,
      });
      if (worldCopy?.hash) worldHash = worldCopy.hash;
      if (sourceMissing) {
        if (!worldCopy?.complete) {
          return {
            ok: false,
            durationMs: Date.now() - started,
            error: {
              class: "permanent",
              code: "pack-folder-missing",
              message: `Source pack folder ${session.packFolder} is missing and world ${session.worldPath} has no complete copied datapack.`,
              ...extrasBase,
            },
          };
        }
        session.sourcePackFolderMissing = true;
        session.packContentHash = worldCopy.hash;
        session.generationSource = sidecar?.generationSource || session.generationSource || "custom-pack";
        session.copyFileCount = sidecar?.copyFileCount ?? session.copyFileCount ?? 0;
        session.packInspectDurationMs = Date.now() - started;
        return { ok: true, reopen: true, durationMs: Date.now() - started };
      }
      if (!worldCopy?.complete) {
        return {
          ok: false,
          durationMs: Date.now() - started,
          error: {
            class: "permanent",
            code: "world-unreadable",
            message: `World ${session.worldPath} is missing a complete copied datapack.`,
            ...extrasBase,
          },
        };
      }
    } else if (sourceMissing) {
      session.sourcePackFolderMissing = true;
    }

    const requestedHash = inspectionResult?.packContentHash || worldHash;
    if (worldHash && requestedHash && worldHash !== requestedHash) {
      return {
        ok: false,
        durationMs: Date.now() - started,
        error: {
          class: "permanent",
          code: "world-pack-mismatch",
          message: `World ${session.worldPath} pack hash ${worldHash} does not match requested pack hash ${requestedHash} from ${session.packFolder} seed ${session.seed}.`,
          ...extrasBase,
          worldPackHash: worldHash,
          requestedPackHash: requestedHash,
        },
      };
    }
    session.packContentHash = worldHash || requestedHash;
    session.generationSource =
      inspectionResult?.generationSource || sidecar?.generationSource || session.generationSource;
    session.copyFileCount = sidecar?.copyFileCount ?? inspectionResult?.files?.length ?? 0;
    session.packInspectDurationMs = Date.now() - started;
    return { ok: true, reopen: true, durationMs: Date.now() - started };
  }

  session.packContentHash = inspectionResult.packContentHash;
  session.generationSource = vanilla
    ? inspectionResult.generationSource || session.generationSource || "vanilla-datapack"
    : inspectionResult.generationSource;
  session.worldDatapackName = vanilla ? "vanilla" : inspectionResult.suggestedWorldDatapackName;
  session.waitedForWrite = Boolean(inspectionResult.waitedForWrite);
  session.copyFileCount = 0;

  if (!vanilla) {
    await fs.mkdir(session.worldPath, { recursive: true });
    const copied = await copyInspectedPack({
      packFolder: session.packFolder,
      files: inspectionResult.files,
      worldPath: session.worldPath,
      datapackName: session.worldDatapackName,
    });
    session.copyFileCount = copied.copied;
    session.copiedDatapackPath = copied.destination;
  }

  await writeWorldPackSidecar(session.worldPath, {
    seed: session.seed,
    packFolder: session.packFolder,
    packContentHash: session.packContentHash,
    generationSource: session.generationSource,
    worldDatapackName: session.worldDatapackName,
    copyFileCount: session.copyFileCount,
    minecraftVersion: session.minecraftVersion,
  });

  session.packInspectDurationMs = Date.now() - started;
  if (session.packInspectDurationMs > PACK_PREFLIGHT_BUDGET_MS) {
    return {
      ok: false,
      durationMs: session.packInspectDurationMs,
      error: {
        class: "transient",
        code: "pack-inspect-timeout",
        message: `Pack preflight and copy exceeded ${PACK_PREFLIGHT_BUDGET_MS} ms for ${session.packFolder}. Session ${session.sessionId} stays readable.`,
        ...extrasBase,
      },
    };
  }
  return { ok: true, reopen: false, durationMs: session.packInspectDurationMs };
}

export function hashFileSync(filePath) {
  return crypto.createHash("sha256").update(fsSync.readFileSync(filePath)).digest("hex");
}

export { isVanillaPackToken };
