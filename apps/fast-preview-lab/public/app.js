import { filterBiomes } from "/search.js";
import { bootPreview } from "/preview-ui.js";
import { bootSweep } from "/sweep-ui.js";
import { bootExperiments } from "/experiments-ui.js";

const ROLE_TO_SECTION = {
  hills: "hillsAndValleys",
  colors: "colors",
  placement: "placement",
  surface: "surface",
  features: "features",
  geometry: "geometry",
  weather: "weather",
  carvers: "carvers",
  spawns: "spawnSettings",
  other: null,
};

const SECTION_LABELS = {
  hillsAndValleys: "Hills and valleys",
  colors: "Colors",
  weather: "Weather",
  surface: "Surface",
  vegetation: "Vegetation",
  features: "Features",
  carvers: "Carvers",
  spawnSettings: "Spawn settings",
  geometry: "3D geometry",
  placement: "Placement",
  generation: "Generation",
};

const state = {
  defaults: null,
  biomes: [],
  selectedBiome: null,
  card: null,
  listRequest: 0,
  cardRequest: 0,
  fileRequest: 0,
  screen: "vanilla-biomes",
  ideaUnsaved: true,
  savedExperimentId: null,
  lastPackFolder: null,
  lastBiomeName: null,
  lastPackComplete: false,
  ideaFileRequest: 0,
  saveKey: null,
  saveFingerprint: null,
  benchPoll: 0,
};

const els = {
  version: document.getElementById("minecraft-version"),
  packFolder: document.getElementById("pack-folder"),
  biomeName: document.getElementById("biome-name"),
  search: document.getElementById("biome-search"),
  biomeList: document.getElementById("biome-list"),
  listStatus: document.getElementById("list-status"),
  cacheBanner: document.getElementById("cache-banner"),
  suggestion: document.getElementById("suggestion"),
  cardTitle: document.getElementById("card-title"),
  cardStatus: document.getElementById("card-status"),
  biomeCard: document.getElementById("biome-card"),
  filesStrip: document.getElementById("files-strip"),
  fileChips: document.getElementById("file-chips"),
  fileStatus: document.getElementById("file-status"),
  filePanel: document.getElementById("file-panel"),
  filePath: document.getElementById("file-path"),
  fileRole: document.getElementById("file-role"),
  fileKind: document.getElementById("file-kind"),
  fileExcerpt: document.getElementById("file-excerpt"),
  setupVersion: document.getElementById("setup-version"),
  setupCachePath: document.getElementById("setup-cache-path"),
  setupStorePath: document.getElementById("setup-store-path"),
  readinessBadge: document.getElementById("readiness-badge"),
  setupFailure: document.getElementById("setup-failure"),
  idea: document.getElementById("biome-idea"),
  ideaBaseBiome: document.getElementById("idea-base-biome"),
  ideaBiomeName: document.getElementById("idea-biome-name"),
  ideaNamespace: document.getElementById("idea-namespace"),
  ideaVersion: document.getElementById("idea-version"),
  ideaPackFolder: document.getElementById("idea-pack-folder"),
  ideaStorePath: document.getElementById("idea-store-path"),
  ideaNotes: document.getElementById("idea-notes"),
  ideaSaveLabel: document.getElementById("idea-save-label"),
  ideaWorkStatus: document.getElementById("idea-work-status"),
  ideaFailure: document.getElementById("idea-failure"),
  ideaStop: document.getElementById("idea-stop"),
  packResultStatus: document.getElementById("pack-result-status"),
  returnedBiomeId: document.getElementById("returned-biome-id"),
  packHashNote: document.getElementById("pack-hash-note"),
  guessNotes: document.getElementById("guess-notes"),
  uninterpreted: document.getElementById("uninterpreted-phrases"),
  missingReferences: document.getElementById("missing-references"),
  ideaFilesStrip: document.getElementById("idea-files-strip"),
  ideaFileChips: document.getElementById("idea-file-chips"),
  explainRoles: document.getElementById("explain-roles"),
  explainRoleList: document.getElementById("explain-role-list"),
  ideaFileStatus: document.getElementById("idea-file-status"),
  ideaFilePanel: document.getElementById("idea-file-panel"),
  ideaFilePath: document.getElementById("idea-file-path"),
  ideaFileRole: document.getElementById("idea-file-role"),
  ideaFileKind: document.getElementById("idea-file-kind"),
  ideaFileExcerpt: document.getElementById("idea-file-excerpt"),
  saveExperimentButton: document.getElementById("save-experiment"),
};

