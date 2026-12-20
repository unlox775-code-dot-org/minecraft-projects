import { createPreviewView } from "/preview-view.js";

function namedFailure(result) {
  const failure = result?.failure || result;
  const kind = failure?.kind || failure?.class || "";
  const code = failure?.code || result?.status || "unknown";
  const message = failure?.message || failure?.reason || result?.reason || "The request failed.";
  const missing = result?.missingReferences || failure?.missingReferences || [];
  const extra = missing.length ? ` Missing ids: ${missing.join(", ")}.` : "";
  const pack = failure?.packFolder || result?.packFolder || "";
  const seed = failure?.seed || result?.seed || "";
  const sweepId = failure?.sweepId || result?.sweepId || "";
  return `${kind ? `${kind} · ` : ""}${code}: ${message}${extra}${pack ? ` Pack: ${pack}.` : ""}${seed ? ` Seed: ${seed}.` : ""}${sweepId ? ` Sweep: ${sweepId}.` : ""}`;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "content-type": "application/json" },
    ...options,
  });
  return response.json();
}

function regionFromForm(els) {
  return {
    originX: Number(els.originX.value),
    originY: Number(els.originY.value),
    originZ: Number(els.originZ.value),
    sizeX: Number(els.sizeX.value),
    sizeY: Number(els.sizeY.value),
    sizeZ: Number(els.sizeZ.value),
  };
}

function defaultSeedList(startSeed) {
  const seeds = [];
  let current = BigInt(String(startSeed || "42"));
  for (let i = 0; i < 8; i += 1) {
    seeds.push(current.toString());
    current += 1n;
  }
  return seeds;
}

