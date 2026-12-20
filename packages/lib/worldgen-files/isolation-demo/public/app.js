const ROLE_SECTION = {
  geometry: "hillsAndValleys",
  hills: "hillsAndValleys",
  surface: "surface",
  features: "features",
  colors: "colors",
  weather: "weather",
  carvers: "carvers",
  spawns: "spawnSettings",
  placement: "placement",
};

const ROLE_SENTENCE = {
  geometry: "This file contributes the 3D block geometry of the hills.",
  hills: "This file shapes the hills and valleys of this place.",
  surface: "This file explains the surface blocks.",
  features: "This file places trees and other features.",
  colors: "This file sets the colors and the biome definition.",
  weather: "This file sets weather for this biome.",
  carvers: "This file carves caves through the land.",
  spawns: "This file sets spawn settings.",
  placement: "This file decides where this biome appears.",
};

const SIMULATIONS = [
  ["missing-vanilla-cache", "Missing vanilla cache"],
  ["missing-pack-folder", "Missing pack folder"],
  ["biome-not-found", "Biome not found"],
  ["empty-idea", "Empty idea"],
  ["write-into-vanilla-cache", "Write into the vanilla cache"],
  ["missing-referenced-feature", "Missing referenced feature"],
  ["write-incomplete", "Write incomplete"],
  ["path-outside-pack", "Path outside the pack"],
  ["version-mismatch", "Version mismatch"],
  ["overlapping-writes", "Overlapping writes"],
  ["read-during-write", "Read during write"],
  ["transient-io-busy", "Transient IO busy"],
  ["event-sequence-gap", "Event-sequence gap"],
  ["sandbox-cleanup-during-write", "Sandbox cleanup during a write"],
];

const state = {
  defaults: null,
  biomes: [],
  card: null,
  packResult: null,
  lastResult: null,
  lastFailure: null,
  sampleMode: false,
  writeMode: "sandbox",
  events: [],
  lastSequence: 0,
  pausedEvents: false,
  pendingWrites: 0,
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
    packFolder: $("pack-folder").value.trim(),
    biomeName: $("biome-name").value.trim(),
    writeDestination: $("write-destination").value.trim(),
    biomeIdea: $("biome-idea").value,
    baseBiome: $("base-biome").value.trim(),
    namespace: $("namespace").value.trim() || "workshop",
  };
}

function bannerMode() {
  if (state.sampleMode) return { text: "SAMPLE", cls: "sample", word: "SAMPLE" };
  const current = focus();
  const sandbox = state.defaults?.sandboxFolder;
  const cache = state.defaults?.vanillaCache;
  if (state.packResult && current.writeDestination === sandbox) {
    return { text: "SANDBOX WRITE", cls: "sandbox", word: "SANDBOX" };
  }
  if (state.packResult && current.writeDestination && current.writeDestination !== sandbox) {
    return { text: "REAL WRITE", cls: "write", word: "REAL" };
  }
  if (current.packFolder && current.packFolder !== cache && current.packFolder === sandbox) {
    return { text: "SANDBOX WRITE", cls: "sandbox", word: "SANDBOX" };
  }
  return { text: "REAL READ-ONLY", cls: "real", word: "REAL" };
}

function renderBanner() {
  const mode = bannerMode();
  $("banner").className = `banner ${mode.cls}`;
  $("banner").textContent = mode.text;
  $("list-mode-word").textContent = mode.word === "SANDBOX" ? "SANDBOX" : mode.word;
  $("card-mode-word").textContent = state.sampleMode ? "SAMPLE" : "REAL";
  $("pack-mode-word").textContent = focus().writeDestination === state.defaults?.sandboxFolder ? "SANDBOX" : "REAL";
}

function setStatus(text) {
  $("status-line").textContent = `${focus().minecraftVersion} · ${focus().packFolder} · ${focus().biomeName || "no biome chosen"}`;
  $("human-status").textContent = text || "";
}

