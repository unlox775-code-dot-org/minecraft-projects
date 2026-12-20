const SIMULATIONS = [
  ["missing-pack-folder", "Missing pack folder"],
  ["pack-failed-to-load", "Pack failed to load"],
  ["one-seed-fails", "One seed in a sweep fails"],
  ["generator-crash", "Generator process crash"],
  ["queue-wait-busy", "Queue wait / busy"],
  ["region-too-large", "Region too large"],
  ["event-sequence-gap", "Event-sequence gap"],
  ["cleanup-during-generate", "Background cache cleanup during generate"],
];

const AIR = "minecraft:air";
const state = {
  defaults: null,
  runtime: null,
  events: [],
  lastSequence: 0,
  displayed: null,
  pollTimer: null,
  sweepTimer: null,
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
    packFolder: $("pack-folder").value.trim(),
    seed: $("seed").value.trim(),
    seedList: $("seed-list").value.trim(),
    region: $("region").value.trim(),
    generationDepth: $("generation-depth").value.trim() || "blocks",
  };
}

function regionObject(text) {
  if (!text || text === "default") return state.defaults.region;
  const parts = text.split(/[,\s]+/).filter(Boolean).map(Number);
  if (parts.length === 6) {
    return {
      originX: parts[0],
      originY: parts[1],
      originZ: parts[2],
      sizeX: parts[3],
      sizeY: parts[4],
      sizeZ: parts[5],
    };
  }
  return state.defaults.region;
}

function regionText(region) {
  return `${region.originX},${region.originY},${region.originZ},${region.sizeX},${region.sizeY},${region.sizeZ}`;
}

function isFixturePack(packFolder) {
  return !packFolder || packFolder === state.defaults?.fixturePackFolder;
}

function renderBanner(sandbox = false) {
  const banner = $("banner");
  const packFolder = $("pack-folder").value.trim();
  if (isFixturePack(packFolder)) {
    banner.className = "banner sample";
    banner.textContent = "SAMPLE DATA · FIXTURE";
    $("pack-label").textContent = `FIXTURE ${state.defaults?.fixturePackFolder || ""}`;
  } else {
    banner.className = "banner real";
    banner.textContent = `REAL PACK · ${packFolder}`;
    $("pack-label").textContent = packFolder;
  }
  $("sandbox-banner").classList.toggle("hidden", !sandbox);
  if (sandbox) $("sandbox-banner").textContent = `SANDBOX WRITE · ${$("sandbox-folder").value.trim()}`;
}

function badgeText(runtime) {
  if (!runtime) return "Runtime: checking…";
  if (runtime.status === "ready") return "Runtime: ready";
  if (runtime.status === "missing-jdk") return "Runtime: missing JDK";
  if (runtime.status === "missing-game-files") return "Runtime: missing game files";
  if (runtime.status === "eula-needed") return "Runtime: EULA needed";
  return `Runtime: ${runtime.status}`;
}

function renderRuntime(runtime) {
  state.runtime = runtime;
  const badge = $("runtime-badge");
  badge.textContent = badgeText(runtime);
  badge.className = `badge ${runtime?.status === "ready" ? "ready" : "gap"}`;
  const ready = runtime?.status === "ready";
  $("generate").disabled = !ready;
  $("sweep").disabled = !ready;
  $("runtime-fields").innerHTML = runtime
    ? `
      <dt>Minecraft version</dt><dd>${runtime.minecraftVersion || ""}</dd>
      <dt>Cache path</dt><dd>${runtime.cachePath || ""}</dd>
      <dt>JDK</dt><dd>${runtime.status === "missing-jdk" ? "missing" : `found (${runtime.jdkPath || "java"})`}</dd>
      <dt>Game files</dt><dd>${runtime.status === "missing-game-files" ? "missing" : "present"}</dd>
      <dt>EULA</dt><dd>${runtime.status === "eula-needed" ? "needed" : runtime.status === "ready" ? "accepted" : "not checked yet"}</dd>
      <dt>Last answer</dt><dd>${runtime.status}</dd>
    `
    : "";
  $("eula-instructions").textContent = runtime?.eulaStep || "EULA acceptance is a human step. This demo does not write acceptance.";
  $("runtime-json").textContent = JSON.stringify(runtime, null, 2);
}

function colorFor(blockId) {
  if (!blockId || blockId === AIR) return "#87ceeb";
  let hash = 0;
  for (const char of blockId) hash = (hash * 33 + char.charCodeAt(0)) >>> 0;
  const r = 40 + (hash & 127);
  const g = 40 + ((hash >> 8) & 127);
  const b = 40 + ((hash >> 16) & 127);
  return `rgb(${r},${g},${b})`;
}