export function bootSweep({ getSavedExperimentId, getPreviewSeed } = {}) {
  const els = {
    version: document.getElementById("sweep-version"),
    packFolder: document.getElementById("sweep-pack-folder"),
    seedList: document.getElementById("sweep-seed-list"),
    depth: document.getElementById("sweep-depth"),
    originX: document.getElementById("sweep-origin-x"),
    originY: document.getElementById("sweep-origin-y"),
    originZ: document.getElementById("sweep-origin-z"),
    sizeX: document.getElementById("sweep-size-x"),
    sizeY: document.getElementById("sweep-size-y"),
    sizeZ: document.getElementById("sweep-size-z"),
    cachePath: document.getElementById("sweep-cache-path"),
    storePath: document.getElementById("sweep-store-path"),
    experimentId: document.getElementById("sweep-experiment-id"),
    header: document.getElementById("sweep-header"),
    sampleBanner: document.getElementById("sweep-sample-banner"),
    workStatus: document.getElementById("sweep-work-status"),
    failure: document.getElementById("sweep-failure"),
    gap: document.getElementById("sweep-gap"),
    filmstrip: document.getElementById("sweep-filmstrip"),
    canvas: document.getElementById("sweep-canvas"),
    tableBody: document.getElementById("sweep-table-body"),
    pngPath: document.getElementById("sweep-png-path"),
    saveLabel: document.getElementById("sweep-save-label"),
    handoffStatus: document.getElementById("sweep-handoff-status"),
  };
  const view = createPreviewView(els.canvas);
  let poll = 0;
  let selectedSeed = null;

  function showFailure(result) {
    els.failure.hidden = false;
    els.failure.textContent = namedFailure(result);
  }

  function renderStatus(status) {
    if (!status) return;
    els.header.textContent = status.header || "generated from pack …";
    els.sampleBanner.hidden = status.sampleBanner !== "SAMPLE";
    const missing = status.missingSequenceNumbers || [];
    if (missing.length) {
      els.gap.hidden = false;
      els.gap.textContent = `Missing seed sequence ${missing.join(", ")}. The gap stays visible.`;
    } else {
      els.gap.hidden = true;
    }
    if (status.generateState === "queued" || status.generateState === "running") {
      els.workStatus.textContent =
        status.generateState === "queued" ? "Sweep queued." : "Sweeping seeds… every seed stays on the list.";
    } else if (status.saveState === "queued" || status.saveState === "saving") {
      els.workStatus.textContent = status.saveState === "queued" ? "Save queued." : "Saving sweep records…";
    } else if (status.complete) {
      els.workStatus.textContent = "Sweep finished. Every seed row stayed visible.";
    } else if (status.status === "cancelled") {
      els.workStatus.textContent = "Cancel stopped remaining queued seeds. Finished seeds stay on the list.";
    }

    els.filmstrip.replaceChildren();
    els.tableBody.replaceChildren();
    for (const row of status.seeds || []) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "sweep-thumb";
      if (status.selectedSeed === row.seed) button.classList.add("is-selected");
      if (row.status === "missing" || row.missing) button.classList.add("is-gap");
      if (row.thumbnailReady) {
        const img = document.createElement("img");
        img.alt = `Seed ${row.seed}`;
        img.src = `/api/sweep-thumb?seed=${encodeURIComponent(row.seed)}&t=${Date.now()}`;
        button.append(img);
      } else {
        const gap = document.createElement("div");
        gap.className = "sweep-gap-box";
        gap.textContent = row.status === "missing" || row.missing ? "gap" : row.status;
        button.append(gap);
      }
      const caption = document.createElement("div");
      caption.textContent = `#${row.sequenceNumber} · ${row.seed} · ${row.status}`;
      button.append(caption);
      button.addEventListener("click", () => selectSeed(row.seed));
      els.filmstrip.append(button);

      const tableRow = document.createElement("tr");
      if (row.status === "missing" || row.missing) tableRow.className = "is-gap";
      tableRow.innerHTML = `<td>${row.sequenceNumber}</td><td>${row.seed}</td><td>${row.status}</td>`;
      tableRow.addEventListener("click", () => selectSeed(row.seed));
      els.tableBody.append(tableRow);
    }

    if (status.selectedVolume?.grid) {
      view.setGrid(status.selectedVolume.grid);
    }
    const savedId = getSavedExperimentId?.();
    if (savedId && !els.experimentId.value) els.experimentId.value = savedId;
    if (status.selectedSeed) selectedSeed = status.selectedSeed;
  }

  async function refreshStatus() {
    const status = await api("/api/sweep-status");
    renderStatus(status);
    return status;
  }

  function startPoll() {
    stopPoll();
    poll = window.setInterval(() => {
      refreshStatus();
    }, 300);
  }

  function stopPoll() {
    if (poll) {
      window.clearInterval(poll);
      poll = 0;
    }
  }

  async function startSweep() {
    els.failure.hidden = true;
    els.workStatus.textContent = "Sweep accepted…";
    startPoll();
    const seedList = els.seedList.value
      .split(/[,\s]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    const result = await api("/api/sweep-seeds", {
      method: "POST",
      body: JSON.stringify({
        minecraftVersion: els.version.value.trim(),
        cachePath: els.cachePath.value.trim(),
        packFolder: els.packFolder.value.trim(),
        seedList,
        generationDepth: els.depth.value.trim() || "blocks",
        region: regionFromForm(els),
        experimentId: els.experimentId.value.trim() || undefined,
        storePath: els.storePath.value.trim(),
      }),
    });
    if (result.ok === false) {
      showFailure(result);
      els.workStatus.textContent = "Sweep did not start. Seeds were not generated against an unknown pack.";
      stopPoll();
      return;
    }
    els.workStatus.textContent = result.queued ? "Sweep was queued." : "Sweep accepted.";
    await refreshStatus();
  }

  async function cancelSweep() {
    els.failure.hidden = true;
    const status = await api("/api/sweep-status");
    const result = await api("/api/cancel-sweep", {
      method: "POST",
      body: JSON.stringify({ sweepId: status.sweepId }),
    });
    if (result.ok === false) {
      showFailure(result);
      return;
    }
    await refreshStatus();
  }

  async function selectSeed(seed) {
    const result = await api("/api/select-sweep-seed", {
      method: "POST",
      body: JSON.stringify({ seed: String(seed) }),
    });
    if (result.ok === false) {
      if (result.failure?.code !== "seed-not-finished") showFailure(result);
      await refreshStatus();
      return;
    }
    if (result.grid) view.setGrid(result.grid);
    await refreshStatus();
  }

  async function step(direction) {
    const result = await api("/api/step-sweep-seed", {
      method: "POST",
      body: JSON.stringify({ direction }),
    });
    if (result.ok === false) {
      showFailure(result);
      return;
    }
    if (result.grid) view.setGrid(result.grid);
    await refreshStatus();
  }

  async function saveFinished() {
    els.failure.hidden = true;
    els.saveLabel.textContent = "saving";
    startPoll();
    try {
      const result = await api("/api/save-finished-sweep-volumes", {
        method: "POST",
        body: JSON.stringify({
          storePath: els.storePath.value.trim(),
          experimentId: els.experimentId.value.trim(),
        }),
      });
      if (result.ok === false) {
        els.saveLabel.textContent = "volumes not saved";
        showFailure(result);
        return;
      }
      els.saveLabel.textContent = "finished volumes saved after the store kept each record";
    } finally {
      await refreshStatus();
    }
  }

  async function openMinecraftLab() {
    els.failure.hidden = true;
    const experimentId = els.experimentId.value.trim() || getSavedExperimentId?.() || "";
    const seed = String(selectedSeed || getPreviewSeed?.() || "").trim();
    const packFolder = els.packFolder.value.trim();
    els.handoffStatus.textContent = "Handoff accepted…";
    const result = await api("/api/hand-off-to-minecraft-lab", {
      method: "POST",
      body: JSON.stringify({
        storePath: els.storePath.value.trim(),
        experimentId,
        seed,
        packFolder,
      }),
    });
    if (result.ok === false) {
      showFailure(result);
      els.handoffStatus.textContent = `${namedFailure(result)} Pack and seed stay on this screen.`;
      return result;
    }
    els.handoffStatus.textContent = `Handed Experiment ${result.experimentId} seed ${result.seed || seed} to Minecraft Lab.`;
    return result;
  }

  async function exportPng() {
    els.failure.hidden = true;
    const result = await api("/api/export-preview-png", {
      method: "POST",
      body: JSON.stringify({ seedSweep: true }),
    });
    if (result.ok === false) {
      showFailure(result);
      els.pngPath.textContent = `PNG write failed for path ${result.path || result.failure?.path || "unknown"}.`;
      return;
    }
    els.pngPath.textContent = `PNG written: ${result.pngPath}`;
  }

  return {
    async fillDefaults(defaults) {
      els.version.value = defaults.minecraftVersion;
      els.packFolder.value = defaults.previewPackFolder || defaults.workingPackFolder;
      els.depth.value = defaults.previewGenerationDepth || "blocks";
      const region = defaults.previewRegion || {};
      els.originX.value = region.originX ?? -16;
      els.originY.value = region.originY ?? -32;
      els.originZ.value = region.originZ ?? -16;
      els.sizeX.value = region.sizeX ?? 32;
      els.sizeY.value = region.sizeY ?? 64;
      els.sizeZ.value = region.sizeZ ?? 32;
      els.cachePath.value = defaults.cachePath;
      els.storePath.value = defaults.storePath;
      const start = getPreviewSeed?.() || defaults.previewSeed || "42";
      els.seedList.value = defaultSeedList(start).join(", ");
    },
    bind() {
      document.getElementById("sweep-start").addEventListener("click", () => startSweep());
      document.getElementById("sweep-cancel").addEventListener("click", () => cancelSweep());
      document.getElementById("sweep-previous").addEventListener("click", () => step(-1));
      document.getElementById("sweep-next").addEventListener("click", () => step(1));
      document.getElementById("sweep-save-finished").addEventListener("click", () => saveFinished());
      document.getElementById("sweep-export-png").addEventListener("click", () => exportPng());
      document.getElementById("sweep-open-minecraft-lab").addEventListener("click", () => openMinecraftLab());
    },
    onShow() {
      const start = getPreviewSeed?.();
      if (start && !els.seedList.dataset.edited) {
        els.seedList.value = defaultSeedList(start).join(", ");
      }
      startPoll();
      refreshStatus();
    },
    onHide() {
      stopPoll();
    },
  };
}
