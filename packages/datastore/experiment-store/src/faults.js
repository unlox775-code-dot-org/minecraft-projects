import fs from "node:fs/promises";
import { resolveStorePath } from "./paths.js";

const faultsByStore = new Map();
const crashArmed = new Set();
const originalModes = new Map();

function keyFor(storePath) {
  return resolveStorePath(storePath);
}

export function faultsFor(storePath) {
  return faultsByStore.get(keyFor(storePath)) || {};
}

export function crashAfterAcceptArmed(storePath) {
  return crashArmed.has(keyFor(storePath)) || Boolean(faultsFor(storePath).crashAfterAccept);
}

export function consumeCrashAfterAccept(storePath) {
  const key = keyFor(storePath);
  const armed = crashArmed.has(key) || Boolean(faultsFor(storePath).crashAfterAccept);
  if (!armed) return false;
  crashArmed.delete(key);
  const current = { ...faultsFor(storePath) };
  delete current.crashAfterAccept;
  faultsByStore.set(key, current);
  return true;
}

export function armCrashAfterAccept(storePath) {
  crashArmed.add(keyFor(storePath));
}

export async function setStoreFaults(storePath, faults = {}) {
  const key = keyFor(storePath);
  const next = faults && typeof faults === "object" ? { ...faults } : {};
  faultsByStore.set(key, next);
  if (next.crashAfterAccept) crashArmed.add(key);
  else crashArmed.delete(key);

  if (next.unreadablePath) {
    try {
      const stat = await fs.stat(key);
      originalModes.set(key, stat.mode);
      await fs.chmod(key, 0);
    } catch {
      // Flag-only unreadability still applies if chmod fails.
    }
  } else if (originalModes.has(key)) {
    const mode = originalModes.get(key);
    originalModes.delete(key);
    await fs.chmod(key, mode).catch(() => {});
  }
  return next;
}

export function waitBudgetMs(storePath, fallback) {
  const override = faultsFor(storePath).waitBudgetMs;
  if (Number.isFinite(override) && override >= 0) return override;
  return fallback;
}

export function sequenceGapArmed(storePath) {
  return Boolean(faultsFor(storePath).sequenceGap);
}

export function consumeSequenceGap(storePath) {
  const key = keyFor(storePath);
  const current = faultsFor(storePath);
  if (!current.sequenceGap) return false;
  faultsByStore.set(key, { ...current, sequenceGap: false });
  return true;
}

export function pathForcedUnreadable(storePath) {
  return Boolean(faultsFor(storePath).unreadablePath);
}