function showFailure(result) {
  if (!result?.failure) return "";
  const fail = result.failure;
  const bits = [
    `${fail.kind} ${fail.code}`,
    fail.message,
    fail.packFolder ? `folder ${fail.packFolder}` : "",
    fail.biomeName ? `biome ${fail.biomeName}` : "",
    fail.path ? `path ${fail.path}` : "",
    (fail.missingReferences || result.missingReferences || []).length
      ? `missing ${(fail.missingReferences || result.missingReferences).join(", ")}`
      : "",
  ].filter(Boolean);
  return `<p class="failure">${bits.join(" · ")}</p>`;
}

function renderList() {
  const query = $("search").value.trim().toLowerCase();
  const rows = state.biomes.filter((biome) => {
    if (!query) return true;
    return biome.name.toLowerCase().includes(query) || biome.label.toLowerCase().includes(query);
  });
  $("biome-list").innerHTML = rows
    .map(
      (biome) =>
        `<li data-biome="${biome.name}" class="${biome.name === focus().biomeName ? "active" : ""}"><strong>${biome.label}</strong><br>${biome.name} · ${biome.source}</li>`,
    )
    .join("");
}

function renderCard() {
  if (!state.card || state.card.failure) {
    $("biome-card").className = "empty";
    $("biome-card").innerHTML = state.card?.failure
      ? `${showFailure(state.card)}<p>The last successful card stays until Clear or Reset.</p>`
      : "Pick a biome or type an idea. Windswept hills is a suggested first pick.";
    $("files-strip").innerHTML = "";
    return;
  }
  const place = state.card.wholePlace || {};
  const sections = [
    ["hillsAndValleys", "Hills and valleys"],
    ["colors", "Colors"],
    ["weather", "Weather"],
    ["surface", "Surface"],
    ["vegetation", "Vegetation"],
    ["features", "Features"],
    ["carvers", "Carvers"],
    ["spawnSettings", "Spawn settings"],
    ["geometry", "3D geometry"],
    ["placement", "Placement"],
    ["generation", "Generation"],
  ];
  $("biome-card").className = "";
  $("biome-card").innerHTML =
    `<p><strong>${state.card.label}</strong> · ${state.card.name}</p>` +
    sections
      .map(([key, label]) => `<div class="card-section" data-section="${key}"><strong>${label}.</strong> ${place[key] || ""}</div>`)
      .join("") +
    ((state.card.unknowns || []).length ? `<p>Unknowns: ${state.card.unknowns.join(", ")}</p>` : "");
  const rank = { biome: 0, noise_settings: 1, density_function: 2, noise: 3, material_rule: 4 };
  const files = [...(state.card.files || [])].sort((a, b) => (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9) || a.path.localeCompare(b.path));
  $("files-strip").innerHTML = files
    .map((file) => `<button class="chip" data-path="${file.path}" data-role="${file.role}">${file.kind}: ${file.path}</button>`)
    .join("");
}

function renderPack() {
  if (!state.packResult) {
    $("pack-result").className = "empty";
    $("pack-result").textContent = "Empty until a write, explain, or inspect.";
    return;
  }
  const result = state.packResult;
  const files = result.files || [];
  $("pack-result").className = result.ok === false || result.failure ? "failure" : "";
  $("pack-result").innerHTML = `
    ${showFailure(result)}
    <p>${result.biomeName || ""} ${result.namespace ? `· ${result.namespace}` : ""} ${
      focus().writeDestination === state.defaults?.sandboxFolder ? "· SANDBOX" : ""
    }</p>
    <p>loadable: ${String(result.loadable ?? "")} · completeForGenerator: ${String(result.completeForGenerator ?? "")} · hash: ${
      result.packContentHash || ""
    } · waitedForWrite: ${String(result.waitedForWrite ?? "")}</p>
    <p>missingReferences: ${(result.missingReferences || []).join(", ") || "none"}</p>
    <ul>${files
      .map((file) => `<li><button class="chip" data-path="${file.path}" data-role="${file.role || ""}">${file.path}${
        file.role ? ` · ${file.role}` : ""
      }${file.explanation ? ` — ${file.explanation}` : ""}</button></li>`)
      .join("")}</ul>
    <p>${(result.guessNotes || []).join(" ")}</p>
    <p>${(result.uninterpretedPhrases || []).length ? `Uninterpreted: ${result.uninterpretedPhrases.join("; ")}` : ""}</p>
    <p>${(result.filesLanded || []).length ? `Landed: ${result.filesLanded.join(", ")}` : ""}</p>
    <p>${(result.filesMissing || []).length ? `Did not land: ${result.filesMissing.join(", ")}` : ""}</p>
  `;
}

