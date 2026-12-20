import { resolveStorePath } from "./paths.js";

const states = new Map();

function emptyState() {
  return {
    customerOps: 0,
    customerWaiters: [],
    lastRetryAt: null,
    lastBackoffMs: null,
    lastTransientError: null,
    lastIdempotencyKey: null,
    lastSaveOutcome: null,
    lastPointerOutcome: null,
    compactionState: "idle",
    indexState: "idle",
    backgroundWaitedForCustomer: false,
    telemetry: [],
    recovering: false,
  };
}

export function stateFor(storePath) {
  const key = resolveStorePath(storePath);
  if (!states.has(key)) states.set(key, emptyState());
  return states.get(key);
}

export function beginCustomerOp(storePath) {
  const state = stateFor(storePath);
  state.customerOps += 1;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    state.customerOps = Math.max(0, state.customerOps - 1);
    if (state.customerOps === 0) {
      const waiters = state.customerWaiters;
      state.customerWaiters = [];
      for (const resolve of waiters) resolve();
    }
  };
}

export function customerOpsInFlight(storePath) {
  return stateFor(storePath).customerOps;
}

export async function yieldToCustomerOps(storePath) {
  const state = stateFor(storePath);
  while (state.customerOps > 0) {
    state.backgroundWaitedForCustomer = true;
    await new Promise((resolve) => state.customerWaiters.push(resolve));
  }
}

export function recordTelemetry(storePath, entry) {
  const state = stateFor(storePath);
  const line = {
    at: new Date().toISOString(),
    storePath: resolveStorePath(storePath),
    ...entry,
  };
  state.telemetry.push(line);
  if (state.telemetry.length > 200) state.telemetry.shift();
  return line;
}

export function recordRetry(storePath, { backoffMs, failure }) {
  const state = stateFor(storePath);
  state.lastRetryAt = new Date().toISOString();
  state.lastBackoffMs = backoffMs ?? null;
  if (failure) state.lastTransientError = failure;
}

export function recordSaveOutcome(storePath, outcome) {
  const state = stateFor(storePath);
  state.lastSaveOutcome = outcome;
  if (outcome?.idempotencyKey) state.lastIdempotencyKey = outcome.idempotencyKey;
  if (outcome?.operation === "saveSessionPointer") {
    state.lastPointerOutcome = outcome;
  }
}

export function diagnosticsSnapshot(storePath) {
  const state = stateFor(storePath);
  return {
    lastRetryAt: state.lastRetryAt,
    lastBackoffMs: state.lastBackoffMs,
    lastTransientError: state.lastTransientError,
    lastIdempotencyKey: state.lastIdempotencyKey,
    lastSaveOutcome: state.lastSaveOutcome,
    lastPointerOutcome: state.lastPointerOutcome,
    compactionState: state.compactionState,
    indexState: state.indexState,
    backgroundWaitedForCustomer: state.backgroundWaitedForCustomer,
    telemetry: state.telemetry.slice(-40),
  };
}
