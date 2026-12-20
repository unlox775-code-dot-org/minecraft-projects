import {
  READ_BUDGET_MS,
  TARGET_MINECRAFT_VERSION,
  TARGET_PACK_FORMAT,
  WRITE_WAIT_MS,
  beginPackWrite,
  detectEventGap,
  emitEvent,
  expectedPackFormat,
  expectedVanillaCachePath,
  failResult,
  findLocalGameJars,
  finishPackWrite,
  getWorldgenFilesEvents,
  getWorldgenFilesTelemetry,
  hashPack,
  looksLikeVanillaCache,
  path,
  readBytes,
  readText,
  recordTelemetry,
  resolvePackRelative,
  statPath,
  subscribeWorldgenFiles,
  vanillaCacheLooksPresent,
  waitForPackWrite,
  beginCustomerWork,
  endCustomerWork,
} from "./runtime.js";
import {
  buildWholePlace,
  classifyFile,
  collectContributingFiles,
  collectWorldgenIds,
  colorValue,
  describedBiomeKeys,
  detectIncompleteWrite,
  detectLoader,
  explainSentence,
  findBiomeFile,
  formatContains,
  inventoryPackFiles,
  isVanillaCacheFolder,
  listBiomeEntries,
  listNamespaces,
  loadClimate,
  parsePackFormat,
  pickNamespace,
  readJsonFile,
  resolveMissingReferences,
  suggestedWorldDatapackName,
} from "./pack.js";

function echo(minecraftVersion, packFolder, biomeName = null) {
  return { minecraftVersion: minecraftVersion ?? null, packFolder: packFolder ?? null, biomeName: biomeName ?? null };
}

function ioFailure(error, extras) {
  if (error?.code === "EACCES" || error?.code === "EPERM") {
    return failResult("permanent", "permission-denied", `Permission denied while reading ${extras.path || extras.packFolder}.`, extras);
  }
  if (error?.code === "ENOENT") {
    return failResult("permanent", extras.missingCode || "pack-folder-missing", extras.missingMessage, extras);
  }
  return failResult(
    "transient",
    "io-busy",
    `The filesystem stayed busy while reading ${extras.packFolder || extras.path}.`,
    extras,
  );
}

async function withOperation(name, inputs, worker) {
  const started = Date.now();
  const telemetry = {
    operation: name,
    start: new Date(started).toISOString(),
    minecraftVersion: inputs.minecraftVersion ?? null,
    packFolder: inputs.packFolder ?? null,
    biomeName: inputs.biomeName ?? null,
    filesRead: [],
    filesWritten: [],
    guessNoteCount: 0,
    uninterpretedPhrases: [],
    retryAttempts: 0,
    vanillaCachePresent: vanillaCacheLooksPresent(expectedVanillaCachePath(inputs.minecraftVersion || TARGET_MINECRAFT_VERSION)),
    waitedForWrite: false,
  };
  beginCustomerWork();
  try {
    const result = await worker(telemetry);
    telemetry.end = new Date().toISOString();
    telemetry.durationMs = Date.now() - started;
    recordTelemetry(telemetry);
    return result;
  } catch (error) {
    telemetry.end = new Date().toISOString();
    telemetry.durationMs = Date.now() - started;
    telemetry.error = error?.message || String(error);
    recordTelemetry(telemetry);
    return ioFailure(error, {
      ...echo(inputs.minecraftVersion, inputs.packFolder, inputs.biomeName),
      path: error.path || null,
      missingCode: "unreadable-pack",
      missingMessage: `Could not read pack folder ${inputs.packFolder}.`,
    });
  } finally {
    endCustomerWork();
  }
}