function drawMap(canvas, displayed) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!displayed?.grid) {
    $("map-empty")?.classList.remove("hidden");
    return;
  }
  $("map-empty")?.classList.add("hidden");
  const { region, palette, indices } = displayed.grid;
  const cellW = canvas.width / region.sizeX;
  const cellH = canvas.height / region.sizeZ;
  for (let x = 0; x < region.sizeX; x += 1) {
    for (let z = 0; z < region.sizeZ; z += 1) {
      let blockId = AIR;
      for (let y = region.sizeY - 1; y >= 0; y -= 1) {
        const index = (x * region.sizeZ + z) * region.sizeY + y;
        const id = palette[indices[index]];
        if (id && id !== AIR) {
          blockId = id;
          break;
        }
      }
      ctx.fillStyle = colorFor(blockId);
      ctx.fillRect(x * cellW, z * cellH, cellW + 0.5, cellH + 0.5);
    }
  }
}

function summaryHtml(summary, volume) {
  if (!summary) return "No volume yet.";
  const counts = Object.entries(summary.blockCounts || {})
    .map(([id, count]) => `${id}: ${count}`)
    .join("<br>");
  return `
    <p>Seed ${summary.seed}</p>
    <p>Region ${regionText(summary.region)}</p>
    <p>Generation time ${summary.generationTimeMs} ms</p>
    <p>Height range ${summary.minSurfaceHeight} to ${summary.maxSurfaceHeight}</p>
    <p>${counts}</p>
    <p>Pack ${volume?.packFolder || summary.packFolder}</p>
  `;
}

function explanation(summary) {
  const seconds = ((summary.generationTimeMs || 0) / 1000).toFixed(1);
  return `Minecraft placed these blocks for this pack, seed, and region in ${seconds} seconds.`;
}

function renderDisplayed(session) {
  state.displayed = session.displayed;
  if (!session.displayed) {
    $("volume-status").textContent = "Generate to fill this panel.";
    $("volume-panel").className = "empty";
    $("volume-panel").textContent = "No volume yet.";
    $("volume-sentence").textContent = "";
    drawMap($("block-map"), null);
    drawMap($("sweep-map"), null);
    return;
  }
  $("volume-panel").className = "";
  $("volume-panel").innerHTML = summaryHtml(session.displayed.summary, session.displayed.volume);
  $("volume-sentence").textContent = explanation(session.displayed.summary);
  $("sweep-panel").className = "";
  $("sweep-panel").innerHTML = summaryHtml(session.displayed.summary, session.displayed.volume);
  drawMap($("block-map"), session.displayed);
  drawMap($("sweep-map"), session.displayed);
}

function renderEvents(events) {
  state.events = events || [];
  const gap = [...state.events].reverse().find((event) => event.gap);
  for (const id of ["event-gap", "event-gap-sweep"]) {
    const node = $(id);
    if (gap) {
      node.classList.remove("hidden");
      node.textContent = `Missing sequence range ${gap.gap.missing}.`;
    } else {
      node.classList.add("hidden");
    }
  }
  const html = state.events
    .map((event) => {
      const gapText = event.gap ? ` · gap ${event.gap.missing}` : "";
      return `<li>#${event.eventSequenceNumber} ${event.type} · ${event.requestId || ""} · seed ${event.seed || ""} · ${event.status || ""}${gapText}</li>`;
    })
    .join("");
  $("event-feed").innerHTML = html;
  $("event-feed-sweep").innerHTML = html;
}

function renderSweep(rows) {
  const expected = [];
  const bySeq = new Map((rows || []).map((row) => [row.sequenceNumber, row]));
  const max = Math.max(0, ...(rows || []).map((row) => row.sequenceNumber || 0));
  for (let sequenceNumber = 1; sequenceNumber <= max; sequenceNumber += 1) {
    const row = bySeq.get(sequenceNumber);
    if (!row) {
      expected.push(`<li class="gap-row">Sequence ${sequenceNumber} is missing.</li>`);
      continue;
    }
    const failure = row.failure
      ? ` · failed pack ${row.failure.packFolder || row.packFolder} seed ${row.failure.seed || row.seed} region ${JSON.stringify(row.failure.region || row.region)}`
      : "";
    expected.push(
      `<li class="${row.status}" data-request="${row.requestId}" data-status="${row.status}">Seed ${row.seed} · sequence ${row.sequenceNumber} · ${row.status}${failure}</li>`,
    );
  }
  $("sweep-list").innerHTML = expected.join("") || "<li class='empty'>No sweep yet.</li>";
}