function renderEvents() {
  const html = state.events
    .map((event) => `<li>#${event.sequence} ${event.at} ${event.type} ${JSON.stringify(event)}</li>`)
    .join("");
  $("event-feed").innerHTML = html;
  $("diag-events").innerHTML = html;
}

function noteEvent(event) {
  if (state.pausedEvents) return;
  if (state.lastSequence && event.sequence > state.lastSequence + 1) {
    $("event-gap").classList.remove("hidden");
    $("event-gap").textContent = `Missing sequence range ${state.lastSequence + 1}-${event.sequence - 1}. The Workbench result object stays complete.`;
  }
  state.lastSequence = event.sequence;
  state.events.push(event);
  renderEvents();
}

async function refreshDiagnostics() {
  const telemetry = await api("/api/telemetry");
  const filter = $("op-filter").value.trim();
  const rows = (telemetry.telemetry || []).filter((row) => !filter || row.operation === filter);
  $("telemetry-log").innerHTML = rows
    .map(
      (row) =>
        `<li>${row.operation} ${row.durationMs ?? ""}ms · ${row.packFolder || ""} · retries ${row.retryAttempts || 0} · files ${(row.filesRead || row.filesWritten || []).length}</li>`,
    )
    .join("");
  $("diag-version").textContent = focus().minecraftVersion;
  $("diag-pack").textContent = focus().packFolder;
  $("diag-write").textContent = focus().writeDestination;
  $("last-failure").textContent = state.lastFailure ? JSON.stringify(state.lastFailure, null, 2) : "None";
  $("last-json").textContent = state.lastResult ? JSON.stringify(state.lastResult, null, 2) : "None";
  const extra = state.lastResult || {};
  $("diag-extra").textContent = JSON.stringify(
    {
      packContentHash: extra.packContentHash || null,
      guessNoteCount: (extra.guessNotes || []).length,
      uninterpretedPhrases: extra.uninterpretedPhrases || [],
      retryAttempts: extra.retryAttempts || null,
      packFormat: extra.packFormat || null,
    },
    null,
    2,
  );
}

function remember(result) {
  state.lastResult = result;
  state.lastFailure = result?.failure || null;
  refreshDiagnostics();
}

async function loadDefaults() {
  state.defaults = await api("/api/defaults");
  $("minecraft-version").value = state.defaults.minecraftVersion;
  $("pack-folder").value = state.defaults.packFolder;
  $("write-destination").value = state.defaults.writeDestination;
  $("biome-name").value = "";
  $("biome-idea").value = "";
  $("base-biome").value = "";
  $("namespace").value = "workshop";
  $("diag-cache").textContent = state.defaults.cache?.present
    ? `found at ${state.defaults.cache.cachePath}`
    : `missing, expected ${state.defaults.cache?.cachePath}`;
  if (!state.defaults.cache?.present) {
    $("setup-gap").classList.remove("hidden");
    $("setup-gap").textContent = `vanilla-cache-missing for ${state.defaults.minecraftVersion}. Expected folder: ${state.defaults.cache.cachePath}. SAMPLE stays opt-in.`;
    $("opt-in-sample").classList.remove("hidden");
  } else {
    $("setup-gap").classList.add("hidden");
    $("opt-in-sample").classList.add("hidden");
  }
}

async function listBiomes() {
  setStatus("listing");
  const result = await api("/api/list", {
    minecraftVersion: focus().minecraftVersion,
    packFolder: focus().packFolder,
  });
  remember(result);
  if (result.ok) {
    state.biomes = result.biomes || [];
    $("list-sentence").textContent = "These biome names came from this pack folder for this Minecraft version.";
  } else {
    $("list-sentence").innerHTML = showFailure(result);
  }
  renderList();
  renderBanner();
  setStatus("");
}