async function prepareRead(minecraftVersion, packFolder, telemetry, { skipWriteWait = false } = {}) {
  if (!minecraftVersion) {
    return failResult("permanent", "version-mismatch", "minecraftVersion is required.", echo(minecraftVersion, packFolder));
  }
  if (!packFolder) {
    return failResult("permanent", "pack-folder-missing", "packFolder is required and no default pack is substituted.", echo(minecraftVersion, packFolder));
  }
  if (String(packFolder).startsWith("vanilla:")) {
    return { vanillaToken: true, token: packFolder };
  }
  const resolved = path.resolve(packFolder);
  const wait = skipWriteWait ? { waited: false, timedOut: false } : await waitForPackWrite(resolved, WRITE_WAIT_MS);
  telemetry.waitedForWrite = wait.waited;
  if (wait.timedOut) {
    return failResult(
      "transient",
      "write-wait-timeout",
      `Timed out waiting for an in-flight write to finish in ${packFolder}.`,
      echo(minecraftVersion, packFolder),
    );
  }
  const stat = await statPath(resolved);
  telemetry.retryAttempts += stat.attempts || 0;
  if (!stat.ok) {
    const cachePath = expectedVanillaCachePath(minecraftVersion);
    if (isVanillaCacheFolder(resolved, minecraftVersion) || resolved === path.resolve(cachePath)) {
      return failResult(
        "permanent",
        "vanilla-cache-missing",
        `Vanilla cache for ${minecraftVersion} is missing. Expected folder: ${cachePath}.`,
        { ...echo(minecraftVersion, packFolder), path: cachePath },
      );
    }
    if (stat.transient) return ioFailure(stat.error, echo(minecraftVersion, packFolder));
    return failResult(
      "permanent",
      "pack-folder-missing",
      `Pack folder is missing: ${packFolder}.`,
      { ...echo(minecraftVersion, packFolder), path: packFolder },
    );
  }
  return { resolved, waitedForWrite: wait.waited, vanillaCache: isVanillaCacheFolder(resolved, minecraftVersion) };
}

export async function getVanillaCacheStatus(minecraftVersion) {
  return withOperation("getVanillaCacheStatus", { minecraftVersion }, async (telemetry) => {
    const cachePath = expectedVanillaCachePath(minecraftVersion);
    const present = vanillaCacheLooksPresent(cachePath);
    telemetry.vanillaCachePresent = present;
    telemetry.filesRead.push(cachePath);
    if (!present) {
      const result = {
        ok: false,
        present: false,
        cachePath,
        minecraftVersion,
        failure: failResult(
          "permanent",
          "vanilla-cache-missing",
          `Vanilla cache for ${minecraftVersion} is missing. Expected folder: ${cachePath}.`,
          { minecraftVersion, path: cachePath },
        ).failure,
      };
      return result;
    }
    return {
      ok: true,
      present: true,
      cachePath,
      minecraftVersion,
      failure: null,
    };
  });
}

export async function getVanillaGenerationSource(minecraftVersion) {
  return withOperation("getVanillaGenerationSource", { minecraftVersion }, async (telemetry) => {
    const jars = findLocalGameJars(minecraftVersion);
    const expected = expectedVanillaCachePath(minecraftVersion);
    telemetry.filesRead.push(...jars);
    if (!jars.length) {
      return {
        ok: false,
        packFolder: null,
        generationSource: null,
        minecraftVersion,
        failure: failResult(
          "permanent",
          "vanilla-generation-source-missing",
          `Vanilla generation source for ${minecraftVersion} is missing. Expected local game files for that version.`,
          { minecraftVersion, path: expected },
        ).failure,
      };
    }
    return {
      ok: true,
      packFolder: `vanilla:${minecraftVersion}`,
      generationSource: "vanilla-datapack",
      minecraftVersion,
      failure: null,
    };
  });
}