function renderRequests(session) {
  const ids = [
    ...(session.generateRequests || []).map((row) => row.requestId),
    ...(session.sweepRows || []).map((row) => row.requestId),
  ];
  $("request-select").innerHTML = ids.map((id) => `<option value="${id}">${id}</option>`).join("");
}

async function refreshSession() {
  const session = await api("/api/session");
  renderRuntime(session.runtime);
  renderDisplayed(session);
  renderEvents(session.events);
  renderSweep(session.sweepRows);
  renderRequests(session);
  if (session.currentRequestId) {
    const current = (session.generateRequests || []).find((row) => row.requestId === session.currentRequestId);
    if (current) $("volume-status").textContent = current.status;
  }
  if (session.lastFailure && session.lastFailure.reason) {
    $("volume-status").textContent = `failed: ${session.lastFailure.reason}`;
  }
  return session;
}

async function loadDefaults() {
  const defaults = await api("/api/defaults");
  state.defaults = defaults;
  $("minecraft-version").value = defaults.minecraftVersion;
  $("cache-path").value = defaults.cachePath;
  $("pack-folder").value = defaults.packFolder;
  $("seed").value = defaults.seed;
  $("seed-list").value = defaults.seedList.join(",");
  $("region").value = regionText(defaults.region);
  $("generation-depth").value = defaults.generationDepth;
  $("load-path").value = defaults.fixtureVolumePath;
  renderRuntime(defaults.runtime);
  renderBanner(false);
}

function showTab(name) {
  for (const tab of ["generate", "sweep", "runtime", "details"]) {
    $(`page-${tab}`).classList.toggle("hidden", tab !== name);
    $(`tab-${tab}`).classList.toggle("active", tab === name);
  }
  if (name === "details") refreshDetails();
}

async function generate() {
  $("volume-status").textContent = "queued";
  const accepted = await api("/api/generate", { ...focus(), region: regionObject(focus().region) });
  if (!accepted.ok) {
    $("volume-status").textContent = accepted.reason || "Generate was blocked.";
    $("volume-panel").innerHTML = `<p class="failure">${accepted.reason || ""}</p>`;
    return;
  }
  $("volume-status").textContent = accepted.status;
  pollRequest(accepted.requestId);
}

async function pollRequest(requestId) {
  clearInterval(state.pollTimer);
  state.pollTimer = setInterval(async () => {
    const polled = await api("/api/poll-request", { requestId });
    const status = polled.request?.status;
    if (status) $("volume-status").textContent = status;
    if (polled.request?.status === "failed") {
      const failure = polled.request.failure || polled.request;
      $("volume-panel").innerHTML = `<p class="failure">Failed pack ${failure.packFolder} seed ${failure.seed} region ${JSON.stringify(failure.region)} · ${failure.class} · ${failure.reason}</p>`;
      $("volume-sentence").textContent = "";
      clearInterval(state.pollTimer);
    }
    if (polled.request?.status === "cancelled") {
      $("volume-status").textContent = "cancelled";
      clearInterval(state.pollTimer);
    }
    await refreshSession();
    if (["finished", "failed", "cancelled"].includes(status)) clearInterval(state.pollTimer);
  }, 250);
}

async function sweep() {
  const accepted = await api("/api/sweep", {
    ...focus(),
    region: regionObject(focus().region),
    seedList: focus().seedList.split(",").map((seed) => seed.trim()).filter(Boolean),
  });
  if (!accepted.ok) {
    $("sweep-list").innerHTML = `<li class="failure">${accepted.reason}</li>`;
    return;
  }
  renderSweep(accepted.seeds.map((row) => ({ ...row, status: "queued" })));
  clearInterval(state.sweepTimer);
  state.sweepTimer = setInterval(async () => {
    const polled = await api("/api/poll-sweep", { sweepId: accepted.sweepId });
    renderSweep(polled.session?.sweepRows || polled.status?.seeds || []);
    await refreshSession();
    if (polled.status?.complete) clearInterval(state.sweepTimer);
  }, 300);
}

async function inspectCell(canvas, event) {
  if (!state.displayed?.grid) return;
  const rect = canvas.getBoundingClientRect();
  const region = state.displayed.grid.region;
  const x = region.originX + Math.floor(((event.clientX - rect.left) / rect.width) * region.sizeX);
  const z = region.originZ + Math.floor(((event.clientY - rect.top) / rect.height) * region.sizeZ);
  const inspected = await api("/api/inspect", { x, z });
  $("hover-readout").textContent = `block ${inspected.block?.blockId || "unknown"} · X ${x} Y ${inspected.y} Z ${z} · surface height ${inspected.height?.height ?? inspected.height?.status}`;
}

