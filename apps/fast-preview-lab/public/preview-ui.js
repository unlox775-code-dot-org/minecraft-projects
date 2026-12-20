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
  return `${kind ? `${kind} · ` : ""}${code}: ${message}${extra}${pack ? ` Pack: ${pack}.` : ""}${seed ? ` Seed: ${seed}.` : ""}`;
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

export function bootPreview({ getSavedExperimentId } = {}) {
  const els = {
    version: document.getElementById("preview-version"),
    packFolder: document.getElementById("preview-pack-folder"),
    seed: document.getElementById("preview-seed"),
    depth: document.getElementById("preview-depth"),
    originX: document.getElementById("preview-origin-x"),
    originY: document.getElementById("preview-origin-y"),
    originZ: document.getElementById("preview-origin-z"),
    sizeX: document.getElementById("preview-size-x"),
    sizeY: document.getElementById("preview-size-y"),
    sizeZ: document.getElementById("preview-size-z"),
    cachePath: document.getElementById("preview-cache-path"),
    storePath: document.getElementById("preview-store-path"),
    experimentId: document.getElementById("preview-experiment-id"),
    header: document.getElementById("preview-header"),
    sampleBanner: document.getElementById("preview-sample-banner"),
    workStatus: document.getElementById("preview-work-status"),
    failure: document.getElementById("preview-failure"),
    eventGap: document.getElementById("preview-event-gap"),
    canvas: document.getElementById("preview-canvas"),
    sliceY: document.getElementById("preview-slice-y"),
    inspectorStatus: document.getElementById("preview-inspector-status"),
    inspector: document.getElementById("preview-inspector"),
    inspectBlockId: document.getElementById("inspect-block-id"),
    inspectXyz: document.getElementById("inspect-xyz"),
    inspectColor: document.getElementById("inspect-color"),
    seedLabel: document.getElementById("preview-seed-label"),
    summary: document.getElementById("preview-summary"),
    pngPath: document.getElementById("preview-png-path"),
    saveLabel: document.getElementById("preview-save-label"),
    handoffStatus: document.getElementById("preview-handoff-status"),
  };
  const view = createPreviewView(els.canvas);
  let poll = 0;
  let current = null;

  function showFailure(result) {
    els.failure.hidden = false;
    els.failure.textContent = namedFailure(result);
  }

  function applyPreview(payload) {
    if (!payload) return;
    current = payload;
    els.header.textContent = payload.header || `generated from pack ${payload.packFolder} seed ${payload.seed}`;
    els.sampleBanner.hidden = payload.sampleBanner !== "SAMPLE";
    els.seedLabel.textContent = `Volume on screen: seed ${payload.seed}`;
    els.summary.textContent = JSON.stringify(
      {
        seed: payload.seed,
        packFolder: payload.packFolder,
        region: payload.region,
        generationDepth: payload.generationDepth,
        generationTimeMs: payload.generationTimeMs,
        blockCounts: payload.summary?.blockCounts || payload.blockCounts,
        minSurfaceHeight: payload.summary?.minSurfaceHeight,
        maxSurfaceHeight: payload.summary?.maxSurfaceHeight,
      },
      null,
      2,
    );
    if (payload.grid) {
      view.setGrid(payload.grid);
      els.sliceY.min = String(payload.region.originY);
      els.sliceY.max = String(payload.region.originY + payload.region.sizeY - 1);
      els.sliceY.value = String(payload.region.originY + payload.region.sizeY - 1);
    }
    els.inspector.hidden = true;
    els.inspectorStatus.textContent = "Click a block to see id, X/Y/Z, and display color.";
    els.inspectBlockId.textContent = "—";
    els.inspectXyz.textContent = "—";
    els.inspectColor.textContent = "—";
  }

  async function refreshStatus() {
    const status = await api("/api/preview-status");
    if (status.generateState === "queued" || status.generateState === "running") {
      els.workStatus.textContent =
        status.generateState === "queued" ? "Generate queued." : "Generating… current volume stays on screen.";
    } else if (status.saveState === "queued" || status.saveState === "saving") {
      els.workStatus.textContent = status.saveState === "queued" ? "Save volume queued." : "Saving volume…";
    }
    if (status.eventGap) {
      els.eventGap.hidden = false;
      els.eventGap.textContent = `Generation event sequence gap: missing ${status.eventGap.missing || `${status.eventGap.from}-${status.eventGap.to}`}.`;
    }
    if (status.volume && (!current || current.seed !== status.volume.seed || current.requestId !== status.volume.requestId)) {
      applyPreview(status.volume);
    }
    const savedId = getSavedExperimentId?.();
    if (savedId && !els.experimentId.value) els.experimentId.value = savedId;
  }

  function startPoll() {
    stopPoll();
    poll = window.setInterval(() => {
      refreshStatus();
    }, 250);
  }

  function stopPoll() {
    if (poll) {
      window.clearInterval(poll);
      poll = 0;
    }
  }

  async function generate() {
    els.failure.hidden = true;
    els.workStatus.textContent = "Generate accepted…";
    startPoll();
    try {
      const result = await api("/api/generate-and-preview", {
        method: "POST",
        body: JSON.stringify({
          minecraftVersion: els.version.value.trim(),
          cachePath: els.cachePath.value.trim(),
          packFolder: els.packFolder.value.trim(),
          seed: String(els.seed.value).trim(),
          generationDepth: els.depth.value.trim() || "blocks",
          region: regionFromForm(els),
        }),
      });
      if (result.ok === false) {
        showFailure(result);
        els.workStatus.textContent = result.previousVolumeKept
          ? "Generation failed. The previous volume stays on screen."
          : "Generation failed.";
        return;
      }
      applyPreview(result);
      els.workStatus.textContent = result.queued ? "Generate was queued, then finished." : "Generate finished.";
    } finally {
      stopPoll();
      await refreshStatus();
    }
  }

  async function exportPng() {
    els.failure.hidden = true;
    const result = await api("/api/export-preview-png", {
      method: "POST",
      body: JSON.stringify({
        surfaceOnly: false,
        sliceY: Number(els.sliceY.value),
      }),
    });
    if (result.ok === false) {
      showFailure(result);
      els.pngPath.textContent = `PNG write failed for path ${result.path || result.failure?.path || "unknown"}. The Block Volume remains available.`;
      return;
    }
    els.pngPath.textContent = `PNG written: ${result.pngPath}`;
  }

  async function saveVolume() {
    els.failure.hidden = true;
    els.saveLabel.textContent = "saving";
    startPoll();
    try {
      const result = await api("/api/save-block-volume", {
        method: "POST",
        body: JSON.stringify({
          storePath: els.storePath.value.trim(),
          experimentId: els.experimentId.value.trim(),
          seed: String(els.seed.value || current?.seed || "42").trim(),
        }),
      });
      if (result.ok === true && result.saved === true && result.volumeId) {
        els.saveLabel.textContent = `saved volume ${result.volumeId}`;
      } else {
        els.saveLabel.textContent = "volume not saved";
        showFailure(result);
      }
    } finally {
      stopPoll();
    }
  }

  async function openMinecraftLab() {
    els.failure.hidden = true;
    const experimentId = els.experimentId.value.trim() || getSavedExperimentId?.() || "";
    const seed = String(els.seed.value || current?.seed || "").trim();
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
    els.handoffStatus.textContent = `Handed Experiment ${result.experimentId}${result.seed ? ` seed ${result.seed}` : ""} to Minecraft Lab.`;
    return result;
  }

  async function loadSample() {
    const result = await api("/api/load-fixture-preview", { method: "POST", body: "{}" });
    if (result.ok === false) {
      showFailure(result);
      return;
    }
    applyPreview(result);
    els.workStatus.textContent = "Sample volume drawn with a SAMPLE banner.";
  }

  async function inspectAt(hit) {
    if (!hit) return;
    const result = await api("/api/inspect-preview-block", {
      method: "POST",
      body: JSON.stringify({ x: hit.x, y: hit.y, z: hit.z }),
    });
    if (result.ok === false) {
      els.inspectorStatus.textContent = namedFailure(result);
      return;
    }
    els.inspector.hidden = false;
    els.inspectorStatus.textContent = "Clicked block";
    els.inspectBlockId.textContent = result.blockId;
    els.inspectXyz.textContent = `${result.x} / ${result.y} / ${result.z}`;
    els.inspectColor.textContent = result.displayColor;
  }

  els.canvas.addEventListener("click", (event) => {
    inspectAt(view.pick(event.clientX, event.clientY));
  });

  return {
    async fillDefaults(defaults) {
      els.version.value = defaults.minecraftVersion;
      els.packFolder.value = defaults.previewPackFolder || defaults.workingPackFolder;
      els.seed.value = defaults.previewSeed || "42";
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
      const runtime = await api("/api/preview-runtime", {
        method: "POST",
        body: JSON.stringify({
          minecraftVersion: defaults.minecraftVersion,
          cachePath: defaults.cachePath,
        }),
      });
      if (runtime.status && runtime.status !== "ready") {
        els.workStatus.textContent = `Setup: ${runtime.status}. ${runtime.reason || ""} Fixture volumes may be drawn only with a SAMPLE banner.`;
      }
    },
    bind() {
      document.getElementById("preview-generate").addEventListener("click", () => generate());
      document.getElementById("preview-surface-only").addEventListener("click", () => view.setSurfaceOnly(true));
      document.getElementById("preview-full-box").addEventListener("click", () => view.setSurfaceOnly(false));
      document.getElementById("preview-export-png").addEventListener("click", () => exportPng());
      document.getElementById("preview-save-volume").addEventListener("click", () => saveVolume());
      document.getElementById("preview-open-minecraft-lab").addEventListener("click", () => openMinecraftLab());
      document.getElementById("preview-load-sample").addEventListener("click", () => loadSample());
      els.sliceY.addEventListener("input", () => view.setSliceY(Number(els.sliceY.value)));
    },
    onShow() {
      refreshStatus();
    },
    applyPayload(payload) {
      applyPreview(payload);
    },
    view,
  };
}
