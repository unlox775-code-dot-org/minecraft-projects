import {
  INCOMPLETE_MARKER,
  PACK_MANIFEST,
  TARGET_PACK_FORMAT,
  WRITE_BUDGET_MS,
  WRITE_JOURNAL,
  WRITE_STAGING_DIR,
  acquirePackWrite,
  emitEvent,
  expectedPackFormat,
  expectedVanillaCachePath,
  failResult,
  fs,
  mkdirp,
  path,
  readBytes,
  readText,
  recordTelemetry,
  removePath,
  fsSync,
  sandboxPackFolder,
  sleep,
  statPath,
  toPosix,
  vanillaCacheLooksPresent,
  walkFiles,
  writeFileComplete,
  beginCustomerWork,
  endCustomerWork,
} from "./runtime.js";
import {
  detectIncompleteWrite,
  findBiomeFile,
  isVanillaCacheFolder,
  readJsonFile,
} from "./pack.js";
import { explainBiomePack, inspectPack } from "./api.js";

const DEFAULT_NAMESPACE = "workshop";
const FILLER_WORDS = new Set([
  "a",
  "an",
  "the",
  "bit",
  "than",
  "vanilla",
  "and",
  "with",
  "on",
  "of",
  "to",
  "some",
  "slightly",
  "little",
  "more",
  "very",
  "please",
  "make",
  "hills",
  "hill",
  "place",
  "biome",
]);

const GENERATION_ROOTS = [
  ["noise_settings", "overworld"],
  ["density_function", "overworld/final_density"],
  ["density_function", "overworld/sloped_cheese"],
  ["density_function", "overworld/offset"],
  ["density_function", "overworld/factor"],
  ["density_function", "overworld/jaggedness"],
  ["density_function", "overworld/base_3d_noise"],
  ["density_function", "overworld/depth"],
  ["material_rule", "overworld"],
  ["world_preset", "normal"],
];

function echo(minecraftVersion, packFolder, biomeName = null) {
  return {
    minecraftVersion: minecraftVersion ?? null,
    packFolder: packFolder ?? null,
    biomeName: biomeName ?? null,
  };
}

function emptyWriteResult(extras = {}) {
  return {
    ok: false,
    packFolder: extras.packFolder ?? null,
    biomeName: extras.biomeName ?? null,
    namespace: extras.namespace ?? null,
    files: extras.files ?? [],
    guessNotes: extras.guessNotes ?? [],
    uninterpretedPhrases: extras.uninterpretedPhrases ?? [],
    missingReferences: extras.missingReferences ?? [],
    packContentHash: extras.packContentHash ?? null,
    waitedBecause: extras.waitedBecause ?? "",
    filesLanded: extras.filesLanded ?? [],
    filesMissing: extras.filesMissing ?? [],
    minecraftVersion: extras.minecraftVersion ?? null,
    failure: extras.failure ?? null,
  };
}

function writeFailure(kind, code, message, extras = {}) {
  const failed = failResult(kind, code, message, extras);
  return emptyWriteResult({
    ...extras,
    failure: failed.failure,
    missingReferences: extras.missingReferences || failed.failure.missingReferences || [],
  });
}

function ioWriteFailure(error, extras) {
  if (error?.code === "EACCES" || error?.code === "EPERM") {
    return writeFailure(
      "permanent",
      "permission-denied",
      `Permission denied while writing ${extras.path || extras.packFolder}.`,
      extras,
    );
  }
  if (error?.code === "ENOENT") {
    return writeFailure(
      "permanent",
      extras.missingCode || "pack-folder-missing",
      extras.missingMessage || `Pack folder parent cannot be used: ${extras.packFolder}.`,
      extras,
    );
  }
  return writeFailure(
    "transient",
    "io-busy",
    `The filesystem stayed busy while writing ${extras.packFolder || extras.path}.`,
    extras,
  );
}

function normalizeId(value, fallbackNamespace = "minecraft") {
  const raw = String(value || "").trim();
  if (!raw) return null;
  if (raw.includes(":")) return raw;
  return `${fallbackNamespace}:${raw}`;
}

function splitId(id) {
  const [namespace, ...rest] = String(id || "").split(":");
  return { namespace, path: rest.join(":") };
}

function slugFromIdea(idea, baseBiome) {
  const text = String(idea || "").toLowerCase();
  if (/\bhills?\b/.test(text) && /\b(steeper|taller|higher)\b/.test(text)) return "steep_hills";
  if (/\bhills?\b/.test(text)) return "hills";
  const words = text
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((word) => word && !FILLER_WORDS.has(word));
  if (words.length) return words.slice(0, 4).join("_").slice(0, 48);
  const basePath = splitId(normalizeId(baseBiome || "minecraft:plains")).path || "plains";
  return `${basePath}_idea`;
}

