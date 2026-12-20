const lines = [];

export function recordGenerationTelemetry(entry) {
  const line = {
    at: new Date().toISOString(),
    ...entry,
  };
  lines.push(line);
  const text = `[chunk-sampler] ${line.event || "telemetry"} ${JSON.stringify(line)}`;
  try {
    if (entry?.level === "error") console.error(text);
    else console.error(text);
  } catch {
    // Telemetry must never fail customer work if the process log stream is gone.
  }
  return line;
}

export function getGenerationTelemetry() {
  return lines.slice();
}

export function clearGenerationTelemetry() {
  lines.length = 0;
}
