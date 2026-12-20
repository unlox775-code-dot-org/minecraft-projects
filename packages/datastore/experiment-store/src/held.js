import { writeJsonAtomic, readJsonSafe, pathExists } from "./fsutil.js";
import { heldWritesPath, resolveStorePath } from "./paths.js";

const heldLocks = new Map();
const inFlight = new Map();

function inFlightSet(storePath) {
  const key = resolveStorePath(storePath);
  if (!inFlight.has(key)) inFlight.set(key, new Set());
  return inFlight.get(key);
}

export function markHeldInFlight(storePath, heldId) {
  inFlightSet(storePath).add(heldId);
}

export function unmarkHeldInFlight(storePath, heldId) {
  inFlightSet(storePath).delete(heldId);
}

export function heldWriteInFlight(storePath, heldId) {
  return inFlightSet(storePath).has(heldId);
}

function withHeldLock(storePath, worker) {
  const key = resolveStorePath(storePath);
  const previous = heldLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  heldLocks.set(
    key,
    previous.then(() => current),
  );
  return previous.then(worker).finally(() => {
    release();
    if (heldLocks.get(key) === current) heldLocks.delete(key);
  });
}

function encodeOptions(options) {
  const copy = JSON.parse(
    JSON.stringify(options, (_key, value) => {
      if (typeof Buffer !== "undefined" && Buffer.isBuffer(value)) {
        return { __heldBytes: true, base64: value.toString("base64") };
      }
      if (value instanceof Uint8Array) {
        return { __heldBytes: true, base64: Buffer.from(value).toString("base64") };
      }
      return value;
    }),
  );
  return copy;
}

function decodeOptions(options) {
  if (!options || typeof options !== "object") return options;
  if (Array.isArray(options)) return options.map(decodeOptions);
  if (options.__heldBytes && options.base64) {
    return Buffer.from(options.base64, "base64");
  }
  const out = {};
  for (const [key, value] of Object.entries(options)) {
    out[key] = decodeOptions(value);
  }
  return out;
}

export async function readHeldWrites(storePath) {
  const file = heldWritesPath(storePath);
  if (!(await pathExists(file))) return [];
  const read = await readJsonSafe(file);
  if (!read.ok) return [];
  const writes = Array.isArray(read.value?.writes) ? read.value.writes : Array.isArray(read.value) ? read.value : [];
  return writes.map((entry) => ({
    ...entry,
    options: decodeOptions(entry.options || {}),
  }));
}

async function writeHeldWrites(storePath, writes) {
  const encoded = writes.map((entry) => ({
    ...entry,
    options: encodeOptions(entry.options || {}),
  }));
  await writeJsonAtomic(heldWritesPath(storePath), { writes: encoded });
}

export async function persistHeldWrite(storePath, held) {
  return withHeldLock(storePath, async () => {
    const writes = await readHeldWrites(storePath);
    const index = writes.findIndex((entry) => entry.id === held.id);
    const next = {
      id: held.id,
      operation: held.operation,
      acceptedAt: held.acceptedAt || new Date().toISOString(),
      recordKind: held.recordKind,
      experimentId: held.experimentId ?? held.options?.experimentId ?? null,
      options: held.options,
    };
    if (index === -1) writes.push(next);
    else writes[index] = { ...writes[index], ...next };
    await writeHeldWrites(storePath, writes);
    return next;
  });
}

export async function clearHeldWrite(storePath, heldId) {
  return withHeldLock(storePath, async () => {
    const writes = await readHeldWrites(storePath);
    await writeHeldWrites(
      storePath,
      writes.filter((entry) => entry.id !== heldId),
    );
  });
}

export async function heldWriteCount(storePath) {
  return (await readHeldWrites(storePath)).length;
}