function interpretIdea(idea) {
  const original = String(idea || "").trim();
  const text = original.toLowerCase();
  const applied = {
    steeper: /\b(steeper|taller|higher)\b/.test(text),
    closer: /\b(closer|tighter|nearer)\b/.test(text),
    grass: /\bgrass on top\b/.test(text) || /\bgrassy\b/.test(text) || /\bgrass\b/.test(text),
    hills: /\bhills?\b/.test(text),
  };
  const clauses = original
    .split(/[,.;]+/g)
    .flatMap((part) => part.split(/\band\b/i))
    .map((part) => part.trim())
    .filter(Boolean);
  const uninterpreted = [];
  for (const clause of clauses) {
    const lower = clause.toLowerCase();
    const interpreted =
      /\b(steeper|taller|higher)\b/.test(lower) ||
      /\b(closer|tighter|nearer)\b/.test(lower) ||
      /\bgrass on top\b/.test(lower) ||
      /\bgrassy\b/.test(lower) ||
      (/\bgrass\b/.test(lower) && /\btop\b/.test(lower)) ||
      /^(hills?|vanilla hills?)$/.test(lower) ||
      /^hills? a bit$/.test(lower) ||
      /^than vanilla hills?$/.test(lower);
    if (interpreted) continue;
    const leftover = lower
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter((word) => word && !FILLER_WORDS.has(word) && !["steeper", "taller", "higher", "closer", "tighter", "nearer", "grass", "grassy", "top"].includes(word));
    if (leftover.length) uninterpreted.push(clause);
  }
  return { applied, uninterpreted };
}

function registryFile(root, registry, id) {
  const { namespace, path: rel } = splitId(id);
  if (!namespace || !rel) return null;
  return path.join(root, "data", namespace, "worldgen", registry, `${rel}.json`);
}

async function locateRegistryFile(roots, registry, id) {
  for (const root of roots) {
    if (!root) continue;
    const candidate = registryFile(root, registry, id);
    if (candidate && (await readBytes(candidate)).ok) {
      return { root, file: candidate, relative: toPosix(path.relative(root, candidate)) };
    }
  }
  return null;
}

function collectTypedRefs(value, refs, context) {
  if (typeof value === "string") {
    if (!/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(value) && !/^#[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(value)) {
      return;
    }
    if (value.startsWith("#")) return;
    const registry = context.registryForKey(context.key, value);
    if (registry) refs.push({ registry, id: value });
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectTypedRefs(item, refs, context);
    return;
  }
  if (value && typeof value === "object") {
    for (const [childKey, child] of Object.entries(value)) {
      collectTypedRefs(child, refs, { ...context, key: childKey });
    }
  }
}

function biomeRegistryForKey(key) {
  if (key === "carvers") return "carver";
  if (key === "features") return "placed_feature";
  return null;
}

function placedFeatureRegistryForKey(key) {
  if (key === "feature") return "feature";
  return null;
}

function configuredFeatureRegistryForKey(key) {
  if (key === "feature" || key === "default") return "placed_feature";
  if (key === "features") return "placed_feature";
  return null;
}

function densityRegistryForKey(key) {
  if (key === "type" || key === "Name" || key === "block") return null;
  if (key === "noise") return "noise";
  if (
    [
      "input",
      "left",
      "right",
      "argument",
      "when_in_range",
      "when_out_of_range",
      "first",
      "second",
      "alpha",
      "coordinate",
      "shift_x",
      "shift_y",
      "shift_z",
    ].includes(key)
  ) {
    return "density_function";
  }
  return null;
}

function noiseSettingsRegistryForKey(key) {
  if (key === "type" || key === "default_fluid" || key === "Name") return null;
  if (key === "material_rule") return "material_rule";
  if (key === "settings") return "noise_settings";
  if (key === "function") return "density_function";
  return "density_function";
}

function materialRuleRegistryForKey(key) {
  if (key === "type" || key === "Name" || key === "block" || key === "biome_is" || key === "result_state") return null;
  if (key === "noise") return "noise";
  if (key === "if_true" || key === "then_run" || key === "sequence" || key === "material_rule") {
    return "material_rule";
  }
  return "material_rule";
}

function worldPresetRegistryForKey(key) {
  if (key === "settings") return "noise_settings";
  if (key === "preset") return "multi_noise_biome_source_parameter_list";
  if (key === "type") return null;
  return null;
}

function registryForFile(registry) {
  if (registry === "biome") return biomeRegistryForKey;
  if (registry === "placed_feature") return placedFeatureRegistryForKey;
  if (registry === "feature" || registry === "configured_feature") return configuredFeatureRegistryForKey;
  if (registry === "density_function") return densityRegistryForKey;
  if (registry === "noise_settings") return noiseSettingsRegistryForKey;
  if (registry === "material_rule" || registry === "material_condition") return materialRuleRegistryForKey;
  if (registry === "world_preset") return worldPresetRegistryForKey;
  if (registry === "carver") return () => null;
  if (registry === "noise") return () => null;
  return () => null;
}

