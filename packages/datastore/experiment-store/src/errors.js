export const CALLER_VISIBLE_WAIT_MS = 30_000;

export function failure(className, code, message, extras = {}) {
  return {
    class: className,
    code,
    message,
    storePath: extras.storePath ?? null,
    experimentId: extras.experimentId ?? null,
    recordKind: extras.recordKind ?? null,
    idea: extras.idea ?? null,
    packSnapshotFolder: extras.packSnapshotFolder ?? null,
    packSnapshotPath: extras.packSnapshotPath ?? null,
    fileName: extras.fileName ?? extras.relativePath ?? null,
    relativePath: extras.relativePath ?? extras.fileName ?? null,
    idempotencyKey: extras.idempotencyKey ?? null,
    timeRange: extras.timeRange ?? null,
    reason: extras.reason ?? null,
    missingReferences: extras.missingReferences ?? undefined,
    seed: extras.seed ?? null,
    fileSeed: extras.fileSeed ?? null,
    requestedSeed: extras.requestedSeed ?? extras.seed ?? null,
    volumeId: extras.volumeId ?? null,
    volumeFilePath: extras.volumeFilePath ?? extras.volumePath ?? null,
    volumePath: extras.volumePath ?? extras.volumeFilePath ?? null,
  };
}

export function failResult(className, code, message, extras = {}) {
  const result = {
    ok: false,
    failure: failure(className, code, message, extras),
  };
  if (extras.stillHeld) result.stillHeld = true;
  return result;
}

export function permanent(code, message, extras = {}) {
  return failResult("permanent", code, message, extras);
}

export function transient(code, message, extras = {}) {
  return failResult("transient", code, message, extras);
}

export function timeRangeNow(startedAt) {
  return {
    startedAt: startedAt || new Date().toISOString(),
    endedAt: new Date().toISOString(),
  };
}

export function isTransientIo(error) {
  return ["EBUSY", "EAGAIN", "EMFILE", "ENFILE", "EINTR", "ETIMEDOUT", "EIO"].includes(error?.code);
}