async function refreshDetails() {
  const telemetry = await api("/api/telemetry");
  $("telemetry-log").innerHTML = (telemetry.telemetry || [])
    .slice(-80)
    .map((line) => `<li>${line.at} ${line.event} ${line.requestId || ""} ${line.code || ""}</li>`)
    .join("");
  const requestId = $("request-select").value;
  if (requestId) {
    const request = await api(`/api/request?id=${encodeURIComponent(requestId)}`);
    $("details-json").textContent = JSON.stringify({ request, snapshot: telemetry.snapshot }, null, 2);
  } else {
    $("details-json").textContent = JSON.stringify(telemetry.snapshot, null, 2);
  }
}

async function resetDemo() {
  const result = await api("/api/reset", focus());
  await loadDefaults();
  $("sandbox-folder").value = "";
  $("export-volume").disabled = true;
  $("export-png").disabled = true;
  $("sandbox-path").textContent = "Export stays off until a sandbox path is chosen.";
  $("event-feed").innerHTML = "";
  $("sweep-list").innerHTML = "";
  $("volume-status").textContent = "Generate to fill this panel.";
  $("hover-readout").textContent = "Hover a cell to read block id, coordinates, and surface height.";
  renderBanner(false);
  await refreshSession();
  return result;
}

function bind() {
  $("tab-generate").onclick = () => showTab("generate");
  $("tab-sweep").onclick = () => showTab("sweep");
  $("tab-runtime").onclick = () => showTab("runtime");
  $("tab-details").onclick = () => showTab("details");
  $("runtime-badge").onclick = () => showTab("runtime");
  $("generate").onclick = generate;
  $("cancel-generate").onclick = () => api("/api/cancel", {});
  $("sweep").onclick = sweep;
  $("cancel-sweep").onclick = () => api("/api/cancel", {});
  $("reset").onclick = resetDemo;
  $("pack-folder").onchange = () => renderBanner(!$("sandbox-banner").classList.contains("hidden"));
  $("check-runtime").onclick = async () => {
    renderRuntime(await api("/api/check-runtime", focus()));
  };
  $("download-game-files").onclick = async () => {
    renderRuntime(await api("/api/prepare", { ...focus(), downloadMissingGameFiles: true }));
  };
  $("load-volume").onclick = async () => {
    await api("/api/load-volume", { path: $("load-path").value.trim() });
    await refreshSession();
    $("volume-status").textContent = "finished";
  };
  $("choose-sandbox").onclick = async () => {
    const chosen = await api("/api/choose-sandbox", { path: $("sandbox-folder").value.trim() });
    const enabled = Boolean(chosen.sandboxWriteEnabled);
    $("export-volume").disabled = !enabled;
    $("export-png").disabled = !enabled;
    $("sandbox-path").textContent = enabled ? chosen.sandboxFolder : "Export stays off until a sandbox path is chosen.";
    renderBanner(enabled);
  };
  $("export-volume").onclick = async () => {
    const written = await api("/api/export-volume", {});
    $("sandbox-path").textContent = written.volumePath || written.path || written.reason;
    renderBanner(true);
  };
  $("export-png").onclick = async () => {
    const written = await api("/api/export-png", {});
    $("sandbox-path").textContent = written.pngPath || written.path || written.reason;
    renderBanner(true);
  };
  $("block-map").onmousemove = (event) => inspectCell($("block-map"), event);
  $("sweep-map").onmousemove = (event) => inspectCell($("sweep-map"), event);
  $("sweep-list").onclick = async (event) => {
    const row = event.target.closest("li");
    if (!row || row.dataset.status !== "finished") return;
    await api("/api/select-seed", { requestId: row.dataset.request });
    await refreshSession();
  };
  $("request-select").onchange = refreshDetails;
  $("sim-buttons").innerHTML = SIMULATIONS.map(
    ([id, label]) => `<button type="button" data-sim="${id}">SIMULATION: ${label}</button>`,
  ).join("");
  $("sim-buttons").onclick = async (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    $("sim-result").textContent = "SIMULATION running…";
    const result = await api("/api/simulate", { name: button.dataset.sim, ...focus(), region: regionObject(focus().region) });
    $("sim-result").textContent = JSON.stringify(result, null, 2);
    await refreshSession();
  };
}

async function boot() {
  bind();
  await loadDefaults();
  showTab("generate");
  const source = new EventSource("/api/events/stream");
  source.onmessage = async (message) => {
    const event = JSON.parse(message.data);
    state.events.push(event);
    renderEvents(state.events);
    await refreshSession();
  };
  await refreshSession();
}

boot();