const previewUi = bootPreview({
  getSavedExperimentId: () => state.savedExperimentId,
});
const sweepUi = bootSweep({
  getSavedExperimentId: () => state.savedExperimentId,
  getPreviewSeed: () => document.getElementById("preview-seed")?.value || state.defaults?.previewSeed || "42",
});
const experimentsUi = bootExperiments({
  getDefaults: () => state.defaults,
  onReopened: (result) => applyReopenedExperiment(result),
});

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "content-type": "application/json" },
    ...options,
  });
  return response.json();
}

function showScreen(name) {
  state.screen = name;
  for (const button of document.querySelectorAll(".nav-item")) {
    button.classList.toggle("is-active", button.dataset.screen === name);
  }
  for (const panel of document.querySelectorAll("[data-screen-panel]")) {
    panel.hidden = panel.dataset.screenPanel !== name;
  }
  if (name === "setup") refreshSetup();
  if (name === "new-idea") refreshIdeaBench();
  if (name === "preview") previewUi.onShow();
  if (name === "seed-sweep") sweepUi.onShow();
  else sweepUi.onHide();
  if (name === "experiments") experimentsUi.onShow();
  else experimentsUi.onHide();
}

function applyReopenedExperiment(result) {
  if (!result || result.ok === false) return;
  state.savedExperimentId = result.experimentId;
  state.ideaUnsaved = false;
  if (els.idea) els.idea.value = result.idea || "";
  if (els.ideaNotes) els.ideaNotes.value = result.notes || "";
  if (els.ideaPackFolder && result.packSnapshotPath) els.ideaPackFolder.value = result.packSnapshotPath;
  if (result.biomeName && els.ideaBiomeName) els.ideaBiomeName.value = result.biomeName;
  const previewPack = document.getElementById("preview-pack-folder");
  const previewStore = document.getElementById("preview-store-path");
  const previewExperiment = document.getElementById("preview-experiment-id");
  const previewSeed = document.getElementById("preview-seed");
  if (previewPack && result.packSnapshotPath) previewPack.value = result.packSnapshotPath;
  if (previewStore && result.storePath) previewStore.value = result.storePath;
  if (previewExperiment) previewExperiment.value = result.experimentId;
  if (previewSeed && result.preview?.seed) previewSeed.value = result.preview.seed;
  const sweepPack = document.getElementById("sweep-pack-folder");
  const sweepStore = document.getElementById("sweep-store-path");
  const sweepExperiment = document.getElementById("sweep-experiment-id");
  const sweepSeeds = document.getElementById("sweep-seed-list");
  if (sweepPack && result.packSnapshotPath) sweepPack.value = result.packSnapshotPath;
  if (sweepStore && result.storePath) sweepStore.value = result.storePath;
  if (sweepExperiment) sweepExperiment.value = result.experimentId;
  if (sweepSeeds && Array.isArray(result.seedTable) && result.seedTable.length) {
    sweepSeeds.value = result.seedTable.map((row) => row.seed).join(", ");
    sweepSeeds.dataset.edited = "1";
  }
  if (result.preview?.ok) previewUi.applyPayload(result.preview);
  setSaveLabel({ savedId: result.experimentId });
}

function currentInputs() {
  return {
    minecraftVersion: els.version.value.trim(),
    packFolder: els.packFolder.value.trim(),
    biomeName: els.biomeName.value.trim(),
  };
}

function namedFailure(result) {
  const failure = result?.failure || result;
  const kind = failure?.kind || failure?.class || "";
  const code = failure?.code || result?.status || "unknown";
  const message = failure?.message || failure?.reason || result?.reason || "The request failed.";
  const path = failure?.path || result?.cachePath || result?.packFolder || "";
  return `${kind ? `${kind} · ` : ""}${code}: ${message}${path ? ` Path: ${path}` : ""}`;
}

function renderBiomeList() {
  const visible = filterBiomes(state.biomes, els.search.value);
  els.biomeList.replaceChildren();
  for (const biome of visible) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "biome-row";
    button.dataset.biome = biome.name;
    if (state.selectedBiome === biome.name) button.classList.add("is-selected");
    button.textContent = `${biome.label} · ${biome.name}`;
    button.addEventListener("click", () => openBiome(biome.name));
    item.append(button);
    els.biomeList.append(item);
  }
  els.listStatus.textContent = `${visible.length} of ${state.biomes.length} biomes shown.`;
}

