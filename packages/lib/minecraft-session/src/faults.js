const DEFAULT_FAULTS = Object.freeze({
  delayStopSaveMs: 0,
  crashAfterReady: false,
  interruptDownload: false,
  dropEventSubscriber: false,
  failWorldSave: false,
});

let faults = { ...DEFAULT_FAULTS };
let downloadInterruptRemaining = 0;

function asBool(value) {
  if (value === true || value === 1) return true;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    return normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "always";
  }
  return false;
}

function asNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

export function parseFaultEnv(raw = process.env.MINECRAFT_SESSION_FAULTS) {
  if (raw == null || raw === "") return { ...DEFAULT_FAULTS };
  const text = String(raw).trim();
  if (!text) return { ...DEFAULT_FAULTS };
  if (text.startsWith("{")) {
    try {
      return normalizeFaults(JSON.parse(text));
    } catch {
      return { ...DEFAULT_FAULTS };
    }
  }
  const parsed = {};
  for (const part of text.split(/[,\s]+/)) {
    if (!part) continue;
    const eq = part.indexOf("=");
    if (eq < 0) {
      parsed[part] = true;
      continue;
    }
    parsed[part.slice(0, eq)] = part.slice(eq + 1);
  }
  return normalizeFaults(parsed);
}

export function normalizeFaults(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  return {
    delayStopSaveMs: asNumber(source.delayStopSaveMs),
    crashAfterReady: asBool(source.crashAfterReady),
    interruptDownload: source.interruptDownload === "always" || source.interruptDownload === "always-fail"
      ? "always"
      : asBool(source.interruptDownload) || asNumber(source.interruptDownload) > 0
        ? (asNumber(source.interruptDownload) || true)
        : false,
    dropEventSubscriber: asBool(source.dropEventSubscriber),
    failWorldSave: asBool(source.failWorldSave),
  };
}

export function currentFaults() {
  return { ...faults };
}

export function faultsAreOff(current = faults) {
  return (
    !current.delayStopSaveMs &&
    !current.crashAfterReady &&
    !current.interruptDownload &&
    !current.dropEventSubscriber &&
    !current.failWorldSave
  );
}

export function applyFaults(input) {
  if (input == null || input === false || input?.clear === true) {
    faults = { ...DEFAULT_FAULTS };
    downloadInterruptRemaining = 0;
    return currentFaults();
  }
  faults = normalizeFaults(input);
  if (faults.interruptDownload === "always") downloadInterruptRemaining = Number.POSITIVE_INFINITY;
  else if (faults.interruptDownload === true) downloadInterruptRemaining = 2;
  else if (typeof faults.interruptDownload === "number") downloadInterruptRemaining = faults.interruptDownload;
  else downloadInterruptRemaining = 0;
  return currentFaults();
}

export function loadFaultsFromEnv() {
  return applyFaults(parseFaultEnv());
}

export function shouldInterruptDownload() {
  if (downloadInterruptRemaining <= 0) return false;
  if (downloadInterruptRemaining !== Number.POSITIVE_INFINITY) downloadInterruptRemaining -= 1;
  return true;
}

export function resetFaultsForTests() {
  faults = { ...DEFAULT_FAULTS };
  downloadInterruptRemaining = 0;
}

loadFaultsFromEnv();