async function readBiome(name) {
  if (name) $("biome-name").value = name;
  if (!focus().biomeName) return;
  setStatus("reading");
  const result = await api("/api/read", {
    minecraftVersion: focus().minecraftVersion,
    packFolder: focus().packFolder,
    biomeName: focus().biomeName,
  });
  remember(result);
  if (result.ok) {
    state.card = result;
    $("card-sentence").textContent = "This card is the whole place those files describe for this biome.";
    if (!$("base-biome").value) $("base-biome").value = result.name;
  } else if (state.card?.ok) {
    $("card-sentence").innerHTML = showFailure(result);
  } else {
    state.card = result;
    $("card-sentence").innerHTML = showFailure(result);
  }
  renderList();
  renderCard();
  setStatus("");
}

async function writePack() {
  setStatus(state.pendingWrites ? "writing · another write is queued" : "writing");
  state.pendingWrites += 1;
  renderBanner();
  const result = await api("/api/write", {
    minecraftVersion: focus().minecraftVersion,
    writeDestination: focus().writeDestination,
    biomeIdea: focus().biomeIdea,
    biomeName: undefined,
    baseBiome: focus().baseBiome || focus().biomeName || undefined,
    namespace: focus().namespace,
  });
  state.pendingWrites -= 1;
  remember(result);
  state.packResult = result;
  if (result.ok) {
    $("pack-sentence").textContent =
      "These files are the pack this idea wrote, and the guess notes say how the idea was turned into them.";
  } else {
    $("pack-sentence").innerHTML = showFailure(result);
  }
  renderPack();
  renderBanner();
  setStatus(state.pendingWrites ? "writing" : "");
}

async function explainPack() {
  setStatus("explaining");
  const folder = state.packResult?.packFolder || focus().packFolder;
  const result = await api("/api/explain", {
    minecraftVersion: focus().minecraftVersion,
    packFolder: folder,
    biomeName: state.packResult?.biomeName || focus().biomeName || null,
  });
  remember(result);
  state.packResult = { ...state.packResult, ...result };
  $("pack-sentence").textContent =
    "These files contribute those parts of the biome, and loadable is true only when the referenced ids are present.";
  renderPack();
  setStatus("");
}

async function inspectPack() {
  setStatus("inspecting");
  const folder = state.packResult?.packFolder || focus().packFolder;
  const result = await api("/api/inspect", {
    minecraftVersion: focus().minecraftVersion,
    packFolder: folder,
    biomeName: state.packResult?.biomeName || focus().biomeName || null,
  });
  remember(result);
  state.packResult = { ...state.packResult, ...result };
  renderPack();
  setStatus("");
}

async function openFile(relativePath, role) {
  const folder = state.packResult?.packFolder && relativePath.startsWith("data/") && state.packResult.files
    ? state.packResult.packFolder
    : focus().packFolder;
  const packFolder = (state.packResult?.files || []).some((file) => file.path === relativePath)
    ? state.packResult.packFolder || focus().writeDestination
    : focus().packFolder;
  const result = await api("/api/read-file", {
    minecraftVersion: focus().minecraftVersion,
    packFolder,
    relativePath,
  });
  remember(result);
  $("file-role").classList.remove("hidden");
  $("file-role-body").innerHTML = result.ok
    ? `<p>${result.path}</p><p>kind ${result.kind} · role ${result.role}</p><p>${
        ROLE_SENTENCE[result.role] || ROLE_SENTENCE[role] || ""
      }</p><pre>${result.contents}</pre>`
    : showFailure(result);
  document.querySelectorAll(".card-section").forEach((node) => node.classList.remove("highlight"));
  const section = ROLE_SECTION[result.role] || ROLE_SECTION[role];
  if (section) document.querySelector(`[data-section="${section}"]`)?.classList.add("highlight");
}

function clearIdea() {
  $("biome-idea").value = "";
  state.packResult = null;
  $("pack-sentence").textContent = "";
  renderPack();
  renderBanner();
}