function showCacheMissing(result, cacheStatus) {
  const path =
    result?.failure?.path ||
    cacheStatus?.cachePath ||
    cacheStatus?.failure?.path ||
    els.packFolder.value;
  const version = result?.minecraftVersion || cacheStatus?.minecraftVersion || els.version.value;
  els.cacheBanner.hidden = false;
  els.cacheBanner.replaceChildren();
  const text = document.createElement("span");
  text.textContent = `Vanilla cache for ${version} is missing. Expected folder: ${path}. Open Setup to inspect this machine.`;
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Open Setup";
  button.addEventListener("click", () => showScreen("setup"));
  els.cacheBanner.append(text, button);
  els.biomeList.replaceChildren();
  state.biomes = [];
  els.listStatus.textContent = "No biome list is shown while the vanilla cache is missing.";
}

async function loadBiomeList() {
  const requestId = ++state.listRequest;
  const inputs = currentInputs();
  els.cacheBanner.hidden = true;
  els.listStatus.textContent = "Listing biomes…";
  const cacheStatus = await api(`/api/cache-status?minecraftVersion=${encodeURIComponent(inputs.minecraftVersion)}`);
  const result = await api("/api/list-vanilla-biomes", {
    method: "POST",
    body: JSON.stringify(inputs),
  });
  if (requestId !== state.listRequest) return;
  if (result.minecraftVersion && result.minecraftVersion !== inputs.minecraftVersion) return;
  if (result.packFolder && result.packFolder !== inputs.packFolder) return;

  const missingCache =
    result?.failure?.code === "vanilla-cache-missing" ||
    (cacheStatus?.present === false && inputs.packFolder === cacheStatus.cachePath);
  if (missingCache) {
    showCacheMissing(result, cacheStatus);
    return;
  }
  if (result.ok === false) {
    els.cacheBanner.hidden = false;
    els.cacheBanner.textContent = namedFailure(result);
    els.listStatus.textContent = "The biome list could not be read.";
    return;
  }
  state.biomes = result.biomes || [];
  renderBiomeList();
}

function renderCard(card) {
  els.biomeCard.hidden = false;
  els.biomeCard.replaceChildren();
  const wholePlace = card.wholePlace || {};
  for (const [key, label] of Object.entries(SECTION_LABELS)) {
    const section = document.createElement("section");
    section.dataset.section = key;
    const heading = document.createElement("h3");
    heading.textContent = label;
    const body = document.createElement("p");
    body.textContent = wholePlace[key] || "This section is unknown.";
    section.append(heading, body);
    els.biomeCard.append(section);
  }
  if ((card.unknowns || []).length) {
    const unknowns = document.createElement("p");
    unknowns.textContent = `Unknowns: ${card.unknowns.join(", ")}`;
    els.biomeCard.append(unknowns);
  }
  els.filesStrip.hidden = false;
  els.fileChips.replaceChildren();
  for (const file of card.files || []) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "file-chip";
    chip.dataset.path = file.path;
    chip.dataset.role = file.role;
    chip.textContent = `${file.role}: ${file.path.split("/").slice(-1)[0]}`;
    chip.addEventListener("click", () => openFile(file.path, file.role));
    els.fileChips.append(chip);
  }
}

function highlightRole(role) {
  const sectionKey = ROLE_TO_SECTION[role] || null;
  for (const section of els.biomeCard.querySelectorAll("section")) {
    section.classList.toggle("is-highlight", Boolean(sectionKey) && section.dataset.section === sectionKey);
  }
}

async function openBiome(biomeName) {
  const requestId = ++state.cardRequest;
  const inputs = currentInputs();
  const name = biomeName || inputs.biomeName;
  if (!name) {
    els.cardStatus.textContent = "Name a biome to open it.";
    return;
  }
  state.selectedBiome = name;
  els.biomeName.value = name;
  renderBiomeList();
  els.cardStatus.textContent = `Reading ${name}…`;
  const result = await api("/api/read-vanilla-biome", {
    method: "POST",
    body: JSON.stringify({ ...inputs, biomeName: name }),
  });
  if (requestId !== state.cardRequest) return;
  if (result.biomeName && result.biomeName !== name) return;
  if (result.minecraftVersion && result.minecraftVersion !== inputs.minecraftVersion) return;
  if (result.packFolder && result.packFolder !== inputs.packFolder) return;
  if (result.ok === false) {
    els.cardStatus.textContent = namedFailure(result);
    return;
  }
  state.card = result;
  els.cardTitle.textContent = `${result.label || result.name} · ${result.name}`;
  els.cardStatus.textContent = `Whole place from ${result.packFolder}`;
  renderCard(result);
}