export async function listVanillaBiomes(minecraftVersion, packFolder) {
  return withOperation("listVanillaBiomes", { minecraftVersion, packFolder }, async (telemetry) => {
    const prepared = await prepareRead(minecraftVersion, packFolder, telemetry);
    if (prepared.ok === false || prepared.failure) return { ...prepared, biomes: [] };
    if (prepared.vanillaToken) {
      const cache = expectedVanillaCachePath(minecraftVersion);
      if (!vanillaCacheLooksPresent(cache)) {
        return {
          ...failResult(
            "permanent",
            "vanilla-cache-missing",
            `Vanilla cache for ${minecraftVersion} is missing. Expected folder: ${cache}.`,
            { ...echo(minecraftVersion, packFolder), path: cache },
          ),
          biomes: [],
        };
      }
      packFolder = cache;
      prepared.resolved = cache;
      prepared.vanillaCache = true;
    }
    const biomes = await listBiomeEntries(prepared.resolved, { vanillaCache: prepared.vanillaCache });
    telemetry.filesRead.push(prepared.resolved);
    if (!prepared.vanillaCache && biomes.length === 0) {
      const result = {
        ...failResult(
          "permanent",
          "no-biome-files",
          `Pack folder ${packFolder} contains no biome files.`,
          echo(minecraftVersion, packFolder),
        ),
        biomes: [],
      };
      emitEvent("biomes-listed", { minecraftVersion, packFolder, biomeCount: 0 });
      return result;
    }
    const result = {
      ok: true,
      biomes: biomes.map(({ name, label, source }) => ({ name, label, source })),
      minecraftVersion,
      packFolder,
      failure: null,
    };
    emitEvent("biomes-listed", { minecraftVersion, packFolder, biomeCount: result.biomes.length });
    return result;
  });
}

export async function readVanillaBiome(minecraftVersion, biomeName, packFolder) {
  return withOperation("readVanillaBiome", { minecraftVersion, packFolder, biomeName }, async (telemetry) => {
    const prepared = await prepareRead(minecraftVersion, packFolder, telemetry);
    if (prepared.failure) return { ...prepared, wholePlace: null, files: [] };
    if (!biomeName) {
      return failResult(
        "permanent",
        "biome-name-required",
        "readVanillaBiome needs a biome name.",
        echo(minecraftVersion, packFolder, biomeName),
      );
    }
    const cachePath = expectedVanillaCachePath(minecraftVersion);
    const cachePresent = vanillaCacheLooksPresent(cachePath);
    const folder = prepared.vanillaToken ? cachePath : prepared.resolved;
    if (prepared.vanillaToken && !cachePresent) {
      return failResult(
        "permanent",
        "vanilla-cache-missing",
        `Vanilla cache for ${minecraftVersion} is missing. Expected folder: ${cachePath}.`,
        { ...echo(minecraftVersion, packFolder, biomeName), path: cachePath },
      );
    }
    const biomeFile = findBiomeFile(folder, biomeName);
    const biomeRead = biomeFile ? await readJsonFile(biomeFile) : { ok: false };
    telemetry.filesRead.push(biomeFile);
    if (!biomeRead.ok) {
      if (biomeRead.unreadableJson) {
        return failResult(
          "permanent",
          "unreadable-json",
          `Biome file for ${biomeName} is not readable JSON.`,
          { ...echo(minecraftVersion, packFolder, biomeName), path: biomeFile },
        );
      }
      return failResult(
        "permanent",
        "biome-not-found",
        `Biome ${biomeName} was not found in ${packFolder}.`,
        { ...echo(minecraftVersion, packFolder, biomeName), path: biomeFile },
      );
    }
    const contributing = await collectContributingFiles(folder, biomeName, cachePresent ? cachePath : null);
    const climate = (await loadClimate(cachePresent ? cachePath : folder, biomeName)) || {
      temperature: biomeRead.value.temperature ?? null,
      humidity: biomeRead.value.downfall ?? null,
      continentalness: null,
      erosion: null,
      depth: null,
      weirdness: null,
    };
    const unknowns = [];
    for (const key of Object.keys(biomeRead.value)) {
      if (!describedBiomeKeys().has(key)) unknowns.push(key);
    }
    for (const missing of contributing.missingSideFiles) {
      unknowns.push(`missing side file ${missing}`);
    }
    const effects = biomeRead.value.effects || {};
    const attributes = biomeRead.value.attributes || {};
    const files = contributing.files.map((file) => ({
      path: file.path,
      kind: file.kind,
      role: file.role,
    }));
    const card = {
      ok: true,
      name: biomeName,
      label: biomeName.split(":")[1]?.replaceAll("_", " ") || biomeName,
      minecraftVersion,
      packFolder,
      wholePlace: buildWholePlace({
        biomeName,
        biome: biomeRead.value,
        climate,
        contributing: contributing.files,
        missingSideFiles: contributing.missingSideFiles,
      }),
      colors: {
        grass: colorValue(effects.grass_color),
        foliage: colorValue(effects.foliage_color),
        water: colorValue(effects.water_color),
        sky: colorValue(attributes["minecraft:visual/sky_color"] || effects.sky_color),
        fog: colorValue(effects.fog_color),
      },
      climate,
      files,
      unknowns,
      rawNearby: contributing.files.map((file) => file.path),
      failure: null,
    };
    emitEvent("biome-read", { minecraftVersion, packFolder, biomeName });
    return card;
  });
}

