function namedFailure(result) {
  const failure = result?.failure || result;
  const kind = failure?.kind || failure?.class || "";
  const code = failure?.code || result?.status || "unknown";
  const message = failure?.message || failure?.reason || result?.reason || "The request failed.";
  const storePath = failure?.storePath || result?.storePath || "";
  const experimentId = failure?.experimentId || result?.experimentId || "";
  return `${kind ? `${kind} · ` : ""}${code}: ${message}${storePath ? ` Store: ${storePath}.` : ""}${experimentId ? ` Experiment: ${experimentId}.` : ""}`;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "content-type": "application/json" },
    ...options,
  });
  return response.json();
}

export function bootExperiments({
  getDefaults,
  onReopened,
} = {}) {
  const els = {
    storePath: document.getElementById("experiments-store-path"),
    filter: document.getElementById("experiments-filter"),
    experimentId: document.getElementById("experiments-id"),
    sampleBanner: document.getElementById("experiments-sample-banner"),
    workStatus: document.getElementById("experiments-work-status"),
    failure: document.getElementById("experiments-failure"),
    eventGap: document.getElementById("experiments-event-gap"),
    list: document.getElementById("experiments-list"),
    listStatus: document.getElementById("experiments-list-status"),
    openStatus: document.getElementById("experiments-open-status"),
    record: document.getElementById("experiments-record"),
    idea: document.getElementById("experiments-idea"),
    savedAt: document.getElementById("experiments-saved-at"),
    packPath: document.getElementById("experiments-pack-path"),
    fileChips: document.getElementById("experiments-file-chips"),
    notes: document.getElementById("experiments-notes"),
    seedTable: document.getElementById("experiments-seed-table"),
    pointersStatus: document.getElementById("experiments-pointers-status"),
    pointers: document.getElementById("experiments-pointers"),
    fileStatus: document.getElementById("experiments-file-status"),
    filePanel: document.getElementById("experiments-file-panel"),
    filePath: document.getElementById("experiments-file-path"),
    fileExcerpt: document.getElementById("experiments-file-excerpt"),
    handoffStatus: document.getElementById("experiments-handoff-status"),
  };

  let sample = false;
  let poll = 0;
  let selectedId = null;

  function storePayload(extra = {}) {
    return {
      storePath: els.storePath.value.trim(),
      sample,
      ...extra,
    };
  }

  function showFailure(result) {
    els.failure.hidden = false;
    els.failure.textContent = namedFailure(result);
  }

  function clearFailure() {
    els.failure.hidden = true;
    els.failure.textContent = "";
  }

  function renderList(result) {
    els.list.replaceChildren();
    if (result?.ok === false) {
      els.listStatus.textContent = "The Experiment list could not be read.";
      showFailure(result);
      return;
    }
    const rows = result?.experiments || [];
    els.sampleBanner.hidden = result?.sampleBanner !== "SAMPLE";
    if (!rows.length) {
      els.listStatus.textContent = sample
        ? "The labeled sample store is empty. No fixture Experiments are mixed into the founder list."
        : "No saved Experiments yet.";
      return;
    }
    els.listStatus.textContent = `${rows.length} saved Experiment${rows.length === 1 ? "" : "s"}, newest first.`;
    for (const row of rows) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "biome-row experiment-row";
      if (selectedId === row.experimentId) button.classList.add("is-selected");
      button.dataset.experimentId = row.experimentId;
      button.textContent = `${row.idea} · ${row.savedAt || ""} · ${row.seedStatusSummary || "no seeds declared"}`;
      button.addEventListener("click", () => openExperiment(row.experimentId));
      item.append(button);
      els.list.append(item);
    }
  }

  function renderRecord(record) {
    if (!record || record.ok === false) {
      els.record.hidden = true;
      return;
    }
    selectedId = record.experimentId;
    els.experimentId.value = record.experimentId;
    els.record.hidden = false;
    els.openStatus.textContent = `Experiment ${record.experimentId}`;
    els.idea.textContent = record.idea || "";
    els.savedAt.textContent = record.savedAt || record.createdAt || "";
    els.packPath.textContent = record.packSnapshotPath || "";
    els.notes.value = record.notes || "";
    els.fileChips.replaceChildren();
    const files = record.packFiles || record.savedPackFiles || [];
    for (const file of files) {
      const fileName = file.relativePath || file.path || file.fileName || file;
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "file-chip";
      chip.dataset.path = fileName;
      chip.textContent = String(fileName).split("/").slice(-1)[0];
      chip.addEventListener("click", () => openSnapshotFile(fileName));
      els.fileChips.append(chip);
    }
    els.seedTable.replaceChildren();
    for (const row of record.seedTable || []) {
      const tableRow = document.createElement("tr");
      if (row.status === "missing") tableRow.className = "is-gap";
      tableRow.innerHTML = `<td>${row.sequenceNumber || ""}</td><td>${row.seed}</td><td>${row.status}</td>`;
      els.seedTable.append(tableRow);
    }
    els.pointers.replaceChildren();
    const pointers = record.sessionPointers || [];
    if (!pointers.length) {
      els.pointersStatus.textContent = "No session-history pointers on this record.";
    } else {
      els.pointersStatus.textContent = `${pointers.length} session-history pointer${pointers.length === 1 ? "" : "s"} written by Minecraft Lab.`;
      for (const pointer of pointers) {
        const item = document.createElement("li");
        item.textContent = `${pointer.pointerId || "pointer"} · seed ${pointer.seed || ""} · ${pointer.outcome || pointer.sessionMode || ""}`;
        els.pointers.append(item);
      }
    }
  }

  async function refreshList() {
    clearFailure();
    els.workStatus.textContent = "Refreshing saved Experiments…";
    const result = await api("/api/list-experiments", {
      method: "POST",
      body: JSON.stringify(storePayload({ filter: els.filter.value, background: true })),
    });
    renderList(result);
    els.workStatus.textContent = result.ok === false ? "List refresh named a failure." : "Saved Experiments listed from the store.";
    return result;
  }

  async function openExperiment(experimentId) {
    const id = experimentId || els.experimentId.value.trim();
    if (!id) {
      els.openStatus.textContent = "Name an Experiment id to open it.";
      return null;
    }
    clearFailure();
    const result = await api("/api/get-experiment", {
      method: "POST",
      body: JSON.stringify(storePayload({ experimentId: id })),
    });
    if (result.ok === false) {
      showFailure(result);
      els.openStatus.textContent = namedFailure(result);
      els.record.hidden = true;
      return result;
    }
    renderRecord(result);
    await refreshList();
    return result;
  }

  async function openSnapshotFile(fileName) {
    const experimentId = selectedId || els.experimentId.value.trim();
    els.fileStatus.textContent = `Reading snapshot file ${fileName}…`;
    const result = await api("/api/get-pack-snapshot-file", {
      method: "POST",
      body: JSON.stringify(storePayload({ experimentId, fileName })),
    });
    if (result.ok === false) {
      els.fileStatus.textContent = namedFailure(result);
      els.filePanel.hidden = true;
      return;
    }
    els.filePanel.hidden = false;
    els.fileStatus.textContent = "Copied snapshot contents. The original working folder is not the contract.";
    els.filePath.textContent = result.relativePath || result.fileName;
    els.fileExcerpt.textContent = result.contents || "";
  }

  async function reopen() {
    const experimentId = selectedId || els.experimentId.value.trim();
    if (!experimentId) {
      els.openStatus.textContent = "Open an Experiment before Reopen.";
      return;
    }
    clearFailure();
    els.workStatus.textContent = "Reopening from the store snapshot…";
    const result = await api("/api/reopen-experiment", {
      method: "POST",
      body: JSON.stringify(storePayload({ experimentId })),
    });
    if (result.ok === false) {
      showFailure(result);
      els.workStatus.textContent = "Reopen named a failure.";
      return result;
    }
    renderRecord({
      ok: true,
      experimentId: result.experimentId,
      idea: result.idea,
      notes: result.notes,
      packSnapshotPath: result.packSnapshotPath,
      packFiles: result.packFiles,
      savedAt: result.savedAt,
      seedTable: result.seedTable,
      sessionPointers: result.sessionPointers,
    });
    els.workStatus.textContent = result.preview?.ok
      ? "Reopened into New Idea, Preview, and Seed Sweep. Preview drew the stored volume without regenerating."
      : "Reopened into New Idea, Preview, and Seed Sweep. No stored volume was available to draw.";
    onReopened?.(result);
    return result;
  }

  async function openMinecraftLab() {
    const experimentId = selectedId || els.experimentId.value.trim();
    clearFailure();
    els.handoffStatus.textContent = "Handoff accepted…";
    const result = await api("/api/hand-off-to-minecraft-lab", {
      method: "POST",
      body: JSON.stringify(storePayload({ experimentId })),
    });
    if (result.ok === false) {
      showFailure(result);
      els.handoffStatus.textContent = `${namedFailure(result)} Pack and seed stay on this screen.`;
      return result;
    }
    els.handoffStatus.textContent = `Handed Experiment ${result.experimentId} to Minecraft Lab.`;
    return result;
  }

  async function updateNotes() {
    const experimentId = selectedId || els.experimentId.value.trim();
    clearFailure();
    els.workStatus.textContent = "Updating notes…";
    const result = await api("/api/update-notes", {
      method: "POST",
      body: JSON.stringify(
        storePayload({
          experimentId,
          notes: els.notes.value,
        }),
      ),
    });
    if (result.ok === false) {
      showFailure(result);
      els.workStatus.textContent = "Notes were not updated.";
      return result;
    }
    els.workStatus.textContent = `Notes saved for Experiment ${result.experimentId}. The idea and pack snapshot stayed unchanged.`;
    await openExperiment(experimentId);
    return result;
  }

  async function refreshWatch() {
    const status = await api("/api/experiments-status");
    if (status.eventGap) {
      els.eventGap.hidden = false;
      els.eventGap.textContent = `Store event sequence gap: missing ${status.eventGap.missing || `${status.eventGap.from}-${status.eventGap.to}`}. Missing records were not invented.`;
    }
    if (status.notesState === "queued" || status.notesState === "saving") {
      els.workStatus.textContent = status.notesState === "queued" ? "Notes update queued." : "Saving notes…";
    }
    if (status.openRecord && selectedId === status.openRecord.experimentId) {
      renderRecord(status.openRecord);
    }
  }

  function startPoll() {
    stopPoll();
    poll = window.setInterval(() => {
      refreshWatch();
    }, 400);
  }

  function stopPoll() {
    if (poll) {
      window.clearInterval(poll);
      poll = 0;
    }
  }

  return {
    async fillDefaults(defaults) {
      els.storePath.value = defaults.storePath;
      sample = false;
      els.sampleBanner.hidden = true;
    },
    bind() {
      document.getElementById("experiments-refresh").addEventListener("click", () => refreshList());
      document.getElementById("experiments-open").addEventListener("click", () => openExperiment());
      document.getElementById("experiments-reopen").addEventListener("click", () => reopen());
      document.getElementById("experiments-open-minecraft-lab").addEventListener("click", () => openMinecraftLab());
      document.getElementById("experiments-update-notes").addEventListener("click", () => updateNotes());
      document.getElementById("experiments-sample-store").addEventListener("click", async () => {
        const defaults = getDefaults?.() || {};
        sample = true;
        els.storePath.value = defaults.sampleStorePath || els.storePath.value;
        els.sampleBanner.hidden = false;
        selectedId = null;
        els.record.hidden = true;
        await refreshList();
      });
      document.getElementById("experiments-founder-store").addEventListener("click", async () => {
        const defaults = getDefaults?.() || {};
        sample = false;
        els.storePath.value = defaults.storePath || els.storePath.value;
        els.sampleBanner.hidden = true;
        selectedId = null;
        els.record.hidden = true;
        await refreshList();
      });
      els.filter.addEventListener("change", () => refreshList());
    },
    async onShow() {
      startPoll();
      await api("/api/recover-experiments", {
        method: "POST",
        body: JSON.stringify(storePayload({ experimentId: selectedId, filter: els.filter.value })),
      });
      await refreshList();
      if (selectedId) await openExperiment(selectedId);
    },
    onHide() {
      stopPoll();
    },
  };
}