async function openFile(relativePath, role) {
  const requestId = ++state.fileRequest;
  const inputs = currentInputs();
  els.fileStatus.textContent = `Reading ${relativePath}…`;
  for (const chip of els.fileChips.querySelectorAll(".file-chip")) {
    chip.classList.toggle("is-selected", chip.dataset.path === relativePath);
  }
  highlightRole(role);
  const result = await api("/api/read-pack-file", {
    method: "POST",
    body: JSON.stringify({ ...inputs, relativePath }),
  });
  if (requestId !== state.fileRequest) return;
  if (result.ok === false) {
    els.fileStatus.textContent = namedFailure(result);
    els.filePanel.hidden = true;
    return;
  }
  highlightRole(result.role || role);
  els.filePanel.hidden = false;
  els.fileStatus.textContent = "File role and excerpt";
  els.filePath.textContent = result.path;
  els.fileRole.textContent = result.role;
  els.fileKind.textContent = result.kind;
  els.fileExcerpt.textContent = result.excerpt || result.contents || "";
}

function renderWriteHistory(history) {
  const body = document.getElementById("write-history-body");
  const status = document.getElementById("write-history-status");
  body.replaceChildren();
  if (history?.ok === false) {
    status.textContent = namedFailure(history);
    return;
  }
  const entries = history?.entries || [];
  if (!entries.length) {
    status.textContent = "No write-log rows yet.";
    return;
  }
  status.textContent = `${entries.length} write-history rows, including any sequence gaps.`;
  for (const entry of entries) {
    const row = document.createElement("tr");
    if (entry.gap) {
      row.className = "is-gap";
      row.innerHTML = `<td>${entry.fromSequenceNumber}–${entry.toSequenceNumber}</td><td></td><td>gap</td><td></td><td>gap</td>`;
    } else {
      row.innerHTML = `<td>${entry.sequenceNumber}</td><td>${entry.time || ""}</td><td>${entry.operation || ""}</td><td>${entry.experimentId || ""}</td><td>${entry.outcome || ""}</td>`;
    }
    body.append(row);
  }
}

function renderRuntime(runtime) {
  const status = runtime?.status || "unknown";
  els.readinessBadge.textContent = `Readiness: ${status}`;
  els.readinessBadge.classList.toggle("is-problem", status !== "ready");
  document.getElementById("setup-jdk").textContent = runtime?.jdkPath
    ? `${runtime.jdkPath} (needs JDK ${runtime.requiredJdk || "?"})`
    : runtime?.reason || "JDK not found";
  document.getElementById("setup-jars").textContent = (runtime?.missingPaths || []).length
    ? `Missing: ${runtime.missingPaths.join(", ")}`
    : runtime?.status === "missing-jdk"
      ? "Not checked until a matching JDK is present"
      : "Present";
  document.getElementById("setup-eula").textContent =
    runtime?.status === "eula-needed"
      ? runtime.eulaStep || runtime.reason
      : runtime?.status === "ready"
        ? "Accepted"
        : "Not accepted yet";
  if (runtime?.status && runtime.status !== "ready") {
    els.setupFailure.hidden = false;
    els.setupFailure.textContent = `${runtime.code || runtime.status}: ${runtime.reason || "Setup is incomplete."}`;
  } else if (runtime?.ok === false) {
    els.setupFailure.hidden = false;
    els.setupFailure.textContent = namedFailure(runtime);
  } else {
    els.setupFailure.hidden = true;
  }
}

async function refreshSetup() {
  const snapshot = await api(
    `/api/setup?minecraftVersion=${encodeURIComponent(els.setupVersion.value)}&cachePath=${encodeURIComponent(els.setupCachePath.value)}&storePath=${encodeURIComponent(els.setupStorePath.value)}`,
  );
  document.getElementById("setup-cache-shown").textContent = snapshot.cachePath || els.setupCachePath.value;
  document.getElementById("setup-store-shown").textContent = snapshot.storePath || els.setupStorePath.value;
  const vanilla = snapshot.vanillaCache || {};
  document.getElementById("setup-vanilla-cache").textContent = vanilla.present
    ? `Present at ${vanilla.cachePath}`
    : `Missing. Expected folder: ${vanilla.cachePath || vanilla.failure?.path || "unknown"}`;
  renderRuntime(snapshot.runtime);
  renderWriteHistory(snapshot.writeHistory);
  document.getElementById("telemetry-panel").textContent = JSON.stringify(
    {
      vanillaCachePresent: vanilla.present,
      writeHistory: snapshot.writeHistory?.entries || [],
      lastSequenceNumber: snapshot.writeHistory?.lastSequenceNumber ?? null,
      telemetry: snapshot.telemetry,
    },
    null,
    2,
  );
}