function parseInspectArgs(biomeNameOrOptions, sourceHint) {
  if (biomeNameOrOptions && typeof biomeNameOrOptions === "object") {
    return {
      biomeName: biomeNameOrOptions.biomeName ?? null,
      sourceHint: biomeNameOrOptions.sourceHint ?? sourceHint ?? null,
      skipWriteWait: Boolean(biomeNameOrOptions.skipWriteWait),
    };
  }
  return { biomeName: biomeNameOrOptions ?? null, sourceHint: sourceHint ?? null, skipWriteWait: false };
}

async function inspectVanillaToken(minecraftVersion, packFolder, biomeName, sourceHint, telemetry) {
  const source = await getVanillaGenerationSource(minecraftVersion);
  if (!source.ok) {
    return {
      ok: false,
      readable: false,
      loadable: false,
      completeForGenerator: false,
      completeForSession: false,
      completeForLaunch: false,
      minecraftVersion,
      packFolder,
      biomeName,
      failure: source.failure,
    };
  }
  const files = [];
  const packContentHash = hashPack(minecraftVersion, [
    { path: "vanilla-datapack", sha256: hashPack(minecraftVersion, []) },
  ]);
  const result = {
    ok: true,
    readable: true,
    loadable: true,
    completeForGenerator: true,
    completeForSession: true,
    completeForLaunch: true,
    minecraftVersion,
    packFolder: `vanilla:${minecraftVersion}`,
    packFormat: expectedPackFormat(minecraftVersion) || TARGET_PACK_FORMAT,
    packContentHash,
    generationSource: sourceHint || "vanilla-datapack",
    namespace: "minecraft",
    biomes: [],
    biomeNames: [],
    biomeName: biomeName || null,
    files,
    missingReferences: [],
    incompleteWrite: false,
    waitedForWrite: Boolean(telemetry.waitedForWrite),
    writeState: "complete",
    packMcmetaPresent: false,
    hillsChangeGeneration: false,
    suggestedWorldDatapackName: "vanilla",
    failure: null,
  };
  emitEvent("pack-inspected", {
    minecraftVersion,
    packFolder: result.packFolder,
    biomeName: result.biomeName,
    loadable: true,
    completeForGenerator: true,
    packContentHash,
  });
  return result;
}