async function collectGraph(roots, seeds) {
  const files = [];
  const seen = new Set();
  const queue = [...seeds];
  const missing = [];
  while (queue.length) {
    const next = queue.shift();
    const stamp = `${next.registry}::${next.id}`;
    if (seen.has(stamp)) continue;
    seen.add(stamp);
    const located = await locateRegistryFile(roots, next.registry, next.id);
    if (!located) {
      missing.push(next.id);
      continue;
    }
    const parsed = await readJsonFile(located.file);
    if (!parsed.ok) {
      return { ok: false, unreadable: located.relative, files, missing };
    }
    files.push({
      registry: next.registry,
      id: next.id,
      sourceRoot: located.root,
      sourceRelative: located.relative,
      json: parsed.value,
    });
    const refs = [];
    collectTypedRefs(parsed.value, refs, {
      key: "",
      registryForKey: registryForFile(next.registry),
    });
    if (next.registry === "biome") {
      for (const step of parsed.value.features || []) {
        for (const item of step || []) {
          if (typeof item === "string" && item.includes(":")) refs.push({ registry: "placed_feature", id: item });
        }
      }
      for (const carver of parsed.value.carvers || []) {
        if (typeof carver === "string" && carver.includes(":")) refs.push({ registry: "carver", id: carver });
      }
    }
    if (next.registry === "placed_feature" && typeof parsed.value.feature === "string") {
      refs.push({ registry: "feature", id: parsed.value.feature });
    }
    for (const ref of refs) queue.push(ref);
  }
  return { ok: true, files, missing };
}

function rewriteIds(value, idMap, key = "") {
  if (typeof value === "string") {
    if (idMap.has(value) && key !== "type" && key !== "Name") {
      return idMap.get(value);
    }
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => rewriteIds(item, idMap, key));
  if (value && typeof value === "object") {
    const out = {};
    for (const [childKey, child] of Object.entries(value)) {
      out[childKey] = rewriteIds(child, idMap, childKey);
    }
    return out;
  }
  return value;
}

function destinationIdFor(file, namespace, biomePath, baseBiome) {
  if (file.registry === "biome" && file.id === baseBiome) return `${namespace}:${biomePath}`;
  if (file.registry === "noise_settings" && file.id === "minecraft:overworld") return `${namespace}:${biomePath}`;
  if (file.registry === "material_rule" && file.id === "minecraft:overworld") return `${namespace}:${biomePath}`;
  if (file.registry === "world_preset" && file.id === "minecraft:normal") return `${namespace}:${biomePath}`;
  return `${namespace}:${splitId(file.id).path}`;
}

function scaleNumber(value, factor) {
  return typeof value === "number" ? Number((value * factor).toFixed(6)) : value;
}

function applyIdeaToJson(registry, json, applied) {
  const copy = JSON.parse(JSON.stringify(json));
  const walk = (node, key = "") => {
    if (Array.isArray(node)) {
      node.forEach((item) => walk(item, key));
      return;
    }
    if (!node || typeof node !== "object") return;
    if (applied.steeper) {
      if (typeof node.y_scale === "number") node.y_scale = scaleNumber(node.y_scale, 1.25);
      if (typeof node.y_factor === "number") node.y_factor = scaleNumber(node.y_factor, 1.2);
      if (Array.isArray(node.amplitudes)) node.amplitudes = node.amplitudes.map((item) => scaleNumber(item, 1.2));
      if (Array.isArray(node.amplitude_modifiers)) {
        node.amplitude_modifiers = node.amplitude_modifiers.map((item) => scaleNumber(item, 1.2));
      }
      if (typeof node.base_amplitude === "number") node.base_amplitude = scaleNumber(node.base_amplitude, 1.2);
    }
    if (applied.closer) {
      if (typeof node.xz_scale === "number") node.xz_scale = scaleNumber(node.xz_scale, 1.35);
      if (typeof node.xz_factor === "number") node.xz_factor = scaleNumber(node.xz_factor, 0.75);
    }
    if (applied.grass && node.result_state) {
      if (typeof node.result_state === "string" && /stone|dirt|grass|podzol|coarse/.test(node.result_state)) {
        node.result_state = "minecraft:grass_block";
      } else if (node.result_state && typeof node.result_state === "object" && node.result_state.Name) {
        if (/stone|dirt|grass|podzol|coarse/.test(node.result_state.Name)) {
          node.result_state.Name = "minecraft:grass_block";
        }
      }
    }
    for (const [childKey, child] of Object.entries(node)) walk(child, childKey);
  };
  walk(copy);
  if (applied.grass && registry === "material_rule") {
    return {
      type: "minecraft:sequence",
      sequence: [
        {
          type: "minecraft:condition",
          if_true: { type: "minecraft:above_preliminary_surface" },
          then_run: {
            type: "minecraft:block",
            result_state: { Name: "minecraft:grass_block" },
          },
        },
        copy,
      ],
    };
  }
  return copy;
}

