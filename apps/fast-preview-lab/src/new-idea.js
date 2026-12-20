import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import {
  explainBiomePack as packageExplainBiomePack,
  inspectPack as packageInspectPack,
  writeBiomePack as packageWriteBiomePack,
} from "../../../packages/lib/worldgen-files/index.js";
import { saveExperiment as packageSaveExperiment } from "../../../packages/datastore/experiment-store/index.js";
import { launchDefaults } from "./defaults.js";
import { recordLog } from "./logs.js";

const SAVE_RETRY_START_MS = 40;
const SAVE_RETRY_CAP_MS = 1000;

const bench = {
  writeQueueDepth: 0,
  writeRunning: false,
  writeState: "idle",
  saveQueueDepth: 0,
  saveRunning: false,
  saveState: "idle",
  lastWrite: null,
  lastExplain: null,
  lastPropose: null,
  lastSave: null,
  savedExperimentId: null,
  packSnapshotPath: null,
  unsaved: true,
  workingPackFolder: null,
};

let writeTail = Promise.resolve();
let saveTail = Promise.resolve();
let founderWrites = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function failureKind(result) {
  return (
    result?.failure?.kind ||
    result?.failure?.class ||
    result?.kind ||
    result?.class ||
    null
  );
}

function isTransient(result) {
  if (!result || result.ok !== false) return false;
  if (result.stillHeld === true) return true;
  return failureKind(result) === "transient";
}

