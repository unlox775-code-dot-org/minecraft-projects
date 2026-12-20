import { recordGenerationTelemetry } from "./telemetry.js";

const eventLog = [];
const waiters = [];
let eventSequence = 0;

function wakeWaiters() {
  const pending = waiters.splice(0);
  for (const resolve of pending) resolve();
}

export function lastGenerationEventSequenceNumber() {
  return eventSequence;
}

export function getGenerationEvents() {
  return eventLog.map((event) => ({ ...event }));
}

export function detectGenerationEventGap(events = eventLog) {
  if (!events.length) return { gap: false, missing: null, ranges: [] };
  const sequences = events
    .map((event) => event.eventSequenceNumber)
    .filter((value) => Number.isInteger(value))
    .sort((a, b) => a - b);
  if (!sequences.length) return { gap: false, missing: null, ranges: [] };
  const missing = [];
  if (sequences[0] !== 1) missing.push({ from: 1, to: sequences[0] - 1 });
  let expected = sequences[0] === 1 ? 1 : sequences[0];
  for (const sequence of sequences) {
    if (sequence > expected) missing.push({ from: expected, to: sequence - 1 });
    expected = Math.max(expected, sequence + 1);
  }
  if (!missing.length) return { gap: false, missing: null, ranges: [] };
  const first = missing[0];
  const last = missing[missing.length - 1];
  return {
    gap: true,
    missing: missing.length === 1 && first.from === first.to ? String(first.from) : `${first.from}-${last.to}`,
    ranges: missing,
  };
}

export function emitGenerationEvent(type, payload = {}) {
  eventSequence += 1;
  const event = {
    type,
    event: type,
    eventSequenceNumber: eventSequence,
    requestId: payload.requestId ?? null,
    sweepId: payload.sweepId ?? null,
    seed: payload.seed ?? null,
    sequenceNumber: payload.sequenceNumber ?? null,
    status: payload.status ?? null,
    packFolder: payload.packFolder ?? null,
    region: payload.region ?? null,
    summary: payload.summary ?? null,
    failure: payload.failure ?? null,
    class: payload.class ?? payload.failure?.class ?? null,
    code: payload.code ?? payload.failure?.code ?? null,
    reason: payload.reason ?? payload.failure?.reason ?? null,
    at: new Date().toISOString(),
  };
  eventLog.push(event);
  recordGenerationTelemetry({
    event: "generation-event",
    type,
    eventSequenceNumber: event.eventSequenceNumber,
    requestId: event.requestId,
    sweepId: event.sweepId,
    seed: event.seed,
    sequenceNumber: event.sequenceNumber,
    status: event.status,
  });
  wakeWaiters();
  return { ...event };
}

function waitForNextEvent(signal) {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    };
    waiters.push(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    });
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function withGap(event, lastSeen) {
  if (event.eventSequenceNumber === lastSeen + 1) return { ...event, gap: null };
  const from = lastSeen + 1;
  const to = event.eventSequenceNumber - 1;
  const gap = {
    from,
    to,
    missing: from === to ? String(from) : `${from}-${to}`,
  };
  recordGenerationTelemetry({
    event: "event-gap",
    missing: gap.missing,
    from,
    to,
    nextEventSequenceNumber: event.eventSequenceNumber,
  });
  return { ...event, gap };
}

export async function* iterateGenerationEvents(options = {}) {
  const signal = options.signal;
  let lastSeen;
  if (options.lastSequenceNumber == null || options.lastSequenceNumber === "") {
    lastSeen = Number.isInteger(options._subscribedAt) ? options._subscribedAt : eventSequence;
  } else {
    lastSeen = Number(options.lastSequenceNumber);
    if (!Number.isInteger(lastSeen) || lastSeen < 0) lastSeen = 0;
  }
  while (!signal?.aborted) {
    const pending = eventLog.filter((event) => event.eventSequenceNumber > lastSeen);
    if (!pending.length) {
      await waitForNextEvent(signal);
      continue;
    }
    for (const event of pending) {
      if (signal?.aborted) return;
      const delivered = withGap(event, lastSeen);
      lastSeen = event.eventSequenceNumber;
      yield delivered;
    }
  }
}

export async function generationEvents(options = {}) {
  const subscribedAt = eventSequence;
  const controller = new AbortController();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener("abort", () => controller.abort(), { once: true });
  }
  const captured = { ...options, signal: controller.signal, _subscribedAt: subscribedAt };
  const iterable = iterateGenerationEvents(captured);
  return {
    ok: true,
    failure: null,
    lastSequenceNumber:
      options.lastSequenceNumber == null || options.lastSequenceNumber === ""
        ? subscribedAt
        : Number(options.lastSequenceNumber) || 0,
    events: iterable,
    close() {
      controller.abort();
    },
    [Symbol.asyncIterator]() {
      return iterable;
    },
  };
}