function destRelative(namespace, registry, idPath) {
  const folder = registry === "feature" ? "feature" : registry;
  return `data/${namespace}/worldgen/${folder}/${idPath}.json`;
}

function packMcmeta(description) {
  return `${JSON.stringify(
    {
      pack: {
        description,
        min_format: [TARGET_PACK_FORMAT.major, TARGET_PACK_FORMAT.minor],
        max_format: [TARGET_PACK_FORMAT.major, TARGET_PACK_FORMAT.minor],
      },
    },
    null,
    2,
  )}\n`;
}

async function readMarkerState(packFolder) {
  const incomplete = await detectIncompleteWrite(packFolder);
  if (!incomplete.incomplete) return { incomplete: false, landed: [], missing: [], journal: null };
  const journalRead = await readText(path.join(packFolder, WRITE_JOURNAL));
  let journal = null;
  if (journalRead.ok) {
    try {
      journal = JSON.parse(journalRead.value);
    } catch {
      journal = null;
    }
  }
  return { incomplete: true, landed: incomplete.landed, missing: incomplete.missing, journal };
}

async function writeMarker(packFolder, landed, missing) {
  await writeFileComplete(
    path.join(packFolder, INCOMPLETE_MARKER),
    `${JSON.stringify({ landed, missing }, null, 2)}\n`,
  );
}

async function clearWriteState(packFolder) {
  await removePath(path.join(packFolder, INCOMPLETE_MARKER));
  await removePath(path.join(packFolder, WRITE_JOURNAL));
  await removePath(path.join(packFolder, WRITE_STAGING_DIR));
  try {
    const files = await walkFiles(packFolder);
    for (const file of files) {
      if (file.endsWith(".worldgen-files-tmp") || file.endsWith(".partial")) {
        await removePath(file);
      }
    }
  } catch {
    // Folder may still be empty.
  }
}

async function recoverIncompleteWrite(packFolder) {
  const state = await readMarkerState(packFolder);
  if (!state.incomplete) return { recovered: false, incomplete: false };
  const staging = path.join(packFolder, WRITE_STAGING_DIR);
  const journal = state.journal;
  const planned = journal?.files || [];
  if (!planned.length) {
    return {
      recovered: false,
      incomplete: true,
      landed: state.landed,
      missing: state.missing,
    };
  }
  const landed = [];
  const missing = [];
  for (const relative of planned) {
    const staged = path.join(staging, relative);
    const dest = path.join(packFolder, relative);
    const stagedRead = await readBytes(staged);
    if (stagedRead.ok) {
      const written = await writeFileComplete(dest, stagedRead.value);
      if (!written.ok) {
        missing.push(relative);
        continue;
      }
      landed.push(relative);
      continue;
    }
    const destRead = await readBytes(dest);
    if (destRead.ok) landed.push(relative);
    else missing.push(relative);
  }
  if (missing.length) {
    await writeMarker(packFolder, landed, missing);
    return { recovered: false, incomplete: true, landed, missing };
  }
  await clearWriteState(packFolder);
  return { recovered: true, incomplete: false, landed, missing: [] };
}

async function previousManifest(packFolder) {
  const read = await readText(path.join(packFolder, PACK_MANIFEST));
  if (!read.ok) return [];
  try {
    const parsed = JSON.parse(read.value);
    return Array.isArray(parsed.files) ? parsed.files : [];
  } catch {
    return [];
  }
}

async function resolveBaseSource({ minecraftVersion, packFolder, baseBiome }) {
  const cachePath = expectedVanillaCachePath(minecraftVersion);
  const destBiome = findBiomeFile(packFolder, baseBiome);
  if (destBiome && (await readBytes(destBiome)).ok) {
    return { root: packFolder, cachePath, from: "pack" };
  }
  if (vanillaCacheLooksPresent(cachePath)) {
    const cacheBiome = findBiomeFile(cachePath, baseBiome);
    if (cacheBiome && (await readBytes(cacheBiome)).ok) {
      return { root: cachePath, cachePath, from: "cache" };
    }
  }
  if (!vanillaCacheLooksPresent(cachePath) && String(baseBiome).startsWith("minecraft:")) {
    return { missingCache: true, cachePath };
  }
  return { notFound: true, cachePath };
}

