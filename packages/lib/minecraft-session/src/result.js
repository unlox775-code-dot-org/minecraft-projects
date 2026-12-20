export function failResult(klass, code, message, extras = {}) {
  const error = {
    class: klass,
    code,
    message,
    packFolder: extras.packFolder ?? null,
    seed: extras.seed ?? null,
    worldPath: extras.worldPath ?? null,
    sessionId: extras.sessionId ?? null,
    cachePath: extras.cachePath ?? null,
    logPath: extras.logPath ?? null,
    minecraftVersion: extras.minecraftVersion ?? null,
    setupStatus: extras.setupStatus ?? null,
    port: extras.port ?? null,
    file: extras.file ?? null,
    requestId: extras.requestId ?? null,
    mode: extras.mode ?? null,
  };
  for (const [key, value] of Object.entries(extras)) {
    if (error[key] === undefined) error[key] = value;
  }
  return {
    ok: false,
    error,
    ...extras,
  };
}

export function okResult(fields = {}) {
  return {
    ok: true,
    error: null,
    ...fields,
  };
}