function namedPermanentSaveFailure(result, extras = {}) {
  const failure = result?.failure || {};
  const experimentId = extras.experimentId || result?.experimentId || failure.experimentId || null;
  const pack = extras.packSnapshotFolder || failure.packSnapshotFolder || null;
  const storePath = extras.storePath || failure.storePath || null;
  const what = [
    experimentId ? `Experiment ${experimentId}` : "the Experiment",
    pack ? `pack ${pack}` : null,
    storePath ? `store ${storePath}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  return {
    ok: false,
    saved: false,
    stillHeld: false,
    experimentId: null,
    failure: {
      kind: "permanent",
      class: "permanent",
      code: failure.code || "save-failed",
      message: `Permanent save failure: ${what} was not saved. ${failure.message || "The store named a permanent error."}`,
      storePath,
      packSnapshotFolder: pack,
      experimentId,
    },
  };
}

export function founderWriteCount() {
  return founderWrites;
}

export function ideaBenchStatus() {
  return {
    ok: true,
    writeQueueDepth: bench.writeQueueDepth,
    writeState: bench.writeState,
    saveQueueDepth: bench.saveQueueDepth,
    saveState: bench.saveState,
    unsaved: bench.unsaved,
    savedExperimentId: bench.savedExperimentId,
    packSnapshotPath: bench.packSnapshotPath,
    workingPackFolder: bench.workingPackFolder,
    lastWrite: bench.lastWrite,
    lastExplain: bench.lastExplain,
    lastPropose: bench.lastPropose,
    lastSave: bench.lastSave,
  };
}

function refreshWriteState() {
  if (bench.writeRunning) bench.writeState = "writing";
  else if (bench.writeQueueDepth > 0) bench.writeState = "queued";
  else bench.writeState = "idle";
}

function refreshSaveState() {
  if (bench.saveRunning) bench.saveState = "saving";
  else if (bench.saveQueueDepth > 0) bench.saveState = "queued";
  else if (bench.savedExperimentId && !bench.unsaved) bench.saveState = "saved";
  else bench.saveState = "idle";
}

function enqueueWrite(worker) {
  bench.writeQueueDepth += 1;
  const queuedBehind = bench.writeRunning || bench.writeQueueDepth > 1;
  if (queuedBehind && !bench.writeRunning) bench.writeState = "queued";
  if (bench.writeRunning) bench.writeState = "writing";
  const run = writeTail.then(async () => {
    bench.writeRunning = true;
    refreshWriteState();
    founderWrites += 1;
    try {
      return await worker({ queued: queuedBehind });
    } finally {
      founderWrites -= 1;
      bench.writeRunning = false;
      bench.writeQueueDepth = Math.max(0, bench.writeQueueDepth - 1);
      refreshWriteState();
    }
  });
  writeTail = run.then(
    () => {},
    () => {},
  );
  return run;
}

function enqueueSave(worker) {
  bench.saveQueueDepth += 1;
  if (bench.saveRunning) bench.saveState = "saving";
  else bench.saveState = bench.saveQueueDepth > 1 ? "queued" : "saving";
  const run = saveTail.then(async () => {
    bench.saveRunning = true;
    refreshSaveState();
    founderWrites += 1;
    try {
      return await worker();
    } finally {
      founderWrites -= 1;
      bench.saveRunning = false;
      bench.saveQueueDepth = Math.max(0, bench.saveQueueDepth - 1);
      refreshSaveState();
    }
  });
  saveTail = run.then(
    () => {},
    () => {},
  );
  return run;
}

function rewordIdea(idea, helperRewording) {
  const original = String(idea || "").trim();
  if (typeof helperRewording === "string" && helperRewording.trim()) {
    return helperRewording.trim().replace(/\s+/g, " ");
  }
  return original.replace(/\s+/g, " ");
}

function stopReasonFor({ write, explain }) {
  const missing = [
    ...new Set([
      ...(write?.missingReferences || []),
      ...(explain?.missingReferences || []),
      ...(write?.failure?.missingReferences || []),
      ...(explain?.failure?.missingReferences || []),
    ]),
  ];
  const uninterpreted = write?.uninterpretedPhrases || [];
  if (write?.ok === false && write?.failure?.code === "idea-empty") {
    return { code: "idea-empty", message: write.failure.message, missingReferences: missing };
  }
  if (write?.ok === false && write?.failure?.code === "write-incomplete") {
    return {
      code: "write-incomplete",
      message: write.failure.message,
      filesLanded: write.filesLanded || write.failure?.filesLanded || [],
      filesMissing: write.filesMissing || write.failure?.filesMissing || [],
      missingReferences: missing,
    };
  }
  if (missing.length) {
    return {
      code: write?.failure?.code || explain?.failure?.code || "missing-reference",
      message: `The pack is missing referenced ids: ${missing.join(", ")}.`,
      missingReferences: missing,
    };
  }
  if (explain && explain.loadable !== true) {
    return {
      code: explain.failure?.code || "unloadable-pack",
      message: explain.failure?.message || "The pack is unloadable.",
      missingReferences: missing,
    };
  }
  if (uninterpreted.length) {
    return {
      code: "uninterpreted-phrases",
      message: `Uninterpreted phrases remain: ${uninterpreted.join("; ")}.`,
      uninterpretedPhrases: uninterpreted,
      missingReferences: missing,
    };
  }
  if (write?.ok === false) {
    return {
      code: write.failure?.code || "write-failed",
      message: write.failure?.message || "The pack write failed.",
      missingReferences: missing,
    };
  }
  return null;
}

function decorateWrite(result, extras = {}) {
  const hashProvided = Boolean(result?.packContentHash);
  return {
    ...result,
    queued: extras.queued === true || Boolean(result?.waitedBecause),
    writeState: extras.queued ? "queued" : "writing",
    packContentHash: result?.packContentHash || null,
    hashNote: hashProvided
      ? null
      : `packContentHash was not provided. Pack folder: ${result?.packFolder || extras.packFolder || "unknown"}. Minecraft version: ${result?.minecraftVersion || extras.minecraftVersion || "unknown"}.`,
    unsaved: true,
  };
}

export async function writeBiomePack(input = {}) {
  const defaults = launchDefaults();
  const payload = {
    minecraftVersion: input.minecraftVersion || defaults.minecraftVersion,
    packFolder: input.packFolder || defaults.workingPackFolder,
    biomeIdea: input.biomeIdea ?? input.idea ?? "",
    biomeName: input.biomeName || undefined,
    namespace: input.namespace || undefined,
    baseBiome: input.baseBiome || undefined,
  };
  bench.workingPackFolder = payload.packFolder;
  return enqueueWrite(async ({ queued }) => {
    const started = Date.now();
    if (payload.packFolder && String(payload.biomeIdea || "").trim()) {
      await fs.mkdir(payload.packFolder, { recursive: true }).catch(() => {});
    }
    const result = decorateWrite(await packageWriteBiomePack(payload), {
      queued,
      packFolder: payload.packFolder,
      minecraftVersion: payload.minecraftVersion,
    });
    bench.lastWrite = result;
    bench.unsaved = true;
    bench.savedExperimentId = bench.savedExperimentId;
    recordLog({
      operation: "writeBiomePack",
      durationMs: Date.now() - started,
      ok: result?.ok !== false,
      code: result?.failure?.code || null,
      packFolder: payload.packFolder,
      biomeName: result?.biomeName || null,
      queued,
      waitedBecause: result?.waitedBecause || "",
    });
    return result;
  });
}

export async function explainBiomePack(input = {}) {
  const defaults = launchDefaults();
  const minecraftVersion = input.minecraftVersion || defaults.minecraftVersion;
  const packFolder = input.packFolder || defaults.workingPackFolder;
  const biomeName = input.biomeName || undefined;
  founderWrites += 1;
  const started = Date.now();
  try {
    const result = await packageExplainBiomePack(minecraftVersion, packFolder, biomeName);
    const inspected = await packageInspectPack(minecraftVersion, packFolder, biomeName);
    const decorated = {
      ...result,
      inspect: {
        loadable: inspected.loadable,
        completeForGenerator: inspected.completeForGenerator,
        missingReferences: inspected.missingReferences || [],
        packContentHash: inspected.packContentHash || null,
      },
      packContentHash: result.packContentHash || inspected.packContentHash || null,
      hashNote:
        result.packContentHash || inspected.packContentHash
          ? null
          : `packContentHash was not provided. Pack folder: ${packFolder}. Minecraft version: ${minecraftVersion}.`,
    };
    bench.lastExplain = decorated;
    recordLog({
      operation: "explainBiomePack",
      durationMs: Date.now() - started,
      ok: decorated?.ok !== false,
      code: decorated?.failure?.code || null,
      packFolder,
      biomeName: decorated?.biomeName || biomeName || null,
    });
    return decorated;
  } finally {
    founderWrites -= 1;
  }
}

export async function proposeBiomePack(input = {}) {
  const defaults = launchDefaults();
  const originalIdea = input.biomeIdea ?? input.idea ?? "";
  if (!String(originalIdea).trim()) {
    const empty = {
      ok: false,
      proposed: false,
      stopReason: { code: "idea-empty", message: "A Biome Idea is required and cannot be empty." },
      failure: {
        kind: "permanent",
        class: "permanent",
        code: "idea-empty",
        message: "A Biome Idea is required and cannot be empty.",
      },
      unsaved: true,
      replacedSavedPack: false,
    };
    bench.lastPropose = empty;
    return empty;
  }
  const rewordedIdea = rewordIdea(originalIdea, input.helperRewording);
  const write = await writeBiomePack({
    ...input,
    minecraftVersion: input.minecraftVersion || defaults.minecraftVersion,
    packFolder: input.packFolder || defaults.workingPackFolder,
    biomeIdea: rewordedIdea,
  });
  const explain = await explainBiomePack({
    minecraftVersion: input.minecraftVersion || defaults.minecraftVersion,
    packFolder: write.packFolder || input.packFolder || defaults.workingPackFolder,
    biomeName: write.biomeName || input.biomeName,
  });
  let stopReason = stopReasonFor({ write, explain });
  let preview = null;
  if (!stopReason) {
    const { generateAndPreview } = await import("./preview.js");
    preview = await generateAndPreview({
      minecraftVersion: input.minecraftVersion || defaults.minecraftVersion,
      cachePath: input.cachePath,
      packFolder: write.packFolder || input.packFolder || defaults.workingPackFolder,
      seed: input.seed || "42",
      region: input.region,
      generationDepth: input.generationDepth || "blocks",
      jdkPath: input.jdkPath,
    });
    if (preview?.ok === false) {
      stopReason = {
        code: preview.failure?.code || preview.code || "generation-failed",
        message:
          preview.failure?.message ||
          preview.reason ||
          `Generate-and-preview failed for pack ${write.packFolder}, seed ${preview.seed || input.seed || "42"}.`,
        missingReferences: preview.missingReferences || preview.failure?.missingReferences || [],
        packFolder: preview.packFolder || write.packFolder,
        seed: preview.seed || input.seed || "42",
        region: preview.region || input.region || null,
      };
    }
  }
  const result = {
    ok: !stopReason,
    proposed: true,
    preview,
    originalIdea,
    rewordedIdea,
    helperRewordingApplied: Boolean(typeof input.helperRewording === "string" && input.helperRewording.trim()),
    write,
    explain,
    files: write.files || explain.files || [],
    guessNotes: write.guessNotes || [],
    uninterpretedPhrases: write.uninterpretedPhrases || [],
    missingReferences: stopReason?.missingReferences || write.missingReferences || explain.missingReferences || [],
    biomeName: write.biomeName || explain.biomeName || null,
    packFolder: write.packFolder || input.packFolder || defaults.workingPackFolder,
    packContentHash: write.packContentHash || explain.packContentHash || null,
    loadable: explain.loadable === true,
    stopReason,
    unsaved: true,
    replacedSavedPack: false,
    savedExperimentId: bench.savedExperimentId,
    failure: stopReason
      ? {
          kind: "permanent",
          class: "permanent",
          code: stopReason.code,
          message: stopReason.message,
          missingReferences: stopReason.missingReferences || [],
        }
      : write.ok === false
        ? write.failure
        : null,
  };
  bench.lastPropose = result;
  bench.unsaved = true;
  recordLog({
    operation: "proposeBiomePack",
    ok: result.ok,
    code: stopReason?.code || write.failure?.code || null,
    packFolder: result.packFolder,
    biomeName: result.biomeName,
  });
  return result;
}

async function inspectWorkingPack(minecraftVersion, packFolder) {
  return packageInspectPack(minecraftVersion, packFolder);
}

export async function saveExperiment(input = {}) {
  const defaults = launchDefaults();
  const storePath = input.storePath || defaults.storePath;
  const packSnapshotFolder = input.packSnapshotFolder || input.packFolder || defaults.workingPackFolder;
  const idea = input.idea ?? input.biomeIdea ?? "";
  const notes = input.notes ?? "";
  const minecraftVersion = input.minecraftVersion || defaults.minecraftVersion;
  const biomeName = input.biomeName || undefined;
  const idempotencyKey = input.idempotencyKey || randomUUID();

  return enqueueSave(async () => {
    bench.saveState = "saving";
    bench.lastSave = {
      ok: false,
      saved: false,
      saving: true,
      experimentId: null,
      storePath,
      packSnapshotFolder,
      idea,
      idempotencyKey,
    };

    try {
      const storeStat = await fs.stat(storePath);
      if (!storeStat.isDirectory()) {
        const unreadable = namedPermanentSaveFailure(
          {
            failure: {
              code: "store-path-unreadable",
              message: `Store path is unreadable: ${storePath}.`,
              storePath,
            },
          },
          { storePath, packSnapshotFolder },
        );
        bench.lastSave = unreadable;
        return unreadable;
      }
    } catch (error) {
      if (error?.code && error.code !== "ENOENT") {
        const unreadable = namedPermanentSaveFailure(
          {
            failure: {
              code: "store-path-unreadable",
              message: `Store path is unreadable: ${storePath}. ${error.message}`,
              storePath,
            },
          },
          { storePath, packSnapshotFolder },
        );
        bench.lastSave = unreadable;
        return unreadable;
      }
    }

    const inspection = await inspectWorkingPack(minecraftVersion, packSnapshotFolder);
    if (
      inspection?.writeState === "write-incomplete" ||
      inspection?.incompleteWrite ||
      inspection?.failure?.code === "write-incomplete"
    ) {
      const blocked = {
        ok: false,
        saved: false,
        saving: false,
        experimentId: null,
        failure: {
          kind: "permanent",
          class: "permanent",
          code: "write-incomplete",
          message:
            inspection.failure?.message ||
            `The working pack is write-incomplete. Files that landed: ${(inspection.filesLanded || []).join(", ") || "unnamed"}. Files that did not: ${(inspection.filesMissing || []).join(", ") || "unnamed remainder"}. Save stays disabled.`,
          filesLanded: inspection.filesLanded || [],
          filesMissing: inspection.filesMissing || [],
          packSnapshotFolder,
          storePath,
        },
      };
      bench.lastSave = blocked;
      return blocked;
    }

    let delay = SAVE_RETRY_START_MS;
    let attempts = 0;
    const started = Date.now();
    let last = null;
    while (true) {
      attempts += 1;
      try {
        last = await packageSaveExperiment({
          storePath,
          idea,
          packSnapshotFolder,
          notes,
          idempotencyKey,
          minecraftVersion,
          biomeName,
        });
      } catch (error) {
        const code = error?.code || "";
        const permanentThrow = ["EEXIST", "ENOTDIR", "EACCES", "EPERM"].includes(code);
        last = {
          ok: false,
          failure: {
            kind: permanentThrow ? "permanent" : "transient",
            class: permanentThrow ? "permanent" : "transient",
            code: permanentThrow ? "store-path-unreadable" : "disk-busy",
            message: permanentThrow
              ? `Store path is unreadable: ${storePath}. ${error.message}`
              : `The store stayed busy while saving to ${storePath}. ${error.message}`,
            storePath,
            packSnapshotFolder,
          },
        };
      }
      if (last?.ok === true && last.experimentId) {
        const kept = {
          ok: true,
          saved: true,
          saving: false,
          experimentId: last.experimentId,
          sequenceNumber: last.sequenceNumber,
          savedPackFiles: last.savedPackFiles,
          packSnapshotPath: last.packSnapshotPath,
          packSnapshotId: last.packSnapshotId,
          createdAt: last.createdAt,
          updatedAt: last.updatedAt,
          loadable: last.loadable,
          missingReferences: last.missingReferences || [],
          idempotencyKey,
          storePath,
          retryAttempts: attempts - 1,
        };
        bench.lastSave = kept;
        bench.savedExperimentId = last.experimentId;
        bench.packSnapshotPath = last.packSnapshotPath;
        bench.unsaved = false;
        recordLog({
          operation: "saveExperiment",
          durationMs: Date.now() - started,
          ok: true,
          experimentId: last.experimentId,
          retryAttempts: attempts - 1,
          storePath,
        });
        return kept;
      }
      if (!isTransient(last)) {
        const permanent = namedPermanentSaveFailure(last, {
          storePath,
          packSnapshotFolder,
          experimentId: last?.experimentId || last?.failure?.experimentId,
        });
        bench.lastSave = permanent;
        recordLog({
          operation: "saveExperiment",
          durationMs: Date.now() - started,
          ok: false,
          code: permanent.failure.code,
          storePath,
          packSnapshotFolder,
        });
        return permanent;
      }
      recordLog({
        operation: "saveExperiment",
        retryAttempts: attempts,
        backoffMs: delay,
        outcome: "retry-transient",
        code: last?.failure?.code || last?.code || null,
        stillHeld: last?.stillHeld === true,
        storePath,
      });
      bench.lastSave = {
        ok: false,
        saved: false,
        saving: true,
        experimentId: null,
        stillHeld: last?.stillHeld === true,
        failure: last?.failure || null,
        retryAttempts: attempts,
        storePath,
        packSnapshotFolder,
      };
      await sleep(delay);
      delay = Math.min(delay * 2, SAVE_RETRY_CAP_MS);
    }
  });
}

export function applyReopenedIdea({ experimentId, packSnapshotPath, idea, notes, workingPackFolder } = {}) {
  bench.savedExperimentId = experimentId || bench.savedExperimentId;
  bench.packSnapshotPath = packSnapshotPath || bench.packSnapshotPath;
  bench.workingPackFolder = workingPackFolder || packSnapshotPath || bench.workingPackFolder;
  bench.unsaved = false;
  bench.saveState = "saved";
  bench.lastSave = {
    ok: true,
    saved: true,
    experimentId: bench.savedExperimentId,
    packSnapshotPath: bench.packSnapshotPath,
    idea: idea ?? null,
    notes: notes ?? null,
    reopened: true,
  };
  return {
    ok: true,
    reopened: true,
    unsaved: false,
    savedExperimentId: bench.savedExperimentId,
    packSnapshotPath: bench.packSnapshotPath,
    workingPackFolder: bench.workingPackFolder,
  };
}

export function clearIdeaBench() {
  bench.lastWrite = null;
  bench.lastExplain = null;
  bench.lastPropose = null;
  bench.unsaved = true;
  return {
    ok: true,
    cleared: true,
    workingPackFolder: bench.workingPackFolder,
    savedExperimentId: bench.savedExperimentId,
    packSnapshotPath: bench.packSnapshotPath,
    message: "Idea Bench and Pack Result were cleared on screen. The working folder and any saved Experiment stay in place.",
  };
}

export function resetIdeaBench() {
  bench.writeQueueDepth = 0;
  bench.writeRunning = false;
  bench.writeState = "idle";
  bench.saveQueueDepth = 0;
  bench.saveRunning = false;
  bench.saveState = "idle";
  bench.lastWrite = null;
  bench.lastExplain = null;
  bench.lastPropose = null;
  bench.lastSave = null;
  bench.savedExperimentId = null;
  bench.packSnapshotPath = null;
  bench.unsaved = true;
  bench.workingPackFolder = null;
}