export async function inspectPack(minecraftVersion, packFolder, biomeNameOrOptions = null, sourceHint = null) {
  const parsed = parseInspectArgs(biomeNameOrOptions, sourceHint);
  return withOperation(
    "inspectPack",
    { minecraftVersion, packFolder, biomeName: parsed.biomeName },
    async (telemetry) => {
      if (String(packFolder || "").startsWith("vanilla:")) {
        return inspectVanillaToken(minecraftVersion, packFolder, parsed.biomeName, parsed.sourceHint, telemetry);
      }
      const prepared = await prepareRead(minecraftVersion, packFolder, telemetry, {
        skipWriteWait: parsed.skipWriteWait,
      });
      if (prepared.failure) {
        return {
          ...prepared,
          readable: false,
          loadable: false,
          completeForGenerator: false,
          completeForSession: false,
          completeForLaunch: false,
        };
      }
      const folder = prepared.resolved;
      if (prepared.vanillaCache || looksLikeVanillaCache(folder)) {
        const result = {
          ok: false,
          readable: true,
          loadable: false,
          completeForGenerator: false,
          completeForSession: false,
          completeForLaunch: false,
          minecraftVersion,
          packFolder,
          biomeName: parsed.biomeName,
          generationSource: null,
          failure: failResult(
            "permanent",
            "not-a-datapack",
            `The vanilla card cache at ${packFolder} is a read extract, not a generation, session, or launch pack folder. Use token vanilla:${minecraftVersion}.`,
            echo(minecraftVersion, packFolder, parsed.biomeName),
          ).failure,
        };
        emitEvent("pack-inspected", {
          minecraftVersion,
          packFolder,
          biomeName: parsed.biomeName,
          loadable: false,
          completeForGenerator: false,
          packContentHash: null,
        });
        return result;
      }

      const incomplete = await detectIncompleteWrite(folder);
      if (incomplete.incomplete) {
        const result = {
          ok: false,
          readable: true,
          loadable: false,
          completeForGenerator: false,
          completeForSession: false,
          completeForLaunch: false,
          minecraftVersion,
          packFolder,
          biomeName: parsed.biomeName,
          incompleteWrite: true,
          waitedForWrite: prepared.waitedForWrite,
          writeState: "write-incomplete",
          filesLanded: incomplete.landed,
          filesMissing: incomplete.missing,
          failure: failResult(
            "permanent",
            "write-incomplete",
            `Pack folder ${packFolder} is write-incomplete. Files that landed: ${incomplete.landed.join(", ") || "see folder"}. Files that did not: ${incomplete.missing.join(", ") || "unnamed remainder"}.`,
            echo(minecraftVersion, packFolder, parsed.biomeName),
          ).failure,
        };
        emitEvent("pack-inspected", {
          minecraftVersion,
          packFolder,
          biomeName: parsed.biomeName,
          loadable: false,
          completeForGenerator: false,
          packContentHash: null,
        });
        return result;
      }

      const loader = await detectLoader(folder);
      if (loader) {
        return {
          ok: false,
          readable: true,
          loadable: false,
          completeForGenerator: false,
          completeForSession: false,
          completeForLaunch: false,
          minecraftVersion,
          packFolder,
          failure: failResult(
            "permanent",
            "requires-loader",
            `Pack folder ${packFolder} cannot load as a data pack; it requires loader ${loader}.`,
            echo(minecraftVersion, packFolder, parsed.biomeName),
          ).failure,
        };
      }

      const mcmetaPath = path.join(folder, "pack.mcmeta");
      const mcmetaRead = await readJsonFile(mcmetaPath);
      telemetry.filesRead.push("pack.mcmeta");
      if (!mcmetaRead.ok) {
        const code = mcmetaRead.unreadableJson ? "unreadable-json" : "pack-mcmeta-missing";
        const notDatapack = !mcmetaRead.unreadableJson;
        return {
          ok: false,
          readable: true,
          loadable: false,
          completeForGenerator: false,
          completeForSession: false,
          completeForLaunch: false,
          minecraftVersion,
          packFolder,
          packMcmetaPresent: false,
          failure: failResult(
            "permanent",
            notDatapack ? "not-a-datapack" : code,
            notDatapack
              ? `Pack folder ${packFolder} is not a datapack because pack.mcmeta is missing.`
              : `pack.mcmeta in ${packFolder} is not readable JSON.`,
            { ...echo(minecraftVersion, packFolder, parsed.biomeName), path: "pack.mcmeta" },
          ).failure,
        };
      }

      const range = parsePackFormat(mcmetaRead.value);
      const expected = expectedPackFormat(minecraftVersion);
      if (expected && !formatContains(range, expected)) {
        return {
          ok: false,
          readable: true,
          loadable: false,
          completeForGenerator: false,
          completeForSession: false,
          completeForLaunch: false,
          minecraftVersion,
          packFolder,
          packFormat: range.packFormat,
          failure: failResult(
            "permanent",
            "version-mismatch",
            `Pack format ${JSON.stringify(range.packFormat)} does not match Minecraft ${minecraftVersion} format ${expected.major}.${expected.minor}.`,
            echo(minecraftVersion, packFolder, parsed.biomeName),
          ).failure,
        };
      }

      let files;
      try {
        files = await inventoryPackFiles(folder);
      } catch (error) {
        return ioFailure(error, { ...echo(minecraftVersion, packFolder, parsed.biomeName), path: error.path });
      }
      telemetry.filesRead.push(...files.map((file) => file.path));

      const biomes = await listBiomeEntries(folder, { vanillaCache: false });
      if (!biomes.length) {
        return {
          ok: false,
          readable: true,
          loadable: false,
          completeForGenerator: false,
          completeForSession: false,
          completeForLaunch: false,
          minecraftVersion,
          packFolder,
          files,
          failure: failResult(
            "permanent",
            "no-biome-files",
            `Pack folder ${packFolder} has no biome files.`,
            echo(minecraftVersion, packFolder, parsed.biomeName),
          ).failure,
        };
      }

      if (parsed.biomeName && !biomes.some((biome) => biome.name === parsed.biomeName)) {
        return {
          ok: false,
          readable: true,
          loadable: false,
          completeForGenerator: false,
          completeForSession: false,
          completeForLaunch: false,
          minecraftVersion,
          packFolder,
          biomes,
          failure: failResult(
            "permanent",
            "biome-not-found",
            `Biome ${parsed.biomeName} was not found in ${packFolder}.`,
            echo(minecraftVersion, packFolder, parsed.biomeName),
          ).failure,
        };
      }

      const ids = new Set();
      for (const file of files) {
        if (!file.path.endsWith(".json")) continue;
        const parsedJson = await readJsonFile(path.join(folder, file.path));
        if (!parsedJson.ok) {
          return {
            ok: false,
            readable: true,
            loadable: false,
            minecraftVersion,
            packFolder,
            files,
            failure: failResult(
              "permanent",
              "unreadable-json",
              `File ${file.path} in ${packFolder} is not readable JSON.`,
              { ...echo(minecraftVersion, packFolder, parsed.biomeName), path: file.path },
            ).failure,
          };
        }
        collectWorldgenIds(parsedJson.value, ids);
      }

      const cachePath = expectedVanillaCachePath(minecraftVersion);
      const cachePresent = vanillaCacheLooksPresent(cachePath);
      const { missing, neededCache } = await resolveMissingReferences([...ids], folder, cachePresent ? cachePath : null);
      const customBiomes = biomes.filter((biome) => biome.source === "pack");
      const filledBiomeName =
        parsed.biomeName || (customBiomes.length === 1 ? customBiomes[0].name : biomes.length === 1 ? biomes[0].name : null);
      const namespaces = await listNamespaces(folder);
      const namespace = pickNamespace(biomes, namespaces);
      const fixture = (await readBytes(path.join(folder, ".worldgen-files-fixture"))).ok;
      const generationSource = parsed.sourceHint || (fixture ? "fixture-pack" : "custom-pack");
      const hillsChangeGeneration = files.some(
        (file) => file.kind === "noise_settings" || file.kind === "density_function",
      );
      const complete = Boolean(mcmetaRead.ok && files.some((file) => file.path === "pack.mcmeta") && biomes.length);
      let loadable = missing.length === 0;
      let loadableState = loadable;
      let failure = null;
      if (neededCache && !cachePresent && missing.length) {
        loadable = false;
        loadableState = "unknown";
        failure = failResult(
          "permanent",
          "vanilla-cache-missing",
          `Vanilla cache for ${minecraftVersion} is missing, so referenced vanilla ids cannot be checked. Expected folder: ${cachePath}.`,
          { ...echo(minecraftVersion, packFolder, filledBiomeName), path: cachePath, missingReferences: missing },
        ).failure;
      } else if (missing.length) {
        loadable = false;
        const code = missing.some((id) => id.includes("feature")) ? "missing-feature" : "missing-reference";
        failure = failResult(
          "permanent",
          code,
          `Pack ${packFolder} is missing referenced ids: ${missing.join(", ")}.`,
          { ...echo(minecraftVersion, packFolder, filledBiomeName), missingReferences: missing },
        ).failure;
      }

      const packContentHash = hashPack(minecraftVersion, files);
      const result = {
        ok: true,
        readable: true,
        loadable: loadableState === "unknown" ? "unknown" : loadable,
        completeForGenerator: complete,
        completeForSession: complete,
        completeForLaunch: complete,
        minecraftVersion,
        packFolder,
        packFormat: range.packFormat || expected,
        packContentHash,
        generationSource,
        namespace,
        biomes: biomes.map(({ name, label, source }) => ({ name, label, source })),
        biomeNames: biomes.map((biome) => biome.name),
        biomeName: filledBiomeName,
        files,
        missingReferences: missing,
        incompleteWrite: false,
        waitedForWrite: prepared.waitedForWrite,
        writeState: "complete",
        packMcmetaPresent: true,
        hillsChangeGeneration,
        suggestedWorldDatapackName: suggestedWorldDatapackName(namespace, biomes),
        failure,
      };
      emitEvent("pack-inspected", {
        minecraftVersion,
        packFolder,
        biomeName: filledBiomeName,
        loadable: result.loadable,
        completeForGenerator: complete,
        packContentHash,
      });
      return result;
    },
  );
}

