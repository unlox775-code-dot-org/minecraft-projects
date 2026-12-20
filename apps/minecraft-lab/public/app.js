const state = {
  screen: "start-session",
  defaults: null,
  start: null,
  session: null,
  requestId: null,
};

const $ = (id) => document.getElementById(id);

async function api(path, options) {
  const response = await fetch(path, options);
  return response.json();
}

async function post(path, body) {
  return api(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body || {}),
  });
}

function showScreen(name) {
  state.screen = name;
  for (const panel of document.querySelectorAll("[data-screen-panel]")) {
    panel.hidden = panel.dataset.screenPanel !== name;
  }
  for (const button of document.querySelectorAll(".nav-item")) {
    button.classList.toggle("is-active", button.dataset.screen === name);
  }
}

function currentInputs() {
  return {
    storePath: state.defaults.storePath,
    cachePath: $("cache-path").value || state.defaults.cachePath,
    minecraftVersion: $("minecraft-version").value || state.defaults.minecraftVersion,
    packFolder: $("pack-folder").value,
    seed: $("seed").value,
    mode: $("mode").value,
    worldSavePath: $("world-save").value,
    filter: $("experiment-filter").value,
  };
}

function renderExperiments(start) {
  const list = $("experiment-list");
  list.replaceChildren();
  for (const row of start.experiments || []) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = `${row.idea} · ${row.seedStatusSummary || "no seeds declared"}`;
    button.classList.toggle("is-selected", start.selectedExperiment?.experimentId === row.experimentId);
    button.addEventListener("click", () => loadStart({ experimentId: row.experimentId }));
    item.append(button);
    list.append(item);
  }
}

function renderStart(start) {
  state.start = start;
  $("start-banners").textContent = (start.banners || []).join(" · ");
  $("empty-store").hidden = !start.emptyStore;
  $("empty-store").textContent = start.emptyStoreMessage || "";
  $("store-failure").hidden = !start.storeFailure;
  $("store-failure").textContent = start.storeFailure
    ? `${start.storeFailure.message} (${start.storeFailure.storePath || start.storePath})`
    : "";
  $("experiment-miss").hidden = !start.experimentFailure;
  $("experiment-miss").textContent = start.experimentFailure
    ? `Experiment ${start.experimentFailure.experimentId || ""} was not loaded. ${start.experimentFailure.message}`
    : "";
  $("minecraft-version").value = start.minecraftVersion;
  $("cache-path").value = start.cachePath;
  $("pack-folder").value = start.packFolder || "";
  $("seed").value = start.seed;
  $("mode").value = start.mode || "server";
  $("world-save").value = start.worldSavePath || "";
  $("runtime-badge").textContent = start.runtime?.ready
    ? "Runtime: ready"
    : `Runtime: ${start.runtime?.missing || start.runtime?.status || "not ready"}`;
  $("open-runtime").hidden = Boolean(start.runtime?.ready);
  $("client-note").hidden = start.mode !== "client";
  $("client-note").textContent =
    start.mode === "client"
      ? "Client start opens the Minecraft window on that world. Spectator stays a button after the world is ready."
      : "";
  $("handoff-note").hidden = !start.handoff;
  $("handoff-note").textContent = start.handoff
    ? start.handoff.loaded
      ? `Handoff loaded Experiment ${start.handoff.experimentId}. Inspect the pack snapshot before Start.`
      : `Handoff Experiment ${start.handoff.experimentId} was not found. Start stays off.`
    : "";
  $("start-session").disabled = !start.startEnabled;
  $("start-blocked").textContent = start.startEnabled ? "" : (start.startBlockedReasons || []).join(" ");
  const selected = start.selectedExperiment;
  $("experiment-card").hidden = !selected;
  if (selected) {
    $("experiment-idea").textContent = selected.idea;
    $("experiment-id").textContent = selected.experimentId;
    $("experiment-pack").textContent = selected.packSnapshotPath;
    $("experiment-seeds").textContent = `Known seeds: ${(selected.seeds || []).join(", ") || "none"}`;
    $("experiment-notes").textContent = selected.notes || "";
  }
  const inspection = start.inspection;
  if (!inspection) {
    $("pack-status").textContent = start.packFolder
      ? "Pack inspection has not completed."
      : "Type or paste a pack folder, then inspect it before Start.";
    $("pack-biomes").textContent = "";
    $("pack-hash").textContent = "";
    $("pack-missing").textContent = "";
  } else {
    $("pack-status").textContent = inspection.canStart
      ? `Readable, loadable, complete for launch: ${inspection.packFolder}`
      : inspection.failure?.message || `Pack folder ${inspection.packFolder} is not ready to start.`;
    $("pack-biomes").textContent = `Biomes: ${(inspection.biomeNames || []).join(", ") || "none named"}`;
    $("pack-hash").textContent = inspection.packContentHash ? `packContentHash ${inspection.packContentHash}` : "";
    $("pack-missing").textContent = (inspection.missingReferences || []).length
      ? `Missing references: ${inspection.missingReferences.join(", ")}`
      : "";
  }
  renderExperiments(start);
}

