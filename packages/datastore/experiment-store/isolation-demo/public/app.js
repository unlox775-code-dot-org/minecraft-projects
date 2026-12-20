const SIMULATIONS = [
  ["unknown-experiment-id", "Unknown experiment id"],
  ["missing-pack-snapshot-folder", "Missing pack snapshot folder"],
  ["missing-volume-file", "Missing volume file"],
  ["unknown-volume-id", "Unknown volume id"],
  ["missing-pack-file", "Missing pack file"],
  ["idempotent-retry", "Idempotent retry"],
  ["overlapping-writes", "Overlapping writes"],
  ["transient-disk-failure", "Transient disk failure"],
  ["permanent-disk-failure", "Permanent disk failure"],
  ["crash-during-save", "Crash during save"],
  ["background-compaction", "Background compaction during save or read"],
  ["sequence-gap", "Sequence gap"],
  ["watch-reconnect", "Watch reconnect"],
  ["sandbox-isolation", "Sandbox isolation"],
];

const state = {
  defaults: null,
  mode: "real-read-only",
  experiments: [],
  record: null,
  history: [],
  events: [],
  lastReceivedSequence: 0,
  lastWrite: null,
  busy: false,
  telemetryCleared: false,
};

const $ = (id) => document.getElementById(id);

async function api(path, body) {
  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return response.json();
}

function sandboxMode() {
  return state.mode === "sandbox";
}

function currentStorePath() {
  return $("store-path").value.trim();
}