async function buildPackFiles({
  minecraftVersion,
  packFolder,
  namespace,
  biomePath,
  biomeId,
  baseBiome,
  applied,
  biomeIdea,
}) {
  const source = await resolveBaseSource({ minecraftVersion, packFolder, baseBiome });
  if (source.missingCache) {
    return {
      ok: false,
      failure: writeFailure(
        "permanent",
        "vanilla-cache-missing",
        `Vanilla cache for ${minecraftVersion} is missing. Expected folder: ${source.cachePath}.`,
        { minecraftVersion, packFolder, biomeName: biomeId, path: source.cachePath },
      ),
    };
  }
  if (source.notFound) {
    return {
      ok: false,
      failure: writeFailure(
        "permanent",
        "biome-not-found",
        `Base biome ${baseBiome} was not found in ${packFolder} or the vanilla cache.`,
        { minecraftVersion, packFolder, biomeName: baseBiome },
      ),
    };
  }

  const roots = [source.root];
  if (source.cachePath && source.root !== source.cachePath && vanillaCacheLooksPresent(source.cachePath)) {
    roots.push(source.cachePath);
  }

  const seeds = [{ registry: "biome", id: baseBiome }];
  for (const [registry, idPath] of GENERATION_ROOTS) {
    seeds.push({ registry, id: `minecraft:${idPath}` });
  }
  const basePath = splitId(baseBiome).path;
  seeds.push({ registry: "material_rule", id: `minecraft:overworld/biome_surface/${basePath}` });

  const graph = await collectGraph(roots, seeds);
  if (!graph.ok) {
    return {
      ok: false,
      failure: writeFailure(
        "permanent",
        "unreadable-json",
        `A copied base file cannot be read: ${graph.unreadable}.`,
        { minecraftVersion, packFolder, biomeName: biomeId, path: graph.unreadable },
      ),
    };
  }

  const idMap = new Map();
  for (const file of graph.files) {
    if (file.id === "minecraft:overworld") continue;
    idMap.set(file.id, destinationIdFor(file, namespace, biomePath, baseBiome));
  }
  idMap.set(baseBiome, biomeId);
  const files = new Map();
  files.set("pack.mcmeta", packMcmeta(`Workshop biome pack for ${biomeId}: ${String(biomeIdea || "").trim()}`));

  for (const file of graph.files) {
    let json = rewriteIds(file.json, idMap);
    json = applyIdeaToJson(file.registry, json, applied);
    let idPath = splitId(file.id).path;
    if (file.registry === "biome") idPath = biomePath;
    if (file.registry === "noise_settings" && file.id === "minecraft:overworld") idPath = biomePath;
    if (file.registry === "material_rule" && file.id === "minecraft:overworld") idPath = biomePath;
    if (file.registry === "world_preset" && file.id === "minecraft:normal") {
      idPath = biomePath;
      if (json?.dimensions?.["minecraft:overworld"]?.generator) {
        json.dimensions["minecraft:overworld"].generator.settings = `${namespace}:${biomePath}`;
      }
    }
    if (file.registry === "noise_settings") {
      json.material_rule = `${namespace}:${biomePath}`;
      if (json.noise_router && typeof json.noise_router === "object") {
        for (const [routerKey, routerValue] of Object.entries(json.noise_router)) {
          if (typeof routerValue === "string" && idMap.has(routerValue)) {
            json.noise_router[routerKey] = idMap.get(routerValue);
          }
        }
      }
    }
    const relative = destRelative(namespace, file.registry, idPath);
    files.set(relative, `${JSON.stringify(json, null, 2)}\n`);

    const overlayMinecraft =
      file.id.startsWith("minecraft:") &&
      ["noise_settings", "density_function", "noise", "material_rule", "world_preset"].includes(file.registry);
    if (overlayMinecraft) {
      const overlayMap = new Map();
      for (const copied of graph.files) {
        if (copied.id.startsWith("minecraft:")) overlayMap.set(copied.id, copied.id);
      }
      overlayMap.set(baseBiome, baseBiome);
      let overlay = rewriteIds(file.json, overlayMap);
      overlay = applyIdeaToJson(file.registry, overlay, applied);
      if (file.registry === "noise_settings" && file.id === "minecraft:overworld") {
        overlay.material_rule = "minecraft:overworld";
      }
      if (file.registry === "world_preset" && file.id === "minecraft:normal") {
        if (overlay?.dimensions?.["minecraft:overworld"]?.generator) {
          overlay.dimensions["minecraft:overworld"].generator.settings = "minecraft:overworld";
        }
      }
      files.set(file.sourceRelative.replace(`data/${splitId(file.id).namespace}/`, "data/minecraft/"), `${JSON.stringify(overlay, null, 2)}\n`);
    }
  }

  if (![...files.keys()].some((relative) => relative.includes("/worldgen/density_function/"))) {
    const fallback = {
      type: "minecraft:add",
      left: applied.steeper ? 0.35 : 0.2,
      right: {
        type: "minecraft:noise",
        noise: `${namespace}:${biomePath}`,
        xz_scale: applied.closer ? 1.2 : 0.8,
        y_scale: applied.steeper ? 0.55 : 0.4,
      },
    };
    files.set(`data/${namespace}/worldgen/density_function/${biomePath}.json`, `${JSON.stringify(fallback, null, 2)}\n`);
    files.set(
      `data/${namespace}/worldgen/noise/${biomePath}.json`,
      `${JSON.stringify({ firstOctave: -7, amplitudes: applied.steeper ? [1.2, 1.2, 0.6] : [1.0, 1.0, 0.5] }, null, 2)}\n`,
    );
  }

  if (![...files.keys()].some((relative) => relative.includes("/worldgen/noise_settings/"))) {
    files.set(
      `data/${namespace}/worldgen/noise_settings/${biomePath}.json`,
      `${JSON.stringify(
        {
          default_fluid: "minecraft:water",
          disable_mob_generation: false,
          legacy_random_source: false,
          material_rule: `${namespace}:${biomePath}`,
          noise: { height: 384, min_y: -64 },
          noise_router: {
            final_density: `${namespace}:${biomePath}`,
          },
          sea_level: 63,
          spawn_target: [],
        },
        null,
        2,
      )}\n`,
    );
  }

  if (![...files.keys()].some((relative) => relative.includes("/worldgen/material_rule/"))) {
    files.set(
      `data/${namespace}/worldgen/material_rule/${biomePath}.json`,
      `${JSON.stringify(
        {
          type: "minecraft:sequence",
          sequence: [
            {
              type: "minecraft:condition",
              if_true: { type: "minecraft:above_preliminary_surface" },
              then_run: { type: "minecraft:block", result_state: { Name: "minecraft:grass_block" } },
            },
            { type: "minecraft:block", result_state: { Name: "minecraft:stone" } },
          ],
        },
        null,
        2,
      )}\n`,
    );
  }

  return { ok: true, files, missingFromSource: graph.missing, sourceFrom: source.from };
}