async function loadStart(extra = {}) {
  const inputs = { ...currentInputs(), ...extra };
  const start = await post("/api/start-session-screen", inputs);
  renderStart(start);
}

function renderStatus(status) {
  state.session = status;
  const session = status.session || {};
  $("session-state").textContent = session.state
    ? `Session ${session.sessionId || ""}: ${session.state}`
    : "No session yet.";
  $("world-path").textContent = session.worldPath || "";
  $("ports").textContent = session.ports ? JSON.stringify(session.ports) : "";
  $("status-pack").textContent = session.packFolder || status.selection?.packFolder || "";
  $("status-seed").textContent = session.seed || status.selection?.seed || "";
  $("status-mode").textContent = session.mode || status.selection?.mode || "server";
  $("log-path").textContent = session.logPath || status.logs?.logPath || "";
  $("viewpoint").textContent = session.viewpoint ? JSON.stringify(session.viewpoint) : "";
  $("last-error").textContent = status.mismatch?.message || session.lastError?.message || "";
  $("history-status").textContent = status.history
    ? status.history.status === "saved"
      ? "saved"
      : status.history.status === "retry-in-progress"
        ? "retry still in progress"
        : status.history.failure?.message || status.history.status
    : status.selection?.experimentId
      ? "waiting for world-ready, stop, or crash"
      : "pack-folder start writes no Experiment history";
  $("unsaved").textContent = session.unsaved ? JSON.stringify(session.unsaved) : "";
  $("log-lines").textContent = (status.logs?.lines || []).join("\n");
  $("session-gap").hidden = !status.sessionGap;
  $("session-gap").textContent = status.sessionGap
    ? `Session event gap from ${status.sessionGap.fromSequenceNumber} to ${status.sessionGap.toSequenceNumber}. Recovered with getMinecraftSession.`
    : "";
  $("cancel-queued").hidden = session.state !== "queued";
  $("spectator").disabled = !status.spectatorEnabled;
  $("reopen").disabled = !status.reopenEnabled;
  $("spectator-note").textContent = status.spectatorEnabled
    ? session.state === "spectator-ready"
      ? "Spectator is ready. Fly in the Minecraft window."
      : "Spectator is available. The app does not enter spectator automatically."
    : status.spectatorBlockedReason || "";
  $("reopen-note").textContent = status.reopenEnabled
    ? `Reopen will re-inspect ${session.packFolder || status.selection?.packFolder} and open ${session.worldPath || ""}.`
    : status.reopenBlockedReason || "";
}

async function loadStatus() {
  const status = await api("/api/session-status");
  renderStatus(status);
}