async function prepareRuntime() {
  els.readinessBadge.textContent = "Preparing runtime…";
  const result = await api("/api/prepare-runtime", {
    method: "POST",
    body: JSON.stringify({
      minecraftVersion: els.setupVersion.value,
      cachePath: els.setupCachePath.value,
      downloadMissingGameFiles: document.getElementById("download-missing").checked,
    }),
  });
  renderRuntime(result);
  await refreshSetup();
}

async function openLogs() {
  const panel = document.getElementById("logs-panel");
  panel.hidden = false;
  const result = await api("/api/logs");
  document.getElementById("logs-text").textContent = JSON.stringify(result.logs || [], null, 2);
}

function ideaInputs() {
  return {
    minecraftVersion: els.ideaVersion.value.trim(),
    packFolder: els.ideaPackFolder.value.trim(),
    biomeIdea: els.idea.value,
    biomeName: els.ideaBiomeName.value.trim() || undefined,
    namespace: els.ideaNamespace.value.trim() || undefined,
    baseBiome: els.ideaBaseBiome.value.trim() || undefined,
    storePath: els.ideaStorePath.value.trim(),
    notes: els.ideaNotes.value,
  };
}

function setSaveLabel({ saving = false, savedId = null } = {}) {
  els.ideaSaveLabel.classList.remove("is-saving", "is-saved", "is-problem");
  if (saving) {
    els.ideaSaveLabel.textContent = "saving";
    els.ideaSaveLabel.classList.add("is-saving");
    return;
  }
  if (savedId) {
    els.ideaSaveLabel.textContent = `saved · ${savedId}`;
    els.ideaSaveLabel.classList.add("is-saved");
    return;
  }
  els.ideaSaveLabel.textContent = "not yet saved";
}

function showIdeaFailure(result) {
  els.ideaFailure.hidden = false;
  const missing = result?.missingReferences || result?.failure?.missingReferences || result?.stopReason?.missingReferences || [];
  const extra = missing.length ? ` Missing ids: ${missing.join(", ")}.` : "";
  els.ideaFailure.textContent = `${namedFailure(result)}${extra}`;
}

function renderGuessNotes(notes) {
  els.guessNotes.hidden = !(notes || []).length;
  els.guessNotes.replaceChildren();
  for (const note of notes || []) {
    const line = document.createElement("p");
    line.textContent = note;
    els.guessNotes.append(line);
  }
}

function renderUninterpreted(phrases) {
  els.uninterpreted.hidden = !(phrases || []).length;
  els.uninterpreted.replaceChildren();
  if (!(phrases || []).length) return;
  const heading = document.createElement("p");
  heading.textContent = "Uninterpreted phrases:";
  els.uninterpreted.append(heading);
  for (const phrase of phrases) {
    const line = document.createElement("p");
    line.textContent = phrase;
    els.uninterpreted.append(line);
  }
}

function renderMissing(ids) {
  els.missingReferences.hidden = !(ids || []).length;
  els.missingReferences.textContent = (ids || []).length
    ? `Missing referenced ids: ${ids.join(", ")}.`
    : "";
}

function renderIdeaFiles(files) {
  els.ideaFilesStrip.hidden = !(files || []).length;
  els.ideaFileChips.replaceChildren();
  for (const file of files || []) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "file-chip";
    chip.dataset.path = file.path;
    chip.dataset.role = file.role || "";
    chip.textContent = `${file.role || "file"}: ${String(file.path || "").split("/").slice(-1)[0]}`;
    chip.addEventListener("click", () => openIdeaFile(file.path, file.role));
    els.ideaFileChips.append(chip);
  }
}

function renderExplainRoles(files) {
  els.explainRoles.hidden = !(files || []).length;
  els.explainRoleList.replaceChildren();
  for (const file of files || []) {
    const item = document.createElement("li");
    item.textContent = `${file.role || "other"} · ${file.path}${file.explanation ? ` — ${file.explanation}` : ""}`;
    els.explainRoleList.append(item);
  }
}

