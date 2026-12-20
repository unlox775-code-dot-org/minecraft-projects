const logs = [];
const MAX_LOGS = 200;

function nowIso() {
  return new Date().toISOString();
}

export function recordLog(entry) {
  logs.push({ at: nowIso(), ...entry });
  if (logs.length > MAX_LOGS) logs.splice(0, logs.length - MAX_LOGS);
}

export function recentLogs() {
  return logs.slice();
}
