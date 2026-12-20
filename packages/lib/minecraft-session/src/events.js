const listeners = new Set();
const eventLog = [];
let sequenceNumber = 0;

export function currentSequenceNumber() {
  return sequenceNumber;
}

export function recordedEvents() {
  return eventLog.slice();
}

export function emitSessionEvent({ sessionId, event, payload, cachePath, persist }) {
  sequenceNumber += 1;
  const record = {
    sequenceNumber,
    sessionId,
    event,
    time: new Date().toISOString(),
    payload: payload || {},
  };
  eventLog.push(record);
  if (persist) persist(record, cachePath);
  for (const listener of listeners) {
    if (listener.sessionId && listener.sessionId !== sessionId) continue;
    try {
      listener.onEvent(record);
    } catch {
      // Subscriber errors never drop the event log or other subscribers.
    }
  }
  return record;
}

export function subscribeSessionEvents({ onEvent, lastSeenSequenceNumber, sessionId }) {
  if (typeof lastSeenSequenceNumber === "number") {
    for (const record of eventLog) {
      if (record.sequenceNumber <= lastSeenSequenceNumber) continue;
      if (sessionId && record.sessionId !== sessionId) continue;
      try {
        onEvent(record);
      } catch {
        // Replay delivery is at least once; a subscriber throw does not stop replay.
      }
    }
  }
  const listener = { onEvent, sessionId: sessionId || null };
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function restoreEventLog(records) {
  for (const record of records) {
    if (!record || typeof record.sequenceNumber !== "number") continue;
    if (eventLog.some((item) => item.sequenceNumber === record.sequenceNumber && item.sessionId === record.sessionId)) {
      continue;
    }
    eventLog.push(record);
    if (record.sequenceNumber > sequenceNumber) sequenceNumber = record.sequenceNumber;
  }
  eventLog.sort((a, b) => a.sequenceNumber - b.sequenceNumber);
}