function newKey(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

function setBanner() {
  const banner = $("banner");
  if (sandboxMode()) {
    banner.className = "banner sandbox";
    banner.textContent = "SANDBOX — TEST WRITES";
  } else {
    banner.className = "banner real";
    banner.textContent = "REAL STORE — READ ONLY";
  }
  $("store-path-line").textContent = currentStorePath();
  $("write-forms").classList.toggle("hidden", !sandboxMode());
}

function showTab(name) {
  for (const tab of ["experiments", "history", "events", "diagnostics"]) {
    $(tab).classList.toggle("hidden", tab !== name);
    $(`tab-${tab}`).classList.toggle("active", tab === name);
  }
}

function explanationFor(record) {
  const sequence = record.lastSequenceNumber ?? 0;
  return `This store kept this idea, this pack snapshot, and this seed table, and sequence ${sequence} is the latest durable write for it.`;
}

function renderList() {
  const list = $("experiment-list");
  list.innerHTML = "";
  $("list-empty").classList.toggle("hidden", state.experiments.length > 0);
  for (const row of state.experiments) {
    const item = document.createElement("li");
    item.dataset.id = row.experimentId;
    if (state.record?.experimentId === row.experimentId) item.classList.add("active");
    const mark = sandboxMode() ? `<span class="sandbox-mark">sandbox</span>` : "";
    item.innerHTML = `<strong>${escapeHtml(row.idea)}</strong>${mark}<br /><span>${escapeHtml(row.seedStatusSummary || "")}</span>`;
    item.addEventListener("click", () => openExperiment(row.experimentId));
    list.appendChild(item);
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function renderRecord() {
  const box = $("record");
  const record = state.record;
  $("pack-files").innerHTML = "";
  $("pack-file-contents").classList.add("hidden");
  $("volume-record").classList.add("hidden");
  $("seed-table").querySelector("tbody").innerHTML = "";
  $("session-pointers").innerHTML = "";
  $("record-sentence").textContent = "";
  if (!record || record.ok === false) {
    box.className = record?.failure ? "failure" : "empty";
    box.textContent = record?.failure
      ? `${record.failure.class}: ${record.failure.code} — ${record.failure.message}`
      : "Pick an experiment row or type an experiment id.";
    return;
  }
  box.className = "";
  const mark = sandboxMode() ? " sandbox" : "";
  box.innerHTML = `
    <p><strong>Experiment id:</strong> ${escapeHtml(record.experimentId)}${mark ? ' <span class="sandbox-mark">sandbox</span>' : ""}</p>
    <p><strong>Idea:</strong> ${escapeHtml(record.idea)}</p>
    <p><strong>Notes:</strong> ${escapeHtml(record.notes || "")}</p>
    <p><strong>Pack snapshot:</strong> ${escapeHtml(record.packSnapshotPath || "")}</p>
    <p><strong>Minecraft version:</strong> ${escapeHtml(record.minecraftVersion || "")}</p>
  `;
  $("record-sentence").textContent = explanationFor(record);
  for (const file of record.packFiles || []) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.textContent = file.relativePath;
    chip.addEventListener("click", () => openPackFile(file.relativePath));
    $("pack-files").appendChild(chip);
  }
  const tbody = $("seed-table").querySelector("tbody");
  for (const row of record.seedTable || []) {
    const tr = document.createElement("tr");
    tr.className = row.status;
    const detail =
      row.status === "finished"
        ? row.volumeId
        : row.status === "failed"
          ? row.failureReason
          : "missing";
    tr.innerHTML = `<td>${escapeHtml(row.seed)}</td><td>${escapeHtml(row.status)}</td><td>${escapeHtml(detail || "")}</td>`;
    if (row.status === "finished" && row.volumeId) {
      tr.addEventListener("click", () => openVolume(row.volumeId));
    }
    tbody.appendChild(tr);
  }
  for (const pointer of record.sessionPointers || []) {
    const item = document.createElement("li");
    item.textContent = `seed ${pointer.seed} · ${pointer.worldPath} · ${pointer.mode} · ${pointer.startedAt} · ${pointer.stoppedAt || ""} · ${pointer.outcome}`;
    $("session-pointers").appendChild(item);
  }
}

function renderHistory() {
  const list = $("history-list");
  list.innerHTML = "";
  const latest = state.record?.lastSequenceNumber;
  for (const entry of state.history) {
    const item = document.createElement("li");
    if (entry.gap) {
      item.className = "gap";
      item.textContent = `missing sequence ${entry.fromSequenceNumber} to ${entry.toSequenceNumber}`;
    } else {
      item.textContent = `${entry.sequenceNumber} · ${entry.time} · ${entry.operation} · ${entry.experimentId || ""} · ${entry.outcome}`;
      if (latest && entry.sequenceNumber === latest) item.classList.add("latest");
    }
    list.appendChild(item);
  }
}

function renderEvents() {
  const list = $("event-feed");
  list.innerHTML = "";
  $("event-gap").classList.add("hidden");
  for (const event of state.events) {
    const item = document.createElement("li");
    if (event.gap || event.event === "sequence-gap") {
      item.className = "gap";
      item.textContent = `missing sequence ${event.fromSequenceNumber} to ${event.toSequenceNumber}`;
      $("event-gap").classList.remove("hidden");
      $("event-gap").textContent = item.textContent;
    } else {
      item.textContent = `${event.sequenceNumber} · ${event.event} · ${event.storePath} · ${event.experimentId || ""} · ${event.time} · ${JSON.stringify(event)}`;
    }
    list.appendChild(item);
  }
  $("last-seen-sequence").value = state.lastReceivedSequence || "";
}

async function refreshDiagnostics() {
  const diagnostics = await api("/api/diagnostics", { storePath: currentStorePath() });
  if (state.telemetryCleared) diagnostics.telemetry = [];
  $("diagnostics-view").textContent = JSON.stringify(
    {
      storePath: diagnostics.storePath,
      lastSequenceNumber: diagnostics.lastSequenceNumber,
      writeQueueDepth: diagnostics.writeQueueDepth,
      lastRetry: diagnostics.lastRetry,
      lastBackoff: diagnostics.lastBackoff,
      lastTransientError: diagnostics.lastTransientError,
      compactionState: diagnostics.compactionState,
      indexState: diagnostics.indexState,
      lastIdempotencyKey: diagnostics.lastIdempotencyKey,
      backgroundWaitedForCustomer: diagnostics.backgroundWaitedForCustomer,
      heldWriteCount: diagnostics.heldWriteCount,
    },
    null,
    2,
  );
  const log = $("telemetry-log");
  log.innerHTML = "";
  for (const line of diagnostics.telemetry || []) {
    const item = document.createElement("li");
    item.textContent = `${line.at} · ${line.event} · ${JSON.stringify(line)}`;
    log.appendChild(item);
  }
}

async function reloadInspector({ watch = true, lastSeenSequenceNumber } = {}) {
  const payload = {
    storePath: currentStorePath(),
    filter: $("filter").value,
    experimentId: $("experiment-id").value.trim() || undefined,
    mode: state.mode,
    watch,
    lastSeenSequenceNumber,
  };
  const result = await api("/api/inspect", payload);
  if (result.listed?.ok === false) {
    $("status-line").textContent = `${result.listed.failure.class}: ${result.listed.failure.message}`;
    state.experiments = [];
  } else {
    state.experiments = result.listed?.experiments || [];
    $("status-line").textContent = state.experiments.length
      ? `${state.experiments.length} experiment(s) in this store.`
      : "Empty list. This store has no saved experiments.";
  }
  state.history = result.history?.entries || [];
  if (payload.experimentId) state.record = result.record;
  if (result.watch && (watch || lastSeenSequenceNumber != null || state.events.length === 0)) {
    state.events = result.watch.events || [];
    state.lastReceivedSequence = result.watch.lastReceivedSequence || state.lastReceivedSequence || 0;
  }
  renderList();
  renderRecord();
  renderHistory();
  renderEvents();
  await refreshDiagnostics();
}

async function openExperiment(experimentId) {
  $("experiment-id").value = experimentId;
  const record = await api("/api/get", { storePath: currentStorePath(), experimentId });
  state.record = record;
  renderList();
  renderRecord();
  const history = await api("/api/history", {
    storePath: currentStorePath(),
    experimentId: $("history-experiment-id").value.trim() || undefined,
  });
  state.history = history.entries || [];
  renderHistory();
}

async function openPackFile(fileName) {
  const file = await api("/api/pack-file", {
    storePath: currentStorePath(),
    experimentId: state.record.experimentId,
    fileName,
  });
  $("pack-file-contents").classList.remove("hidden");
  $("pack-file-contents").textContent = file.ok
    ? `${file.fileName} (${file.encoding}${file.roleHint ? `, ${file.roleHint}` : ""})\n\n${file.contents}`
    : `${file.failure.class}: ${file.failure.code} — ${file.failure.message}`;
}

async function openVolume(volumeId) {
  const volume = await api("/api/volume", { storePath: currentStorePath(), volumeId });
  $("volume-record").classList.remove("hidden");
  $("volume-record").textContent = volume.ok
    ? JSON.stringify(volume, null, 2)
    : `${volume.failure.class}: ${volume.failure.code} — ${volume.failure.message}`;
}

function setBusy(busy, label) {
  state.busy = busy;
  for (const id of [
    "save-experiment",
    "save-volume",
    "declare-seeds",
    "fail-seed",
    "update-notes",
    "save-pointer",
    "retry-same-key",
    "load-fixture",
  ]) {
    $(id).disabled = busy;
  }
  if (label) $("write-state").textContent = label;
}

async function pollWriteState(storePath) {
  while (state.busy) {
    const diagnostics = await api("/api/diagnostics", { storePath });
    if (diagnostics.lastTransientError || diagnostics.lastRetry) {
      $("write-state").textContent = "retrying";
    } else if ((diagnostics.writeQueueDepth || 0) > 0) {
      $("write-state").textContent = "queued";
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

async function runWrite(path, body, prefix, reuseKey) {
  if (!sandboxMode()) return;
  const key = reuseKey || newKey(prefix);
  $("idempotency-key").value = key;
  const payload = {
    ...body,
    mode: "sandbox",
    storePath: currentStorePath(),
    idempotencyKey: key,
  };
  setBusy(true, "accepted");
  $("write-state").textContent = "accepted";
  const polling = pollWriteState(payload.storePath);
  const result = await api(path, payload);
  setBusy(false);
  await polling;
  state.lastWrite = { path, body: payload };
  $("write-state").textContent = (result.writeStates || [result.intermediateState || (result.ok ? "durable" : "failed")]).join(" → ");
  if (!result.ok) {
    $("status-line").textContent = `${result.failure?.class || "permanent"}: ${result.failure?.code} — ${result.failure?.message}`;
    return result;
  }
  if (result.experimentId) $("experiment-id").value = result.experimentId;
  await reloadInspector();
  if ($("experiment-id").value) await openExperiment($("experiment-id").value);
  return result;
}

async function switchMode(mode) {
  state.mode = mode;
  if (mode === "sandbox") {
    $("store-path").value = state.defaults.sandboxStorePath;
  } else {
    $("store-path").value = state.defaults.productionStorePath;
    $("experiment-id").value = "";
    state.record = null;
  }
  setBanner();
  await reloadInspector();
}

async function resetDemo() {
  state.mode = "real-read-only";
  state.record = null;
  state.events = [];
  $("store-path").value = state.defaults.productionStorePath;
  $("filter").value = "";
  $("experiment-id").value = "";
  $("history-experiment-id").value = "";
  $("write-state").textContent = "";
  $("sim-result").textContent = "No simulation run yet.";
  $("pack-file-contents").classList.add("hidden");
  $("pack-file-contents").textContent = "";
  $("volume-record").classList.add("hidden");
  $("volume-record").textContent = "";
  $("idempotency-key").value = "";
  setBanner();
  showTab("experiments");
  await reloadInspector();
}

function connectEvents() {
  const source = new EventSource("/api/events/stream");
  source.onmessage = (message) => {
    const event = JSON.parse(message.data);
    state.events.push(event);
    if (event.sequenceNumber != null && !event.gap) {
      state.lastReceivedSequence = Math.max(state.lastReceivedSequence, Number(event.sequenceNumber) || 0);
    }
    renderEvents();
    if (event.experimentId && event.experimentId === $("experiment-id").value) {
      openExperiment(event.experimentId);
    } else {
      reloadInspector({ watch: false });
    }
  };
}

async function boot() {
  state.defaults = await api("/api/defaults");
  $("store-path").value = state.defaults.productionStorePath;
  $("pack-snapshot").value = "";
  $("volume-file").value = "";
  setBanner();
  const buttons = $("sim-buttons");
  for (const [name, label] of SIMULATIONS) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = `SIMULATION: ${label}`;
    button.addEventListener("click", async () => {
      const result = await api("/api/simulate", {
        name,
        storePath: currentStorePath(),
        experimentId: $("experiment-id").value.trim() || undefined,
      });
      $("sim-result").textContent = JSON.stringify(result, null, 2);
      await reloadInspector();
    });
    buttons.appendChild(button);
  }

  $("tab-experiments").addEventListener("click", () => showTab("experiments"));
  $("tab-history").addEventListener("click", () => showTab("history"));
  $("tab-events").addEventListener("click", () => showTab("events"));
  $("tab-diagnostics").addEventListener("click", () => showTab("diagnostics"));
  $("refresh").addEventListener("click", () => reloadInspector());
  $("open-id").addEventListener("click", () => openExperiment($("experiment-id").value.trim()));
  $("filter").addEventListener("input", () => reloadInspector({ watch: false }));
  $("store-path").addEventListener("change", () => {
    setBanner();
    reloadInspector();
  });
  $("mode-real").addEventListener("click", () => switchMode("real-read-only"));
  $("mode-sandbox").addEventListener("click", () => switchMode("sandbox"));
  $("reset").addEventListener("click", () => resetDemo());
  $("reset-sandbox").addEventListener("click", async () => {
    if (!window.confirm("Reset sandbox clears only the marked sandbox store path. Continue?")) return;
    await api("/api/reset-sandbox", { confirm: true });
    if (sandboxMode()) await reloadInspector();
  });
  $("refresh-history").addEventListener("click", async () => {
    const history = await api("/api/history", {
      storePath: currentStorePath(),
      experimentId: $("history-experiment-id").value.trim() || undefined,
    });
    state.history = history.entries || [];
    renderHistory();
  });
  $("refresh-events").addEventListener("click", async () => {
    const events = await api("/api/events");
    state.events = events.events || [];
    state.lastReceivedSequence = events.lastReceivedSequence || 0;
    renderEvents();
  });
  $("reconnect-watch").addEventListener("click", async () => {
    const lastSeen = $("last-seen-sequence").value.trim();
    await reloadInspector({ lastSeenSequenceNumber: lastSeen === "" ? undefined : Number(lastSeen) });
  });
  $("refresh-diagnostics").addEventListener("click", () => {
    state.telemetryCleared = false;
    refreshDiagnostics();
  });
  $("clear-telemetry").addEventListener("click", () => {
    state.telemetryCleared = true;
    $("telemetry-log").innerHTML = "";
  });
  $("save-experiment").addEventListener("click", () =>
    runWrite(
      "/api/save-experiment",
      {
        idea: $("idea").value,
        packSnapshotFolder: $("pack-snapshot").value.trim(),
        notes: $("notes").value,
      },
      "save",
    ),
  );
  $("declare-seeds").addEventListener("click", () =>
    runWrite(
      "/api/declare-seeds",
      { experimentId: $("experiment-id").value.trim(), seedList: $("seed-list").value },
      "declare",
    ),
  );
  $("save-volume").addEventListener("click", () =>
    runWrite(
      "/api/save-volume",
      {
        experimentId: $("experiment-id").value.trim(),
        seed: $("seed").value.trim(),
        volumeFilePath: $("volume-file").value.trim(),
      },
      "volume",
    ),
  );
  $("fail-seed").addEventListener("click", () =>
    runWrite(
      "/api/fail-seed",
      {
        experimentId: $("experiment-id").value.trim(),
        seed: $("seed").value.trim(),
        reason: $("failure-reason").value,
      },
      "fail",
    ),
  );
  $("update-notes").addEventListener("click", () =>
    runWrite(
      "/api/update-notes",
      { experimentId: $("experiment-id").value.trim(), notes: $("notes").value },
      "notes",
    ),
  );
  $("save-pointer").addEventListener("click", () =>
    runWrite(
      "/api/save-pointer",
      {
        experimentId: $("experiment-id").value.trim(),
        seed: $("seed").value.trim() || "42",
        worldPath: $("world-path").value.trim(),
        clientOrServer: $("session-mode").value,
        sessionMode: $("session-mode").value,
        outcome: $("session-outcome").value,
      },
      "pointer",
    ),
  );
  $("retry-same-key").addEventListener("click", async () => {
    if (!state.lastWrite) return;
    $("idempotency-key").value = state.lastWrite.body.idempotencyKey;
    await runWrite(state.lastWrite.path, state.lastWrite.body, "retry", state.lastWrite.body.idempotencyKey);
  });
  $("load-fixture").addEventListener("click", () =>
    runWrite("/api/load-fixture-starter", { mode: "sandbox" }, "fixture"),
  );

  connectEvents();
  await reloadInspector();
}

boot();
