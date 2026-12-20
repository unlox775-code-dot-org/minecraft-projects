import { appendJsonl, pathExists, readFileSafe } from "./fsutil.js";
import { eventsPath, resolveStorePath } from "./paths.js";
import { faultsFor } from "./faults.js";
import { recordTelemetry } from "./runtime-state.js";
import { readWriteLog } from "./persist.js";

const subscribers = new Map();

function storeKey(storePath) {
  return resolveStorePath(storePath);
}

function subscriberList(storePath) {
  const key = storeKey(storePath);
  if (!subscribers.has(key)) subscribers.set(key, new Set());
  return subscribers.get(key);
}

export function operationToEvent(operation) {
  switch (operation) {
    case "saveExperiment":
      return "experiment-saved";
    case "updateNotes":
      return "notes-updated";
    case "declareSeeds":
      return "seeds-declared";
    case "saveBlockVolume":
      return "volume-saved";
    case "saveSeedFailure":
      return "seed-failed";
    case "saveSessionPointer":
      return "session-pointer-saved";
    default:
      return "experiment-updated";
  }
}

export function buildEventPayload(storePath, operation, result, extras = {}) {
  const event = extras.event || operationToEvent(operation);
  const payload = {
    event,
    storePath: resolveStorePath(storePath),
    experimentId: extras.experimentId || result.experimentId || null,
    sequenceNumber: result.sequenceNumber,
    time: extras.time || new Date().toISOString(),
  };
  if (extras.idea != null) payload.idea = extras.idea;
  if (extras.seed != null) payload.seed = String(extras.seed);
  if (extras.volumeId != null) payload.volumeId = extras.volumeId;
  if (result.volumeId != null) payload.volumeId = result.volumeId;
  if (extras.seedList) payload.seedList = extras.seedList.map((seed) => String(seed));
  if (extras.reason != null) payload.reason = extras.reason;
  if (extras.pointerId != null) payload.pointerId = extras.pointerId;
  if (result.pointerId != null) payload.pointerId = result.pointerId;
  return payload;
}

export async function appendDurableEvent(storePath, payload) {
  await appendJsonl(eventsPath(storePath), payload);
}

export async function readDurableEvents(storePath) {
  const file = eventsPath(storePath);
  if (await pathExists(file)) {
    const read = await readFileSafe(file);
    if (read.ok) {
      const events = [];
      for (const line of read.bytes.toString("utf8").split("\n")) {
        if (!line.trim()) continue;
        events.push(JSON.parse(line));
      }
      if (events.length > 0) return events;
    }
  }
  return reconstructEventsFromWriteLog(storePath);
}

async function reconstructEventsFromWriteLog(storePath) {
  const entries = await readWriteLog(storePath);
  return entries.map((entry) =>
    buildEventPayload(
      storePath,
      entry.operation,
      {
        experimentId: entry.experimentId,
        sequenceNumber: entry.sequenceNumber,
        volumeId: entry.volumeId,
        pointerId: entry.pointerId,
      },
      {
        experimentId: entry.experimentId,
        idea: entry.idea,
        seed: entry.seed,
        volumeId: entry.volumeId,
        seedList: entry.seedList,
        reason: entry.reason,
        pointerId: entry.pointerId,
        time: entry.time,
      },
    ),
  );
}

function gapEvent(storePath, fromSequenceNumber, toSequenceNumber) {
  return {
    event: "sequence-gap",
    gap: true,
    storePath: resolveStorePath(storePath),
    fromSequenceNumber,
    toSequenceNumber,
    sequenceNumber: fromSequenceNumber,
    time: new Date().toISOString(),
  };
}

function deliver(subscriber, payload) {
  if (subscriber.dropped) return;
  try {
    subscriber.onEvent(payload);
  } catch {
    // Subscriber errors never block the store.
  }
}