function applyPackResult(result, explain = null) {
  const files = result.files || explain?.files || [];
  const notes = result.guessNotes || [];
  const phrases = result.uninterpretedPhrases || [];
  const missing = [
    ...new Set([
      ...(result.missingReferences || []),
      ...(explain?.missingReferences || []),
      ...(result.failure?.missingReferences || []),
    ]),
  ];
  state.lastPackFolder = result.packFolder || els.ideaPackFolder.value;
  state.lastBiomeName = result.biomeName || explain?.biomeName || null;
  state.lastPackComplete = result.ok !== false && result.failure?.code !== "write-incomplete";
  if (result.biomeName) els.ideaBiomeName.value = result.biomeName;
  els.returnedBiomeId.textContent = result.biomeName ? `Returned biome id: ${result.biomeName}` : "";
  els.packHashNote.textContent = result.hashNote || (result.packContentHash ? `Pack hash: ${result.packContentHash}` : "");
  renderGuessNotes(notes);
  renderUninterpreted(phrases);
  renderMissing(missing);
  renderIdeaFiles(files);
  if (explain) renderExplainRoles(explain.files || []);
  if (state.ideaUnsaved) setSaveLabel();
  els.saveExperimentButton.disabled = result.failure?.code === "write-incomplete" || !files.length;
}

async function refreshIdeaBench() {
  const status = await api("/api/idea-bench");
  if (status.writeState === "queued" || status.writeState === "writing") {
    els.ideaWorkStatus.textContent = status.writeState === "queued" ? "Write pack queued." : "Writing pack…";
  } else if (status.saveState === "queued" || status.saveState === "saving") {
    els.ideaWorkStatus.textContent = status.saveState === "queued" ? "Save queued." : "Saving…";
    setSaveLabel({ saving: true });
  }
}

function startBenchPoll() {
  stopBenchPoll();
  state.benchPoll = window.setInterval(() => {
    refreshIdeaBench();
  }, 200);
}

function stopBenchPoll() {
  if (state.benchPoll) {
    window.clearInterval(state.benchPoll);
    state.benchPoll = 0;
  }
}

async function writePack() {
  const inputs = ideaInputs();
  els.ideaFailure.hidden = true;
  els.ideaStop.hidden = true;
  els.ideaWorkStatus.textContent = "Writing pack…";
  startBenchPoll();
  try {
    const result = await api("/api/write-biome-pack", {
      method: "POST",
      body: JSON.stringify(inputs),
    });
    applyPackResult(result);
    if (result.queued || result.waitedBecause) {
      els.ideaWorkStatus.textContent = result.waitedBecause || "Write pack was queued, then finished.";
    } else {
      els.ideaWorkStatus.textContent = result.ok === false ? "Write pack failed." : "Pack written. Guess is not yet saved.";
    }
    if (result.ok === false) showIdeaFailure(result);
    else els.packResultStatus.textContent = `Working pack folder: ${result.packFolder}`;
    state.ideaUnsaved = true;
    setSaveLabel();
  } finally {
    stopBenchPoll();
  }
}

async function explainPack() {
  const inputs = ideaInputs();
  els.ideaFailure.hidden = true;
  els.ideaWorkStatus.textContent = "Explaining pack…";
  const result = await api("/api/explain-biome-pack", {
    method: "POST",
    body: JSON.stringify({
      minecraftVersion: inputs.minecraftVersion,
      packFolder: inputs.packFolder,
      biomeName: inputs.biomeName || state.lastBiomeName,
    }),
  });
  renderExplainRoles(result.files || []);
  renderIdeaFiles(result.files || []);
  renderMissing(result.missingReferences || result.failure?.missingReferences || []);
  if (result.loadable !== true || result.ok === false) {
    showIdeaFailure(result);
    els.packResultStatus.textContent = "Explain found a pack that is not loadable.";
  } else {
    els.packResultStatus.textContent = `Explain labeled ${(result.files || []).length} files. Loadable: yes.`;
    els.ideaWorkStatus.textContent = "Explain pack finished.";
  }
}