async function stageAndPromote(packFolder, files, telemetry) {
  const staging = path.join(packFolder, WRITE_STAGING_DIR);
  await mkdirp(staging, WRITE_BUDGET_MS);
  const planned = [...files.keys()].sort();
  await writeFileComplete(
    path.join(packFolder, WRITE_JOURNAL),
    `${JSON.stringify({ files: planned, startedAt: new Date().toISOString() }, null, 2)}\n`,
  );
  await writeMarker(packFolder, [], planned);
  const pauseMs = Number(process.env.WORLDGEN_FILES_WRITE_PAUSE_MS || 0);
  if (pauseMs > 0) await sleep(pauseMs);

  const landed = [];
  const missing = [...planned];
  for (const relative of planned) {
    const staged = path.join(staging, relative);
    const written = await writeFileComplete(staged, files.get(relative), WRITE_BUDGET_MS);
    telemetry.retryAttempts += written.attempts || 0;
    if (!written.ok) {
      await writeMarker(packFolder, landed, missing);
      return { ok: false, error: written.error, landed, missing, transient: written.transient };
    }
  }

  for (const relative of planned) {
    const staged = await readBytes(path.join(staging, relative), WRITE_BUDGET_MS);
    if (!staged.ok) {
      missing.splice(0, missing.length, ...planned.filter((item) => !landed.includes(item)));
      await writeMarker(packFolder, landed, missing);
      return { ok: false, error: staged.error, landed, missing, transient: staged.transient };
    }
    const promoted = await writeFileComplete(path.join(packFolder, relative), staged.value, WRITE_BUDGET_MS);
    telemetry.retryAttempts += promoted.attempts || 0;
    if (!promoted.ok) {
      const stillMissing = planned.filter((item) => !landed.includes(item));
      await writeMarker(packFolder, landed, stillMissing);
      return { ok: false, error: promoted.error, landed, missing: stillMissing, transient: promoted.transient };
    }
    landed.push(relative);
    missing.splice(missing.indexOf(relative), 1);
    await writeMarker(packFolder, landed, missing);
    telemetry.filesWritten.push(relative);
  }
  return { ok: true, landed, missing: [] };
}

function guessNotesFor({ baseBiome, chosenBecause, applied, uninterpreted, namespace, biomeId, sourceFrom }) {
  const notes = [];
  if (chosenBecause) notes.push(chosenBecause);
  else notes.push(`This pack copies the whole place from ${baseBiome}.`);
  notes.push(
    `The biome file and the files that make that place were copied into namespace ${namespace} as ${biomeId}.`,
  );
  if (sourceFrom === "cache") {
    notes.push("Those base files were read from the local vanilla cache.");
  } else {
    notes.push("Those base files were read from the destination pack folder.");
  }
  if (applied.steeper) {
    notes.push("The idea asked for steeper or taller hills, so the hill-height density and noise amplitude were raised.");
  }
  if (applied.closer) {
    notes.push("The idea asked for closer or tighter hills, so the horizontal noise scale was shortened and hills sit nearer each other.");
  }
  if (applied.grass) {
    notes.push("The idea asked for grass on top, so the surface material rule now places grass.");
  }
  if (uninterpreted.length) {
    notes.push(`Some wording could not be applied safely: ${uninterpreted.join("; ")}.`);
  }
  notes.push("Guess notes describe the file write. Minecraft remains the truth check for the generated land.");
  return notes;
}