async function loadSetup() {
  const setup = await api(
    `/api/runtime-setup?minecraftVersion=${encodeURIComponent($("setup-version").value || state.defaults.minecraftVersion)}&cachePath=${encodeURIComponent($("setup-cache").value || state.defaults.cachePath)}`,
  );
  $("setup-version").value = setup.minecraftVersion;
  $("setup-cache").value = setup.cachePath;
  $("setup-badge").textContent = setup.runtime?.ready
    ? "Runtime: ready"
    : `Runtime: ${setup.runtime?.missing || setup.runtime?.status}`;
  $("jdk-path").textContent = setup.runtime?.jdkPath || "missing";
  $("jdk-match").textContent = setup.runtime?.jdkMatchesRelease ? "yes" : "no";
  $("jars-present").textContent = setup.runtime?.jarsPresent ? "yes" : "missing game files";
  $("eula-accepted").textContent = setup.runtime?.eulaAccepted ? "yes" : "EULA needed";
  $("cache-note").textContent = setup.cacheNote;
  $("eula-text").textContent = setup.eulaText;
  $("eula-link").href = setup.eulaUrl;
  $("setup-diagnostics").textContent = JSON.stringify(
    {
      runtime: setup.runtime,
      diagnostics: setup.diagnostics,
      storeDiagnostics: setup.storeDiagnostics,
      writeHistory: setup.writeHistory,
      lastInspection: setup.lastInspection,
    },
    null,
    2,
  );
}

function handoffFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const extra = {};
  if (params.has("experimentId")) extra.experimentId = params.get("experimentId");
  if (params.has("seed")) {
    extra.seed = params.get("seed");
    extra.keepSeed = true;
  }
  if (params.has("mode")) extra.mode = params.get("mode");
  return extra;
}

async function boot() {
  state.defaults = await api("/api/defaults");
  $("minecraft-version").value = state.defaults.minecraftVersion;
  $("cache-path").value = state.defaults.cachePath;
  $("seed").value = state.defaults.seed;
  $("setup-version").value = state.defaults.minecraftVersion;
  $("setup-cache").value = state.defaults.cachePath;
  await loadStart(handoffFromUrl());
  const events = new EventSource("/api/events");
  events.onmessage = async (message) => {
    const payload = JSON.parse(message.data);
    if (payload.channel === "experiments" && state.screen === "start-session") {
      await loadStart({ ...handoffFromUrl(), keepSeed: true });
    }
    if (payload.channel === "session" && state.screen === "session-status") {
      await loadStatus();
    }
  };
  const status = await api("/api/session-status");
  if (status.reattached) {
    renderStatus(status);
    showScreen("session-status");
  }
}

for (const button of document.querySelectorAll(".nav-item")) {
  button.addEventListener("click", async () => {
    showScreen(button.dataset.screen);
    if (button.dataset.screen === "session-status") await loadStatus();
    if (button.dataset.screen === "runtime-setup") await loadSetup();
    if (button.dataset.screen === "start-session") await loadStart({ ...handoffFromUrl(), keepSeed: true });
  });
}