async function proposePack() {
  const inputs = ideaInputs();
  els.ideaFailure.hidden = true;
  els.ideaStop.hidden = true;
  els.ideaWorkStatus.textContent = "Proposing pack…";
  startBenchPoll();
  try {
    const result = await api("/api/propose-biome-pack", {
      method: "POST",
      body: JSON.stringify({
        ...inputs,
        cachePath: state.defaults?.cachePath,
        seed: state.defaults?.previewSeed || "42",
        region: state.defaults?.previewRegion,
        generationDepth: state.defaults?.previewGenerationDepth || "blocks",
      }),
    });
    applyPackResult(
      {
        ...result,
        files: result.files,
        guessNotes: result.guessNotes,
        uninterpretedPhrases: result.uninterpretedPhrases,
        missingReferences: result.missingReferences,
        biomeName: result.biomeName,
        packFolder: result.packFolder,
        packContentHash: result.packContentHash,
        ok: result.write?.ok,
        failure: result.failure,
      },
      result.explain,
    );
    if (result.stopReason) {
      els.ideaStop.hidden = false;
      els.ideaStop.textContent = `Stopped for edit or retry: ${result.stopReason.code}. ${result.stopReason.message}`;
      showIdeaFailure(result);
      els.packResultStatus.textContent = "The guess stayed on New Idea. The helper did not replace a saved pack.";
    } else if (result.ok === false) {
      showIdeaFailure(result);
    } else {
      els.packResultStatus.textContent = result.preview?.ok
        ? `Propose pack wrote, explained, and generated seed ${result.preview.seed}. Guess is not yet saved.`
        : "Propose pack wrote and explained the working folder. Guess is not yet saved.";
    }
    state.ideaUnsaved = true;
    setSaveLabel();
    els.ideaWorkStatus.textContent = result.stopReason
      ? "Propose pack stopped on New Idea."
      : "Propose pack finished.";
  } finally {
    stopBenchPoll();
  }
}

function currentSaveFingerprint(inputs) {
  return JSON.stringify({
    idea: inputs.biomeIdea,
    packFolder: inputs.packFolder,
    biomeName: inputs.biomeName || state.lastBiomeName || "",
  });
}

async function saveIdea() {
  const inputs = ideaInputs();
  const fingerprint = currentSaveFingerprint(inputs);
  if (!state.saveKey || state.saveFingerprint !== fingerprint) {
    state.saveKey = crypto.randomUUID();
    state.saveFingerprint = fingerprint;
  }
  els.ideaFailure.hidden = true;
  setSaveLabel({ saving: true });
  els.ideaWorkStatus.textContent = "Saving…";
  startBenchPoll();
  try {
    const result = await api("/api/save-experiment", {
      method: "POST",
      body: JSON.stringify({
        ...inputs,
        idea: inputs.biomeIdea,
        packSnapshotFolder: inputs.packFolder,
        idempotencyKey: state.saveKey,
        biomeName: inputs.biomeName || state.lastBiomeName,
      }),
    });
    if (result.ok === true && result.saved === true && result.experimentId) {
      state.savedExperimentId = result.experimentId;
      state.ideaUnsaved = false;
      setSaveLabel({ savedId: result.experimentId });
      els.ideaWorkStatus.textContent = `Saved Experiment ${result.experimentId}.`;
      els.packResultStatus.textContent = `Store kept the snapshot at ${result.packSnapshotPath}.`;
    } else {
      setSaveLabel(state.savedExperimentId ? { savedId: state.savedExperimentId } : {});
      showIdeaFailure(result);
      els.ideaWorkStatus.textContent = "Save did not finish as kept.";
    }
  } finally {
    stopBenchPoll();
  }
}

async function clearIdea() {
  await api("/api/clear-idea-bench", { method: "POST", body: "{}" });
  els.idea.value = "";
  els.ideaBaseBiome.value = "";
  els.ideaBiomeName.value = "";
  els.ideaNotes.value = "";
  els.guessNotes.hidden = true;
  els.guessNotes.replaceChildren();
  els.uninterpreted.hidden = true;
  els.uninterpreted.replaceChildren();
  els.missingReferences.hidden = true;
  els.ideaFilesStrip.hidden = true;
  els.ideaFileChips.replaceChildren();
  els.explainRoles.hidden = true;
  els.explainRoleList.replaceChildren();
  els.ideaFilePanel.hidden = true;
  els.returnedBiomeId.textContent = "";
  els.packHashNote.textContent = "";
  els.packResultStatus.textContent = "Idea Bench and Pack Result were cleared. The working folder and any saved Experiment stay in place.";
  els.ideaFailure.hidden = true;
  els.ideaStop.hidden = true;
  els.ideaWorkStatus.textContent = "";
  state.lastPackComplete = false;
  els.saveExperimentButton.disabled = true;
  setSaveLabel();
}