async function resetDemo() {
  setStatus("reset waiting for any queued write");
  await api("/api/reset-wait", { writeDestination: focus().writeDestination });
  state.sampleMode = false;
  state.card = null;
  state.packResult = null;
  state.biomes = [];
  state.events = [];
  state.lastSequence = 0;
  $("event-gap").classList.add("hidden");
  $("file-role").classList.add("hidden");
  $("search").value = "";
  await loadDefaults();
  $("card-sentence").textContent = "";
  $("pack-sentence").textContent = "";
  $("list-sentence").textContent = "";
  renderCard();
  renderPack();
  renderEvents();
  renderBanner();
  await listBiomes();
}

function bind() {
  $("tab-workbench").onclick = () => {
    $("workbench").classList.remove("hidden");
    $("diagnostics").classList.add("hidden");
    $("tab-workbench").classList.add("active");
    $("tab-diagnostics").classList.remove("active");
  };
  $("tab-diagnostics").onclick = () => {
    $("diagnostics").classList.remove("hidden");
    $("workbench").classList.add("hidden");
    $("tab-diagnostics").classList.add("active");
    $("tab-workbench").classList.remove("active");
    refreshDiagnostics();
  };
  $("search").oninput = renderList;
  $("biome-list").onclick = (event) => {
    const row = event.target.closest("li");
    if (row) readBiome(row.dataset.biome);
  };
  $("files-strip").onclick = (event) => {
    const chip = event.target.closest(".chip");
    if (chip) openFile(chip.dataset.path, chip.dataset.role);
  };
  $("pack-result").onclick = (event) => {
    const chip = event.target.closest(".chip");
    if (chip) openFile(chip.dataset.path, chip.dataset.role);
  };
  $("reload-subject").onclick = async () => {
    await listBiomes();
    if (focus().biomeName) await readBiome();
  };
  $("minecraft-version").onchange = $("reload-subject").onclick;
  $("pack-folder").onchange = $("reload-subject").onclick;
  $("biome-name").onchange = () => readBiome();
  $("write-pack").onclick = writePack;
  $("explain-pack").onclick = explainPack;
  $("inspect-pack").onclick = inspectPack;
  $("clear").onclick = clearIdea;
  $("reset").onclick = resetDemo;
  $("clear-sandbox").onclick = async () => {
    await api("/api/clear-sandbox", {});
    setStatus("Sandbox files cleared. Reset did not do this.");
  };
  $("use-as-pack").onclick = async () => {
    $("pack-folder").value = focus().writeDestination;
    await listBiomes();
  };
  $("opt-in-sample").onclick = async () => {
    state.sampleMode = true;
    $("pack-folder").value = state.defaults.samplePack;
    renderBanner();
    await listBiomes();
  };
  $("close-file-role").onclick = () => $("file-role").classList.add("hidden");
  $("copy-json").onclick = async () => {
    await navigator.clipboard.writeText(JSON.stringify(state.lastResult || {}, null, 2));
  };
  $("clear-log").onclick = () => {
    $("telemetry-log").innerHTML = "";
  };
  $("op-filter").oninput = refreshDiagnostics;
  $("write-destination").onchange = renderBanner;

  $("sim-buttons").innerHTML = SIMULATIONS.map(
    ([id, label]) => `<button type="button" data-sim="${id}">SIMULATION: ${label}</button>`,
  ).join("");
  $("sim-buttons").onclick = async (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.sim === "event-sequence-gap") state.pausedEvents = true;
    const result = await api("/api/simulate", {
      name: button.dataset.sim,
      minecraftVersion: focus().minecraftVersion,
    });
    $("sim-result").textContent = JSON.stringify(result, null, 2);
    remember(result.result?.listed || result.result?.writeResult || result.result);
    if (button.dataset.sim === "event-sequence-gap") {
      state.pausedEvents = false;
      $("event-gap").classList.remove("hidden");
      $("event-gap").textContent = `Missing sequence range ${result.result?.gap?.missing || "unknown"}. The Workbench result object stays complete.`;
    }
    if (button.dataset.sim === "transient-io-busy") {
      $("human-status").textContent = "retrying";
    }
  };
}

async function boot() {
  bind();
  await loadDefaults();
  renderBanner();
  setStatus("");
  const source = new EventSource("/api/events/stream");
  source.onmessage = (message) => noteEvent(JSON.parse(message.data));
  await listBiomes();
}

boot();