async function ensureDestination(packFolder, minecraftVersion) {
  const resolved = path.resolve(packFolder);
  if (isVanillaCacheFolder(resolved, minecraftVersion) || resolved === path.resolve(expectedVanillaCachePath(minecraftVersion))) {
    return writeFailure(
      "permanent",
      "destination-read-only",
      `The vanilla cache at ${packFolder} is read-only and cannot be a write destination.`,
      { minecraftVersion, packFolder, path: packFolder },
    );
  }
  const parent = path.dirname(resolved);
  const parentStat = await statPath(parent);
  if (!parentStat.ok) {
    return writeFailure(
      "permanent",
      "pack-folder-missing",
      `Pack folder parent cannot be used: ${parent}.`,
      { minecraftVersion, packFolder, path: parent },
    );
  }
  const destStat = await statPath(resolved);
  if (!destStat.ok) {
    const made = await mkdirp(resolved, WRITE_BUDGET_MS);
    if (!made.ok) return ioWriteFailure(made.error, { minecraftVersion, packFolder, path: packFolder });
  } else if (!destStat.value.isDirectory()) {
    return writeFailure(
      "permanent",
      "pack-folder-missing",
      `Pack folder is not a directory: ${packFolder}.`,
      { minecraftVersion, packFolder, path: packFolder },
    );
  }
  try {
    await fs.access(resolved, fsSync.constants.W_OK);
  } catch (error) {
    return ioWriteFailure(error, { minecraftVersion, packFolder, path: packFolder });
  }
  return { ok: true, resolved };
}