async function openIdeaFile(relativePath, role) {
  const requestId = ++state.ideaFileRequest;
  const inputs = ideaInputs();
  els.ideaFileStatus.textContent = `Reading ${relativePath}…`;
  for (const chip of els.ideaFileChips.querySelectorAll(".file-chip")) {
    chip.classList.toggle("is-selected", chip.dataset.path === relativePath);
  }
  const result = await api("/api/read-pack-file", {
    method: "POST",
    body: JSON.stringify({
      minecraftVersion: inputs.minecraftVersion,
      packFolder: inputs.packFolder,
      relativePath,
    }),
  });
  if (requestId !== state.ideaFileRequest) return;
  if (result.ok === false) {
    els.ideaFileStatus.textContent = namedFailure(result);
    els.ideaFilePanel.hidden = true;
    return;
  }
  els.ideaFilePanel.hidden = false;
  els.ideaFileStatus.textContent = "File role and excerpt";
  els.ideaFilePath.textContent = result.path;
  els.ideaFileRole.textContent = result.role || role || "";
  els.ideaFileKind.textContent = result.kind || "";
  els.ideaFileExcerpt.textContent = result.excerpt || result.contents || "";
}

async function boot() {
  const defaults = await api("/api/defaults");
  state.defaults = defaults;
  els.version.value = defaults.minecraftVersion;
  els.packFolder.value = defaults.packFolder;
  els.setupVersion.value = defaults.minecraftVersion;
  els.setupCachePath.value = defaults.cachePath;
  els.setupStorePath.value = defaults.storePath;
  els.ideaVersion.value = defaults.minecraftVersion;
  els.ideaPackFolder.value = defaults.workingPackFolder;
  els.ideaStorePath.value = defaults.storePath;
  els.ideaNamespace.placeholder = "workshop";
  await previewUi.fillDefaults(defaults);
  previewUi.bind();
  await sweepUi.fillDefaults(defaults);
  sweepUi.bind();
  await experimentsUi.fillDefaults(defaults);
  experimentsUi.bind();
  document.getElementById("sweep-seed-list")?.addEventListener("input", (event) => {
    event.currentTarget.dataset.edited = "1";
  });
  setSaveLabel();
  els.suggestion.hidden = false;
  els.suggestion.textContent = `Suggested first biome: windswept hills (${defaults.suggestedFirstBiome}). This is a suggestion, not a silent default.`;
  const suggest = document.createElement("button");
  suggest.type = "button";
  suggest.textContent = "Open windswept hills";
  suggest.addEventListener("click", () => openBiome(defaults.suggestedFirstBiome));
  els.suggestion.append(" ", suggest);

  for (const button of document.querySelectorAll(".nav-item")) {
    button.addEventListener("click", () => showScreen(button.dataset.screen));
  }
  document.getElementById("vanilla-controls").addEventListener("submit", (event) => {
    event.preventDefault();
    openBiome(els.biomeName.value.trim());
  });
  document.getElementById("reload-list").addEventListener("click", () => loadBiomeList());
  els.search.addEventListener("input", () => renderBiomeList());
  els.version.addEventListener("change", () => loadBiomeList());
  els.packFolder.addEventListener("change", () => loadBiomeList());
  document.getElementById("prepare-runtime").addEventListener("click", () => prepareRuntime());
  document.getElementById("refresh-setup").addEventListener("click", () => refreshSetup());
  document.getElementById("open-logs").addEventListener("click", () => openLogs());
  document.getElementById("setup-store-path").addEventListener("change", () => refreshSetup());
  document.getElementById("setup-cache-path").addEventListener("change", () => refreshSetup());
  document.getElementById("write-pack").addEventListener("click", () => writePack());
  document.getElementById("explain-pack").addEventListener("click", () => explainPack());
  document.getElementById("propose-pack").addEventListener("click", () => proposePack());
  document.getElementById("save-experiment").addEventListener("click", () => saveIdea());
  document.getElementById("clear-idea").addEventListener("click", () => clearIdea());
  els.idea.addEventListener("input", () => {
    state.ideaUnsaved = true;
    setSaveLabel();
  });

  showScreen("vanilla-biomes");
  await loadBiomeList();
}

boot();