export async function explainBiomePack(minecraftVersion, packFolder, biomeName = null, options = null) {
  return withOperation("explainBiomePack", { minecraftVersion, packFolder, biomeName }, async (telemetry) => {
    const inspection = await inspectPack(
      minecraftVersion,
      packFolder,
      options?.skipWriteWait ? { biomeName, skipWriteWait: true } : biomeName,
    );
    telemetry.waitedForWrite = Boolean(inspection.waitedForWrite);
    if (!inspection.ok && inspection.failure?.code !== "missing-feature" && inspection.failure?.code !== "missing-reference") {
      if (inspection.failure) {
        emitEvent("pack-explained", {
          minecraftVersion,
          packFolder,
          biomeName,
          loadable: false,
        });
        return {
          ok: false,
          biomeName,
          packFolder,
          minecraftVersion,
          files: inspection.files || [],
          biomes: inspection.biomes || [],
          missingReferences: inspection.missingReferences || inspection.failure.missingReferences || [],
          loadable: false,
          packContentHash: inspection.packContentHash || null,
          waitedForWrite: Boolean(inspection.waitedForWrite),
          failure: inspection.failure,
        };
      }
    }

    const biomes = inspection.biomes || [];
    const custom = biomes.filter((biome) => biome.source === "pack");
    let chosen = biomeName;
    if (!chosen) {
      if (custom.length === 1) chosen = custom[0].name;
      else if (biomes.length === 1) chosen = biomes[0].name;
    }
    if (!chosen && biomes.length > 1) {
      const files = (inspection.files || []).map((file) => ({
        path: file.path,
        kind: file.kind,
        role: file.role,
        explanation: explainSentence(file),
      }));
      const result = {
        ok: true,
        biomeName: null,
        packFolder,
        minecraftVersion,
        biomes,
        files,
        missingReferences: inspection.missingReferences || [],
        loadable: inspection.loadable === true,
        packContentHash: inspection.packContentHash || null,
        waitedForWrite: Boolean(inspection.waitedForWrite),
        failure: null,
      };
      emitEvent("pack-explained", {
        minecraftVersion,
        packFolder,
        biomeName: null,
        loadable: result.loadable,
      });
      return result;
    }

    const folder = path.resolve(packFolder);
    const cachePath = expectedVanillaCachePath(minecraftVersion);
    const contributing = chosen
      ? await collectContributingFiles(folder, chosen, vanillaCacheLooksPresent(cachePath) ? cachePath : null)
      : { files: inspection.files || [] };
    const files = (contributing.files.length ? contributing.files : inspection.files || []).map((file) => ({
      path: file.path,
      kind: file.kind,
      role: file.role,
      explanation: explainSentence(file),
    }));
    const result = {
      ok: inspection.loadable === true,
      biomeName: chosen,
      packFolder,
      minecraftVersion,
      biomes,
      files,
      missingReferences: inspection.missingReferences || [],
      loadable: inspection.loadable === true,
      packContentHash: inspection.packContentHash || null,
      waitedForWrite: Boolean(inspection.waitedForWrite),
      failure: inspection.loadable === true ? null : inspection.failure,
    };
    emitEvent("pack-explained", {
      minecraftVersion,
      packFolder,
      biomeName: chosen,
      loadable: result.loadable,
    });
    return result;
  });
}