$("experiment-filter").addEventListener("change", () => loadStart({ ...handoffFromUrl(), keepSeed: true }));
$("inspect-pack").addEventListener("click", () =>
  loadStart({
    ...handoffFromUrl(),
    packFolder: $("pack-folder").value,
    clearExperiment: !handoffFromUrl().experimentId,
    seed: $("seed").value,
    keepSeed: true,
  }),
);
$("pack-folder").addEventListener("change", () =>
  loadStart({
    ...handoffFromUrl(),
    packFolder: $("pack-folder").value,
    clearExperiment: !handoffFromUrl().experimentId,
    seed: $("seed").value,
    keepSeed: true,
  }),
);
$("minecraft-version").addEventListener("change", () =>
  loadStart({ ...handoffFromUrl(), keepSeed: true, seed: $("seed").value }),
);
$("mode").addEventListener("change", () =>
  loadStart({ ...handoffFromUrl(), mode: $("mode").value, keepSeed: true, seed: $("seed").value }),
);
$("use-vanilla").addEventListener("click", async () => {
  const token = await post("/api/vanilla-token", currentInputs());
  if (token.ok) {
    $("pack-folder").value = token.packFolder;
    await loadStart({
      ...handoffFromUrl(),
      packFolder: token.packFolder,
      clearExperiment: !handoffFromUrl().experimentId,
      keepSeed: true,
      seed: $("seed").value,
    });
  } else {
    $("pack-status").textContent = token.failure?.message || "Vanilla launch token is missing.";
  }
});
$("start-controls").addEventListener("submit", async (event) => {
  event.preventDefault();
  const inputs = currentInputs();
  state.requestId = `req-${crypto.randomUUID()}`;
  const started = await post("/api/start-session", {
    ...inputs,
    requestId: state.requestId,
    experimentId: state.start?.selectedExperiment?.experimentId,
    packSnapshotId: state.start?.selectedExperiment?.packSnapshotId,
    packSnapshotPath: state.start?.selectedExperiment?.packSnapshotPath,
  });
  if (!started.ok) {
    $("start-blocked").textContent = started.failure?.message || "Start failed.";
    return;
  }
  showScreen("session-status");
  await loadStatus();
});
$("open-runtime").addEventListener("click", async () => {
  showScreen("runtime-setup");
  await loadSetup();
});
$("stop-session").addEventListener("click", async () => {
  await post("/api/stop-session", { sessionId: state.session?.session?.sessionId });
  await loadStatus();
});
$("open-logs").addEventListener("click", async () => {
  const logs = await post("/api/read-logs", { sessionId: state.session?.session?.sessionId });
  $("log-path").textContent = logs.logPath || logs.failure?.message || "";
  $("log-lines").textContent = (logs.lines || []).join("\n");
});
$("cancel-queued").addEventListener("click", async () => {
  await post("/api/cancel-queued", { sessionId: state.session?.session?.sessionId });
  await loadStatus();
});
$("spectator").addEventListener("click", async () => {
  const spectator = await post("/api/spectator", { sessionId: state.session?.session?.sessionId });
  if (!spectator.ok) {
    $("spectator-note").textContent = spectator.failure?.message || "Spectator could not start.";
  }
  await loadStatus();
});
$("reopen").addEventListener("click", async () => {
  const session = state.session?.session || {};
  const reopened = await post("/api/reopen", {
    sessionId: session.sessionId,
    packFolder: session.packFolder || state.session?.selection?.packFolder,
    seed: session.seed || state.session?.selection?.seed,
    mode: session.mode || state.session?.selection?.mode,
    worldSavePath: session.worldPath || state.session?.selection?.worldSavePath,
    requestId: `req-${crypto.randomUUID()}`,
    experimentId: state.session?.selection?.experimentId,
  });
  if (!reopened.ok) {
    $("reopen-note").textContent = reopened.failure?.message || "Reopen stayed off.";
    await loadStatus();
    return;
  }
  await loadStatus();
});
$("back-start").addEventListener("click", async () => {
  showScreen("start-session");
  await loadStart({ ...handoffFromUrl(), keepSeed: true });
});
$("back-start-setup").addEventListener("click", async () => {
  showScreen("start-session");
  await loadStart({ ...handoffFromUrl(), keepSeed: true });
});
$("runtime-controls").addEventListener("submit", async (event) => {
  event.preventDefault();
  await post("/api/recheck-runtime", {
    minecraftVersion: $("setup-version").value,
    cachePath: $("setup-cache").value,
  });
  $("minecraft-version").value = $("setup-version").value;
  $("cache-path").value = $("setup-cache").value;
  await loadSetup();
});
$("download-files").addEventListener("click", async () => {
  $("setup-badge").textContent = "Downloading game files into the gitignored cache…";
  await post("/api/download-game-files", {
    minecraftVersion: $("setup-version").value,
    cachePath: $("setup-cache").value,
  });
  await loadSetup();
});
$("eula-confirm").addEventListener("change", () => {
  $("accept-eula").disabled = !$("eula-confirm").checked;
});
$("accept-eula").addEventListener("click", async () => {
  if (!$("eula-confirm").checked) return;
  await post("/api/accept-eula", {
    cachePath: $("setup-cache").value,
    confirmed: true,
  });
  await loadSetup();
});

boot();