export async function writeBiomePack(input = {}) {
  const payload = input && typeof input === "object" ? input : {};
  const started = Date.now();
  const minecraftVersion = payload.minecraftVersion ?? null;
  const packFolder = payload.packFolder ?? null;
  const biomeIdea = payload.biomeIdea ?? "";
  const requestedName = payload.biomeName ?? null;
  const requestedNamespace = payload.namespace ?? null;
  const requestedBase = payload.baseBiome ?? null;
  const telemetry = {
    operation: "writeBiomePack",
    start: new Date(started).toISOString(),
    minecraftVersion,
    packFolder,
    biomeName: requestedName,
    filesWritten: [],
    guessNoteCount: 0,
    uninterpretedPhrases: [],
    retryAttempts: 0,
  };

  const finish = (result) => {
    telemetry.end = new Date().toISOString();
    telemetry.durationMs = Date.now() - started;
    telemetry.guessNoteCount = (result.guessNotes || []).length;
    telemetry.uninterpretedPhrases = result.uninterpretedPhrases || [];
    telemetry.biomeName = result.biomeName;
    recordTelemetry(telemetry);
    if (result.ok) {
      emitEvent("pack-written", {
        minecraftVersion,
        packFolder,
        biomeName: result.biomeName,
        fileCount: (result.files || []).length,
      });
    } else {
      emitEvent("pack-write-failed", {
        minecraftVersion,
        packFolder,
        biomeName: result.biomeName,
        failureCode: result.failure?.code || null,
        missingReferences: result.missingReferences || [],
      });
    }
    return result;
  };

  beginCustomerWork();
  try {
    if (!minecraftVersion || !expectedPackFormat(minecraftVersion)) {
      return finish(
        writeFailure(
          "permanent",
          "version-mismatch",
          `Minecraft version ${minecraftVersion || "(missing)"} is not the targeted 26.4.1 pack format.`,
          echo(minecraftVersion, packFolder, requestedName),
        ),
      );
    }
    if (!packFolder) {
      return finish(
        writeFailure(
          "permanent",
          "pack-folder-missing",
          "packFolder is required and no default pack is substituted.",
          echo(minecraftVersion, packFolder, requestedName),
        ),
      );
    }
    if (!String(biomeIdea || "").trim()) {
      return finish(
        writeFailure(
          "permanent",
          "idea-empty",
          "A Biome Idea is required and cannot be empty.",
          echo(minecraftVersion, packFolder, requestedName),
        ),
      );
    }

    const resolvedDestination = path.resolve(packFolder);
    if (
      isVanillaCacheFolder(resolvedDestination, minecraftVersion) ||
      resolvedDestination === path.resolve(expectedVanillaCachePath(minecraftVersion))
    ) {
      return finish(
        writeFailure(
          "permanent",
          "destination-read-only",
          `The vanilla cache at ${packFolder} is read-only and cannot be a write destination.`,
          { minecraftVersion, packFolder, path: packFolder },
        ),
      );
    }

    const lock = await acquirePackWrite(resolvedDestination);
    try {
    const dest = await ensureDestination(packFolder, minecraftVersion);
    if (dest.failure) return finish(dest);

      const recovered = await recoverIncompleteWrite(dest.resolved);
      if (recovered.incomplete) {
        await clearWriteState(dest.resolved);
      }

      const interpreted = interpretIdea(biomeIdea);
      let baseBiome = requestedBase ? normalizeId(requestedBase) : null;
      let chosenBecause = "";
      if (!baseBiome) {
        if (interpreted.applied.hills) {
          baseBiome = "minecraft:windswept_hills";
          chosenBecause = "No base biome was named, and the idea mentions hills, so windswept hills were copied as the starting place.";
        } else {
          baseBiome = "minecraft:plains";
          chosenBecause = "No base biome was named, and the idea does not mention hills, so plains were copied as the starting place.";
        }
      }

      const namespace = String(requestedNamespace || (requestedName && String(requestedName).includes(":") ? splitId(requestedName).namespace : DEFAULT_NAMESPACE)).trim() || DEFAULT_NAMESPACE;
      const biomePath = requestedName
        ? splitId(normalizeId(requestedName, namespace)).path
        : slugFromIdea(biomeIdea, baseBiome);
      const biomeId = `${namespace}:${biomePath}`;

      const built = await buildPackFiles({
        minecraftVersion,
        packFolder: dest.resolved,
        namespace,
        biomePath,
        biomeId,
        baseBiome,
        applied: interpreted.applied,
        biomeIdea,
      });
      if (!built.ok) {
        built.failure.waitedBecause = lock.waitedBecause;
        return finish(built.failure);
      }

      const previous = await previousManifest(dest.resolved);
      const promoted = await stageAndPromote(dest.resolved, built.files, telemetry);
      if (!promoted.ok) {
        const failure = promoted.transient
          ? ioWriteFailure(promoted.error, {
              ...echo(minecraftVersion, packFolder, biomeId),
              filesLanded: promoted.landed,
              filesMissing: promoted.missing,
            })
          : writeFailure(
              "permanent",
              "write-incomplete",
              `The write did not finish. Files that landed: ${promoted.landed.join(", ") || "none"}. Files that did not: ${promoted.missing.join(", ") || "unnamed remainder"}.`,
              {
                ...echo(minecraftVersion, packFolder, biomeId),
                filesLanded: promoted.landed,
                filesMissing: promoted.missing,
              },
            );
        failure.filesLanded = promoted.landed;
        failure.filesMissing = promoted.missing;
        failure.waitedBecause = lock.waitedBecause;
        failure.namespace = namespace;
        failure.biomeName = biomeId;
        return finish(failure);
      }

      const keep = new Set(built.files.keys());
      for (const relative of previous) {
        if (!keep.has(relative)) {
          await removePath(path.join(dest.resolved, relative));
        }
      }
      await writeFileComplete(
        path.join(dest.resolved, PACK_MANIFEST),
        `${JSON.stringify({ files: [...keep], biomeName: biomeId, namespace }, null, 2)}\n`,
      );
      await clearWriteState(dest.resolved);

      const inspection = await inspectPack(minecraftVersion, dest.resolved, {
        biomeName: biomeId,
        skipWriteWait: true,
      });
      const explanation = await explainBiomePack(minecraftVersion, dest.resolved, biomeId, { skipWriteWait: true });
      const missing = [
        ...new Set([...(inspection.missingReferences || []), ...(explanation.missingReferences || [])]),
      ];
      const files = (inspection.files || []).map((file) => ({
        path: file.path,
        kind: file.kind,
        role: file.role,
      }));
      const guessNotes = guessNotesFor({
        baseBiome,
        chosenBecause,
        applied: interpreted.applied,
        uninterpreted: interpreted.uninterpreted,
        namespace,
        biomeId,
        sourceFrom: built.sourceFrom,
      });

      if (missing.length || inspection.loadable !== true || explanation.loadable !== true) {
        const code = missing.some((id) => /feature/.test(id)) ? "missing-feature" : "missing-reference";
        const result = writeFailure(
          "permanent",
          missing.length ? code : inspection.failure?.code || "missing-reference",
          missing.length
            ? `The written pack is missing referenced ids: ${missing.join(", ")}.`
            : inspection.failure?.message || "The written pack is not loadable.",
          {
            ...echo(minecraftVersion, packFolder, biomeId),
            missingReferences: missing,
            namespace,
            files,
            guessNotes,
            uninterpretedPhrases: interpreted.uninterpreted,
            waitedBecause: lock.waitedBecause,
          },
        );
        result.files = files;
        result.guessNotes = guessNotes;
        result.uninterpretedPhrases = interpreted.uninterpreted;
        result.namespace = namespace;
        result.waitedBecause = lock.waitedBecause;
        result.missingReferences = missing;
        return finish(result);
      }

      return finish({
        ok: true,
        packFolder,
        biomeName: biomeId,
        namespace,
        files,
        guessNotes,
        uninterpretedPhrases: interpreted.uninterpreted,
        missingReferences: [],
        packContentHash: inspection.packContentHash,
        waitedBecause: lock.waitedBecause,
        filesLanded: [...keep],
        filesMissing: [],
        minecraftVersion,
        failure: null,
      });
    } finally {
      if (!lock.released) lock.finish();
    }
  } catch (error) {
    return finish(ioWriteFailure(error, echo(minecraftVersion, packFolder, requestedName)));
  } finally {
    endCustomerWork();
  }
}

export { sandboxPackFolder, interpretIdea, slugFromIdea };