export async function readPackFile(minecraftVersion, packFolder, relativePath) {
  return withOperation(
    "readPackFile",
    { minecraftVersion, packFolder, biomeName: null },
    async (telemetry) => {
      const prepared = await prepareRead(minecraftVersion, packFolder, telemetry);
      if (prepared.failure) return prepared;
      const folder = prepared.vanillaToken ? expectedVanillaCachePath(minecraftVersion) : prepared.resolved;
      const contained = resolvePackRelative(folder, relativePath);
      if (!contained.ok) {
        return failResult(
          "permanent",
          "path-outside-pack",
          `Path ${relativePath} is outside pack folder ${packFolder}.`,
          { ...echo(minecraftVersion, packFolder), path: relativePath },
        );
      }
      const text = await readText(contained.resolved);
      telemetry.filesRead.push(contained.relative);
      telemetry.retryAttempts += text.attempts || 0;
      if (!text.ok) {
        if (text.transient) {
          return ioFailure(text.error, { ...echo(minecraftVersion, packFolder), path: relativePath });
        }
        if (text.error?.code === "EACCES") {
          return ioFailure(text.error, { ...echo(minecraftVersion, packFolder), path: relativePath });
        }
        return failResult(
          "permanent",
          "unreadable-pack",
          `File ${relativePath} is missing or unreadable in ${packFolder}.`,
          { ...echo(minecraftVersion, packFolder), path: relativePath },
        );
      }
      const classified = classifyFile(contained.relative);
      const excerpt = text.value.length > 400 ? `${text.value.slice(0, 400)}…` : text.value;
      const result = {
        ok: true,
        path: contained.relative,
        kind: classified.kind,
        role: classified.role,
        excerpt,
        contents: text.value,
        minecraftVersion,
        packFolder,
        failure: null,
      };
      emitEvent("pack-file-read", { packFolder, relativePath: contained.relative });
      return result;
    },
  );
}

export {
  subscribeWorldgenFiles,
  getWorldgenFilesEvents,
  getWorldgenFilesTelemetry,
  detectEventGap,
  beginPackWrite,
  finishPackWrite,
  expectedVanillaCachePath,
  TARGET_MINECRAFT_VERSION,
  TARGET_PACK_FORMAT,
  READ_BUDGET_MS,
};
