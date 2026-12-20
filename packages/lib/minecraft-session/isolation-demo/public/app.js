const state = {
  defaults: null,
  events: [],
  lastSequence: 0,
  poll: null,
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

function focus() {
  return {
    minecraftVersion: $("minecraft-version").value.trim(),
    cachePath: $("cache-path").value.trim(),
    packFolder: $("pack-folder").value.trim() || state.defaults.fixturePackFolder,
    seed: $("seed").value.trim() || "42",
    mode: $("mode").value,
    worldSavePath: $("world-save").value.trim(),
    sessionId: $("session-id").value.trim(),
  };
}

function setTab(name) {
  for (const tab of ["status", "runtime", "logs", "events"]) {
    $(`tab-${tab}`).classList.toggle("active", tab === name);
    $(`page-${tab}`).classList.toggle("hidden", tab !== name);
  }
}

function renderBanners(banners = []) {
  const pack = banners.includes("REAL PACK") ? "REAL PACK" : "SAMPLE DATA";
  $("banner").textContent = pack;
  $("banner").className = `banner ${pack === "REAL PACK" ? "real" : "sample"}`;
  $("banner-world").classList.toggle("hidden", !banners.includes("GENERATED WORLD"));
  $("banner-save").classList.toggle("hidden", !banners.includes("REAL WORLD SAVE"));
}

function renderRuntime(runtime) {
  if (!runtime) return;
  const badge = $("runtime-badge");
  badge.textContent = `Runtime: ${runtime.status || "unknown"}`;
  badge.className = `badge ${runtime.status === "ready" ? "ready" : "gap"}`;
  $("runtime-details").textContent = JSON.stringify(runtime, null, 2);
}

function renderSession(session) {
  if (!session || session.state === "none" || !session.sessionId) {
    $("session-empty").classList.remove("hidden");
    $("session-card").classList.add("hidden");
    $("session-empty").textContent = "No session.";
    $("spectator").disabled = true;
    $("spectator-help").textContent = "Spectator stays disabled until a client world is ready.";
    return;
  }
  $("session-empty").classList.add("hidden");
  $("session-card").classList.remove("hidden");
  $("session-id").value = session.sessionId;
  const rows = [
    ["session id", session.sessionId],
    ["state", session.state],
    ["pack folder", session.packFolder],
    ["seed", session.seed],
    ["mode", session.mode],
    ["ports", JSON.stringify(session.ports || {})],
    ["world path", session.worldPath],
    ["log path", session.logPath],
    ["last event", session.lastEvent],
    ["last sequence number", session.lastSequenceNumber],
    ["last error", session.lastError ? `${session.lastError.class} ${session.lastError.code}: ${session.lastError.message}` : ""],
    ["pack content hash", session.packContentHash],
    ["viewpoint", session.viewpoint ? JSON.stringify(session.viewpoint) : ""],
  ];
  $("session-card").innerHTML = rows.map(([key, value]) => `<dt>${key}</dt><dd>${value ?? ""}</dd>`).join("");
  const clientReady = session.mode === "client" && (session.state === "world-ready" || session.state === "spectator-ready");
  $("spectator").disabled = !clientReady;
  if (session.mode === "server") $("spectator-help").textContent = "Spectator stays disabled for a server session because there is no client window.";
  else if (!clientReady) $("spectator-help").textContent = `Spectator stays disabled while the session is ${session.state}.`;
  else $("spectator-help").textContent = "Spectator is available. The player can fly after spectator-ready.";
  const error = session.lastError;
  $("session-explain").textContent = error
    ? `${error.class} ${error.code}: ${error.message}`
    : `Session is ${session.state}.`;
}

function renderEvents() {
  const filter = $("event-filter").value.trim();
  const feed = $("event-feed");
  feed.innerHTML = "";
  let previous = 0;
  let gap = null;
  for (const event of state.events) {
    if (filter && event.sessionId !== filter) continue;
    if (previous && event.sequenceNumber > previous + 1) gap = { from: previous, to: event.sequenceNumber };
    previous = event.sequenceNumber || previous;
    const item = document.createElement("li");
    item.textContent = `#${event.sequenceNumber} ${event.event} ${event.sessionId} ${event.time} ${JSON.stringify(event.payload || {})}`;
    feed.appendChild(item);
  }
  $("event-gap").classList.toggle("hidden", !gap);
  $("event-gap").textContent = gap ? `Sequence gap: last seen ${gap.from}, next ${gap.to}. Use Inspect to recover.` : "";
}

function applyState(payload) {
  if (payload.runtime) renderRuntime(payload.runtime);
  if (payload.session) renderSession(payload.session);
  if (payload.banners) renderBanners(payload.banners);
  if (payload.diagnostics) $("telemetry").textContent = JSON.stringify(payload.diagnostics, null, 2);
  if (payload.logs) {
    $("log-path").textContent = payload.logs.logPath || "";
    $("log-lines").textContent = (payload.logs.lines || []).join("\n") || (payload.logs.logFileMissing ? "Log file missing." : "");
    $("latest-logs").textContent = (payload.logs.lines || []).slice(-12).join("\n");
  }
  if (payload.start && payload.start.ok === false) {
    $("session-explain").textContent = `${payload.start.error.class} ${payload.start.error.code}: ${payload.start.error.message}`;
  }
  if (payload.explanation) $("session-explain").textContent = payload.explanation;
}

async function refresh() {
  const payload = await api(`/api/state?${new URLSearchParams(focus())}`);
  applyState(payload);
}

async function act(path, extra = {}) {
  const payload = await api(path, { ...focus(), ...extra });
  applyState(payload);
  return payload;
}

function fillDefaults(defaults) {
  state.defaults = defaults;
  $("minecraft-version").value = defaults.minecraftVersion;
  $("cache-path").value = defaults.cachePath;
  $("pack-folder").value = defaults.packFolder;
  $("seed").value = defaults.seed;
  $("mode").value = defaults.mode;
  $("world-save").value = defaults.worldSavePath || "";
  $("session-id").value = "";
}

async function boot() {
  const payload = await api("/api/defaults");
  fillDefaults(payload.defaults);
  $("tab-status").onclick = () => setTab("status");
  $("tab-runtime").onclick = () => setTab("runtime");
  $("tab-logs").onclick = () => setTab("logs");
  $("tab-events").onclick = () => setTab("events");
  $("runtime-badge").onclick = () => setTab("runtime");
  $("recheck").onclick = $("recheck-runtime").onclick = () => act("/api/recheck");
  $("download").onclick = $("download-runtime").onclick = async () => {
    if (!confirm("Download missing Minecraft game files into the real cache?")) return;
    await act("/api/download");
  };
  $("accept-eula").onclick = $("accept-eula-runtime").onclick = async () => {
    if (!confirm("Accept the Minecraft EULA (https://aka.ms/MinecraftEULA)?")) return;
    await act("/api/eula", { confirmed: true });
  };
  $("start").onclick = () => act("/api/start", { requestId: `demo-${Date.now()}` });
  $("spectator").onclick = () => act("/api/spectator");
  $("stop").onclick = () => act("/api/stop");
  $("inspect").onclick = () => act("/api/inspect");
  $("open-logs").onclick = async () => {
    await act("/api/logs");
    setTab("logs");
  };
  $("capture").onclick = () => act("/api/capture");
  $("cancel-queued").onclick = () => act("/api/cancel");
  $("reset").onclick = async () => {
    const payload = await act("/api/reset");
    fillDefaults(payload.defaults || state.defaults);
    state.events = [];
    renderEvents();
    renderSession({ state: "none" });
    $("latest-logs").textContent = "No session log yet.";
    $("telemetry").textContent = "Inspect to load getSessionDiagnostics.";
    await act("/api/recheck");
  };
  $("pack-folder").addEventListener("change", () => {
    const pack = $("pack-folder").value.trim();
    const sample = !pack || pack === state.defaults.fixturePackFolder;
    renderBanners(sample ? ["SAMPLE DATA"] : ["REAL PACK"]);
  });
  for (const button of document.querySelectorAll("[data-sim]")) {
    button.onclick = async () => {
      $("banner-sim").classList.remove("hidden");
      const payload = await act("/api/simulate", {
        simulation: button.dataset.sim,
        worldSavePath: $("world-save").value.trim(),
      });
      applyState(payload);
    };
  }
  const source = new EventSource("/api/events");
  source.onmessage = (message) => {
    const record = JSON.parse(message.data);
    if (record.type === "hello") return;
    state.events.push(record);
    renderEvents();
    refresh().catch(() => {});
  };
  await act("/api/recheck");
  state.poll = setInterval(() => refresh().catch(() => {}), 750);
}

boot().catch((error) => {
  $("session-explain").textContent = error.message;
});