function deliverWithGaps(storePath, subscriber, payload) {
  if (payload.sequenceNumber != null && subscriber.lastDelivered != null) {
    const expected = subscriber.lastDelivered + 1;
    if (payload.sequenceNumber > expected) {
      deliver(subscriber, gapEvent(storePath, expected, payload.sequenceNumber - 1));
      recordTelemetry(storePath, {
        event: "subscription-gap",
        fromSequenceNumber: expected,
        toSequenceNumber: payload.sequenceNumber - 1,
      });
    }
  }
  deliver(subscriber, payload);
  if (payload.sequenceNumber != null) {
    subscriber.lastDelivered = Math.max(subscriber.lastDelivered || 0, payload.sequenceNumber);
  }
}

export async function publishDurableEvents(storePath, payloads) {
  for (const payload of payloads) {
    await appendDurableEvent(storePath, payload);
    const list = subscriberList(storePath);
    for (const subscriber of list) {
      if (subscriber.dropped) continue;
      if (subscriber.liveAfter != null && payload.sequenceNumber <= subscriber.liveAfter) continue;
      queueMicrotask(() => deliverWithGaps(storePath, subscriber, payload));
    }
  }
}

export async function watchExperiments(options = {}) {
  const storePath = resolveStorePath(options.storePath);
  const subscription = options.subscription;
  const onEvent =
    typeof subscription === "function"
      ? subscription
      : typeof subscription?.onEvent === "function"
        ? (event) => subscription.onEvent(event)
        : typeof options.onEvent === "function"
          ? options.onEvent
          : null;
  if (!onEvent) {
    return {
      ok: false,
      failure: {
        class: "permanent",
        code: "invalid-input",
        message: "watchExperiments requires a subscription callback.",
        storePath,
      },
    };
  }

  const lastSeen =
    options.lastSeenSequenceNumber ?? options.lastSeenSequence ?? options.lastSequenceNumber ?? null;
  const events = await readDurableEvents(storePath);
  const lastSequenceNumber = events.reduce((max, event) => Math.max(max, event.sequenceNumber || 0), 0);

  const subscriber = {
    onEvent,
    dropped: false,
    lastDelivered: lastSeen == null ? lastSequenceNumber : Number(lastSeen) || 0,
    liveAfter: lastSeen == null ? lastSequenceNumber : null,
  };

  const unsubscribe = () => {
    subscriber.dropped = true;
    subscriberList(storePath).delete(subscriber);
  };

  if (faultsFor(storePath).dropWatchSubscriber) {
    subscriber.dropped = true;
    recordTelemetry(storePath, { event: "subscription-dropped", lastSeenSequenceNumber: lastSeen });
    return {
      ok: true,
      lastSequenceNumber,
      dropped: true,
      unsubscribe,
    };
  }

  subscriberList(storePath).add(subscriber);

  if (lastSeen != null) {
    const seen = Number(lastSeen) || 0;
    const missed = events
      .filter((event) => (event.sequenceNumber || 0) > seen)
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber);
    let expected = seen + 1;
    const replayed = [];
    for (const event of missed) {
      if (event.sequenceNumber > expected) {
        const gap = gapEvent(storePath, expected, event.sequenceNumber - 1);
        deliver(subscriber, gap);
        replayed.push(gap);
        recordTelemetry(storePath, {
          event: "subscription-gap",
          fromSequenceNumber: expected,
          toSequenceNumber: event.sequenceNumber - 1,
        });
      }
      deliver(subscriber, event);
      replayed.push(event);
      expected = event.sequenceNumber + 1;
      subscriber.lastDelivered = event.sequenceNumber;
    }
    if (missed.length === 0 && lastSequenceNumber > seen) {
      const gap = gapEvent(storePath, seen + 1, lastSequenceNumber);
      deliver(subscriber, gap);
      replayed.push(gap);
    }
    recordTelemetry(storePath, {
      event: "subscription-replay",
      lastSeenSequenceNumber: seen,
      replayed: replayed.length,
    });
  } else {
    recordTelemetry(storePath, {
      event: "subscription-start",
      lastSequenceNumber,
    });
  }

  return {
    ok: true,
    lastSequenceNumber: lastSeen == null ? lastSequenceNumber : Math.max(lastSequenceNumber, Number(lastSeen) || 0),
    unsubscribe,
  };
}

export function dropAllSubscribers(storePath) {
  for (const subscriber of subscriberList(storePath)) {
    subscriber.dropped = true;
  }
  subscriberList(storePath).clear();
}
