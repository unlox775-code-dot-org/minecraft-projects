export function failure(klass, code, reason, extras = {}) {
  const fail = {
    class: klass,
    code,
    reason,
    packFolder: extras.packFolder ?? null,
    seed: extras.seed ?? null,
    region: extras.region ?? null,
    volumePath: extras.volumePath ?? extras.path ?? null,
    path: extras.path ?? extras.volumePath ?? null,
    minecraftVersion: extras.minecraftVersion ?? null,
    cachePath: extras.cachePath ?? null,
    x: extras.x ?? null,
    y: extras.y ?? null,
    z: extras.z ?? null,
    formatVersion: extras.formatVersion ?? null,
    requestId: extras.requestId ?? null,
    sweepId: extras.sweepId ?? null,
    sequenceNumber: extras.sequenceNumber ?? null,
  };
  return fail;
}

export function failResult(klass, code, reason, extras = {}) {
  const fail = failure(klass, code, reason, extras);
  return {
    ok: false,
    class: klass,
    code,
    reason,
    packFolder: fail.packFolder,
    seed: fail.seed,
    region: fail.region,
    volumePath: fail.volumePath,
    path: fail.path,
    minecraftVersion: fail.minecraftVersion,
    cachePath: fail.cachePath,
    formatVersion: fail.formatVersion,
    requestId: fail.requestId,
    sweepId: fail.sweepId,
    sequenceNumber: fail.sequenceNumber,
    failure: fail,
  };
}

export function okResult(fields = {}) {
  return {
    ok: true,
    failure: null,
    ...fields,
  };
}

export async function asResult(worker, extras = {}) {
  try {
    return await worker();
  } catch (error) {
    return failResult(
      "transient",
      extras.transientCode || "io-busy",
      error?.message || "The call failed with an unexpected error.",
      extras,
    );
  }
}
