import {
  expectedPackFormat,
  expectedVanillaCachePath,
  hashPack,
  humanLabel,
  isEditorDropping,
  looksLikeVanillaCache,
  namespacedId,
  path,
  readBytes,
  readDir,
  readText,
  sha256Hex,
  toPosix,
  vanillaCacheLooksPresent,
  walkFiles,
} from "./runtime.js";

const KIND_BY_FOLDER = {
  biome: "biome",
  noise_settings: "noise_settings",
  density_function: "density_function",
  noise: "noise",
  material_rule: "material_rule",
  material_condition: "material_rule",
  placed_feature: "placed_feature",
  configured_feature: "configured_feature",
  feature: "configured_feature",
  dimension: "dimension",
  dimension_type: "dimension",
  world_preset: "biome_source",
  multi_noise_biome_source_parameter_list: "biome_source",
  carver: "other",
};

const ROLE_BY_KIND = {
  biome: "colors",
  noise_settings: "hills",
  density_function: "geometry",
  noise: "hills",
  material_rule: "surface",
  placed_feature: "features",
  configured_feature: "features",
  dimension: "placement",
  biome_source: "placement",
  other: "other",
};

const WORLDGEN_REGISTRIES = [
  ["worldgen/biome", "biome"],
  ["worldgen/placed_feature", "placed_feature"],
  ["worldgen/feature", "configured_feature"],
  ["worldgen/configured_feature", "configured_feature"],
  ["worldgen/density_function", "density_function"],
  ["worldgen/noise", "noise"],
  ["worldgen/noise_settings", "noise_settings"],
  ["worldgen/material_rule", "material_rule"],
  ["worldgen/material_condition", "material_rule"],
  ["worldgen/carver", "carver"],
  ["worldgen/world_preset", "world_preset"],
  ["dimension", "dimension"],
  ["dimension_type", "dimension_type"],
];

export function classifyFile(relativePath) {
  const posix = relativePath.replaceAll("\\", "/");
  if (posix === "pack.mcmeta") return { kind: "other", role: "other" };
  const parts = posix.split("/");
  const worldgenIndex = parts.indexOf("worldgen");
  if (worldgenIndex >= 0 && parts[worldgenIndex + 1]) {
    const folder = parts[worldgenIndex + 1];
    const kind = KIND_BY_FOLDER[folder] || "other";
    let role = ROLE_BY_KIND[kind] || "other";
    if (folder === "carver") role = "carvers";
    if (folder === "biome") role = "colors";
    if (posix.includes("/density_function/") && posix.includes("final_density")) role = "geometry";
    if (posix.includes("/noise_settings/")) role = "hills";
    return { kind, role };
  }
  if (parts.includes("dimension") || parts.includes("dimension_type")) {
    return { kind: "dimension", role: "placement" };
  }
  return { kind: "other", role: "other" };
}

export function explainSentence(file) {
  const role = file.role;
  const kind = file.kind;
  if (role === "geometry") return `${file.path} computes the 3D block geometry of the land.`;
  if (role === "hills") return `${file.path} shapes hills, valleys, and terrain height.`;
  if (role === "surface") return `${file.path} chooses the surface blocks on the land.`;
  if (role === "features") return `${file.path} places vegetation, ores, or other features.`;
  if (role === "colors") return `${file.path} sets biome colors, weather, and the place definition.`;
  if (role === "placement") return `${file.path} decides where this biome appears in the world.`;
  if (role === "carvers") return `${file.path} carves caves and canyons through the land.`;
  if (role === "weather") return `${file.path} sets weather for this biome.`;
  if (role === "spawns") return `${file.path} sets which creatures spawn here.`;
  return `${file.path} is a ${kind} file that contributes to this pack.`;
}

export function parsePackFormat(mcmeta) {
  const pack = mcmeta?.pack || {};
  const fromValue = (value) => {
    if (typeof value === "number") return { major: value, minor: 0 };
    if (Array.isArray(value) && value.length) {
      return { major: Number(value[0]), minor: Number(value[1] || 0) };
    }
    return null;
  };
  const min = fromValue(pack.min_format) || fromValue(pack.pack_format);
  const max = fromValue(pack.max_format) || fromValue(pack.pack_format) || min;
  const supported = pack.supported_formats;
  if (!min && supported) {
    if (Array.isArray(supported)) {
      return {
        min: { major: Number(supported[0]), minor: 0 },
        max: { major: Number(supported[1] ?? supported[0]), minor: 0 },
        packFormat: { major: Number(pack.pack_format ?? supported[0]), minor: 0 },
      };
    }
    if (typeof supported === "object") {
      return {
        min: { major: Number(supported.min_inclusive), minor: 0 },
        max: { major: Number(supported.max_inclusive), minor: 0 },
        packFormat: { major: Number(pack.pack_format ?? supported.min_inclusive), minor: 0 },
      };
    }
  }
  const packFormat = fromValue(pack.pack_format) || max || min;
  return { min, max, packFormat };
}

export function formatContains(range, expected) {
  if (!range?.min || !range?.max || !expected) return false;
  const toNumber = (fmt) => fmt.major + fmt.minor / 1000;
  const value = toNumber(expected);
  return value >= toNumber(range.min) && value <= toNumber(range.max);
}

export async function readJsonFile(filePath) {
  const text = await readText(filePath);
  if (!text.ok) return { ok: false, error: text.error, transient: text.transient, attempts: text.attempts };
  try {
    return { ok: true, value: JSON.parse(text.value), text: text.value, attempts: text.attempts };
  } catch (error) {
    return { ok: false, error, unreadableJson: true, attempts: text.attempts };
  }
}

export async function listNamespaces(packFolder) {
  const dataDir = path.join(packFolder, "data");
  const listed = await readDir(dataDir);
  if (!listed.ok) return [];
  return listed.value.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
}

export async function listBiomeEntries(packFolder, { vanillaCache = false } = {}) {
  const namespaces = await listNamespaces(packFolder);
  const biomes = [];
  for (const namespace of namespaces) {
    const biomeRoot = path.join(packFolder, "data", namespace, "worldgen", "biome");
    let files = [];
    try {
      files = (await walkFiles(biomeRoot)).filter((file) => file.endsWith(".json"));
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    for (const file of files) {
      const name = namespacedId(namespace, file, biomeRoot);
      biomes.push({
        name,
        label: humanLabel(name),
        source: vanillaCache || namespace === "minecraft" ? "vanilla" : "pack",
        path: toPosix(path.relative(packFolder, file)),
      });
    }
  }
  biomes.sort((a, b) => a.name.localeCompare(b.name));
  return biomes;
}

export function findBiomeFile(packFolder, biomeName) {
  const [namespace, ...rest] = String(biomeName).split(":");
  const biomePath = rest.join(":");
  if (!namespace || !biomePath) return null;
  return path.join(packFolder, "data", namespace, "worldgen", "biome", `${biomePath}.json`);
}

function registryFileCandidates(root, id) {
  const [namespace, ...rest] = id.split(":");
  const rel = rest.join(":");
  if (!namespace || !rel) return [];
  return WORLDGEN_REGISTRIES.map(([folder]) => path.join(root, "data", namespace, folder, `${rel}.json`));
}

export async function idExists(id, packFolder, cachePath) {
  if (!id) return false;
  if (id.startsWith("#")) {
    if (!id.includes(":")) return true;
    const tag = id.slice(1);
    const [namespace, ...rest] = tag.split(":");
    const rel = rest.join(":");
    const tagCandidates = [
      path.join(packFolder, "data", namespace, "tags", "worldgen", "biome", `${rel}.json`),
      path.join(packFolder, "data", namespace, "tags", "worldgen", `${rel}.json`),
    ];
    if (cachePath) {
      tagCandidates.push(path.join(cachePath, "data", namespace, "tags", "worldgen", "biome", `${rel}.json`));
    }
    for (const candidate of tagCandidates) {
      const bytes = await readBytes(candidate);
      if (bytes.ok) return true;
    }
    return false;
  }
  for (const candidate of registryFileCandidates(packFolder, id)) {
    const bytes = await readBytes(candidate);
    if (bytes.ok) return true;
  }
  if (cachePath && cachePath !== packFolder) {
    for (const candidate of registryFileCandidates(cachePath, id)) {
      const bytes = await readBytes(candidate);
      if (bytes.ok) return true;
    }
  }
  return false;
}

const BLOCKISH_KEYS = new Set([
  "result_state",
  "block",
  "blocks",
  "Name",
  "default_fluid",
  "fluid",
]);

export function collectWorldgenIds(value, found = new Set(), key = "") {
  if (typeof value === "string") {
    const isTag = /^#[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(value);
    const isId = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(value);
    if (isTag || isId) {
      if (!BLOCKISH_KEYS.has(key) && !value.startsWith("minecraft:block") && key !== "type") {
        found.add(value);
      }
    }
    return found;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectWorldgenIds(item, found, key);
    return found;
  }
  if (value && typeof value === "object") {
    for (const [childKey, child] of Object.entries(value)) {
      collectWorldgenIds(child, found, childKey);
    }
  }
  return found;
}

async function registryFilePresent(id, root) {
  if (!root) return false;
  return idExists(id, root, null);
}

export async function resolveMissingReferences(ids, packFolder, cachePath) {
  const missing = [];
  let neededCache = false;
  for (const id of ids) {
    if (await registryFilePresent(id, packFolder)) continue;
    const custom = !(id.startsWith("minecraft:") || id.startsWith("#minecraft:"));
    if (custom) {
      missing.push(id);
      continue;
    }
    if (cachePath && vanillaCacheLooksPresent(cachePath)) {
      if (await registryFilePresent(id, cachePath)) continue;
      // Vanilla ids that are not worldgen registry files (blocks, items, types) are ignored.
      continue;
    }
    // Cache is absent. Only treat the id as a vanilla worldgen dependency when the
    // path looks like a worldgen registry entry rather than a block or type.
    const looksWorldgen =
      id.includes("/") ||
      id.includes(":") &&
        /:(overworld|nether|cave|canyon|ore_|trees_|lake_|patch_|flower_|spring_|freeze_|monster_|amethyst_|disk_|underwater_|fancy_|oak_|spruce_)/.test(
          id,
        );
    if (looksWorldgen) {
      neededCache = true;
      missing.push(id);
    }
  }
  return { missing: [...new Set(missing)].sort(), neededCache };
}

export async function inventoryPackFiles(packFolder) {
  const files = [];
  const all = await walkFiles(packFolder);
  for (const full of all) {
    const relative = toPosix(path.relative(packFolder, full));
    if (isEditorDropping(relative)) continue;
    if (relative.includes("/.") || relative.startsWith(".")) continue;
    const bytes = await readBytes(full);
    if (!bytes.ok) {
      const error = bytes.error || new Error(`unreadable ${relative}`);
      error.path = relative;
      throw error;
    }
    const classified = classifyFile(relative);
    files.push({
      path: relative,
      kind: classified.kind,
      role: classified.role,
      byteLength: bytes.value.length,
      sha256: sha256Hex(bytes.value),
    });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

export async function detectIncompleteWrite(packFolder) {
  const marker = path.join(packFolder, ".worldgen-files-write-incomplete");
  const markerRead = await readBytes(marker);
  if (markerRead.ok) {
    let landed = [];
    let missing = [];
    try {
      const parsed = JSON.parse(markerRead.value.toString("utf8"));
      landed = parsed.landed || parsed.filesLanded || [];
      missing = parsed.missing || parsed.filesMissing || [];
    } catch {
      // Marker presence alone is enough.
    }
    return { incomplete: true, landed, missing };
  }
  try {
    const files = await walkFiles(packFolder);
    const temps = files
      .map((file) => toPosix(path.relative(packFolder, file)))
      .filter((relative) => relative.endsWith(".worldgen-files-tmp") || relative.endsWith(".partial"));
    if (temps.length) return { incomplete: true, landed: [], missing: temps };
  } catch {
    return { incomplete: false, landed: [], missing: [] };
  }
  return { incomplete: false, landed: [], missing: [] };
}

export async function detectLoader(packFolder) {
  const loaders = [
    ["fabric.mod.json", "fabric"],
    ["quilt.mod.json", "quilt"],
    ["META-INF/mods.toml", "forge"],
    ["META-INF/neoforge.mods.toml", "neoforge"],
  ];
  for (const [relative, name] of loaders) {
    const bytes = await readBytes(path.join(packFolder, relative));
    if (bytes.ok) return name;
  }
  return null;
}

export function pickNamespace(biomes, namespaces) {
  const custom = biomes.filter((biome) => biome.source === "pack");
  if (custom.length) return custom[0].name.split(":")[0];
  if (namespaces.includes("workshop")) return "workshop";
  if (namespaces.find((name) => name !== "minecraft")) {
    return namespaces.find((name) => name !== "minecraft");
  }
  return namespaces[0] || "workshop";
}

export function suggestedWorldDatapackName(namespace, biomes) {
  const custom = biomes.filter((biome) => biome.source === "pack");
  if (custom.length === 1) {
    const biomePath = custom[0].name.split(":")[1].replaceAll("/", "_");
    return `${namespace}-${biomePath}`;
  }
  if (namespace === "workshop") return "workshop-pack";
  return `${namespace}-pack`;
}

export function colorValue(value) {
  if (value == null) return null;
  if (typeof value === "string") return value;
  if (typeof value === "number") return `#${value.toString(16).padStart(6, "0")}`;
  return String(value);
}

export async function loadClimate(cachePath, biomeName) {
  if (!cachePath) return null;
  const report = path.join(cachePath, "reports", "reports", "biome_parameters", "minecraft", "overworld.json");
  const parsed = await readJsonFile(report);
  if (!parsed.ok) return null;
  const matches = (parsed.value.biomes || []).filter((entry) => entry.biome === biomeName);
  if (!matches.length) return null;
  const merge = (key) => {
    const values = matches.map((entry) => entry.parameters?.[key]).filter((value) => value != null);
    const unique = [];
    const seen = new Set();
    for (const value of values) {
      const stamp = JSON.stringify(value);
      if (seen.has(stamp)) continue;
      seen.add(stamp);
      unique.push(value);
    }
    return unique.length === 1 ? unique[0] : unique;
  };
  return {
    temperature: merge("temperature"),
    humidity: merge("humidity"),
    continentalness: merge("continentalness"),
    erosion: merge("erosion"),
    depth: merge("depth"),
    weirdness: merge("weirdness"),
  };
}

export async function collectContributingFiles(packFolder, biomeName, cachePath) {
  const files = [];
  const seen = new Set();
  const add = async (root, relative, roleHint) => {
    const key = `${root}::${relative}`;
    if (seen.has(key)) return null;
    const full = path.join(root, relative);
    const parsed = relative.endsWith(".json") || relative.endsWith(".mcmeta")
      ? await readJsonFile(full)
      : { ok: false };
    if (!parsed.ok && !(await readBytes(full)).ok) return null;
    seen.add(key);
    const classified = classifyFile(relative);
    const ref = {
      path: relative,
      kind: classified.kind,
      role: roleHint || classified.role,
      root,
    };
    files.push(ref);
    return parsed.ok ? parsed.value : null;
  };

  const biomeFile = findBiomeFile(packFolder, biomeName);
  if (!biomeFile) return { files, biome: null, missingSideFiles: ["biome-name"] };
  const biomeRelative = toPosix(path.relative(packFolder, biomeFile));
  const biome = await add(packFolder, biomeRelative, "colors");
  const missingSideFiles = [];
  if (!biome) return { files, biome: null, missingSideFiles: [biomeRelative] };

  const ids = [...collectWorldgenIds(biome)];
  const featureIds = [];
  for (const step of biome.features || []) {
    for (const item of step || []) {
      if (typeof item === "string") featureIds.push(item);
    }
  }
  for (const carver of biome.carvers || []) {
    if (typeof carver === "string") featureIds.push(carver);
  }

  const resolveRoot = async (id) => {
    const [namespace, ...rest] = id.replace(/^#/, "").split(":");
    const rel = rest.join(":");
    const folders = [
      "worldgen/placed_feature",
      "worldgen/feature",
      "worldgen/configured_feature",
      "worldgen/carver",
      "worldgen/density_function",
      "worldgen/noise_settings",
      "worldgen/material_rule",
      "worldgen/noise",
    ];
    for (const folder of folders) {
      const relative = `data/${namespace}/${folder}/${rel}.json`;
      if ((await readBytes(path.join(packFolder, relative))).ok) return { root: packFolder, relative };
      if (cachePath && (await readBytes(path.join(cachePath, relative))).ok) {
        return { root: cachePath, relative };
      }
    }
    return null;
  };

  for (const id of [...new Set([...ids, ...featureIds])]) {
    if (id.startsWith("#")) continue;
    const located = await resolveRoot(id);
    if (!located) {
      missingSideFiles.push(id);
      continue;
    }
    const json = await add(located.root, located.relative);
    if (json) {
      for (const nested of collectWorldgenIds(json)) {
        if (nested.startsWith("#") || nested === id) continue;
        const nestedLocated = await resolveRoot(nested);
        if (nestedLocated) await add(nestedLocated.root, nestedLocated.relative);
      }
    }
  }

  const generationRoots = [packFolder];
  if (cachePath && cachePath !== packFolder) generationRoots.push(cachePath);
  const generationFiles = [
    ["data/minecraft/worldgen/noise_settings/overworld.json", "hills"],
    ["data/minecraft/worldgen/density_function/overworld/final_density.json", "geometry"],
    ["data/minecraft/worldgen/density_function/overworld/sloped_cheese.json", "geometry"],
    ["data/minecraft/worldgen/material_rule/overworld.json", "surface"],
    ["data/minecraft/worldgen/world_preset/normal.json", "placement"],
    ["data/minecraft/worldgen/multi_noise_biome_source_parameter_list/overworld.json", "placement"],
  ];
  const biomePath = biomeName.split(":")[1];
  const namespace = biomeName.split(":")[0];
  generationFiles.push(
    [`data/minecraft/worldgen/material_rule/overworld/biome_surface/${biomePath}.json`, "surface"],
    [`data/${namespace}/worldgen/noise_settings/${biomePath}.json`, "hills"],
    [`data/${namespace}/worldgen/density_function/${biomePath}.json`, "geometry"],
    [`data/${namespace}/worldgen/material_rule/${biomePath}.json`, "surface"],
  );

  for (const root of generationRoots) {
    for (const [relative, role] of generationFiles) {
      if ((await readBytes(path.join(root, relative))).ok) await add(root, relative, role);
    }
  }

  return { files, biome, missingSideFiles };
}

export function buildWholePlace({ biomeName, biome, climate, contributing, missingSideFiles }) {
  const label = humanLabel(biomeName);
  const effects = biome?.effects || {};
  const attributes = biome?.attributes || {};
  const featureNames = [];
  for (const step of biome?.features || []) {
    for (const item of step || []) {
      if (typeof item === "string") featureNames.push(item.split(":")[1] || item);
    }
  }
  const vegetation = featureNames.filter((name) =>
    /tree|flower|grass|bush|mushroom|cane|bamboo|vine|moss|lily/.test(name),
  );
  const spawnMap =
    attributes["minecraft:gameplay/natural_mob_spawns"]?.argument?.spawns_by_category ||
    biome?.spawners ||
    biome?.spawns_by_category ||
    {};
  const spawnBits = Object.entries(spawnMap).map(([category, list]) => {
    const names = (list || []).map((entry) => (entry.type || "").split(":")[1]).filter(Boolean);
    return `${category}: ${names.slice(0, 6).join(", ") || "none"}`;
  });
  const densityFiles = contributing.filter((file) => file.kind === "density_function" || file.role === "geometry");
  const noiseFiles = contributing.filter((file) => file.kind === "noise_settings" || file.kind === "noise");
  const surfaceFiles = contributing.filter((file) => file.role === "surface");
  const weather = biome?.has_precipitation
    ? biome.temperature < 0.15
      ? "Precipitation falls here, and the cold air turns it to snow."
      : "Rain falls here when the sky is wet."
    : "This place stays dry; precipitation does not fall.";
  const grass = colorValue(effects.grass_color) || "the climate tint";
  const foliage = colorValue(effects.foliage_color) || "the climate tint";
  const water = colorValue(effects.water_color) || "the default water color";
  const sky = colorValue(attributes["minecraft:visual/sky_color"] || effects.sky_color) || "the default sky color";
  const fog = colorValue(effects.fog_color) || "the default fog color";

  return {
    hillsAndValleys: `${label} is a generated place of hills and valleys. Terrain height comes from the noise settings and density functions that shape this land.`,
    colors: `Grass is ${grass}, foliage is ${foliage}, water is ${water}, sky is ${sky}, and fog is ${fog}.`,
    weather,
    surface: surfaceFiles.length
      ? `Surface blocks come from ${surfaceFiles.map((file) => file.path).join(", ")}.`
      : "Surface blocks follow the material rules for this dimension.",
    vegetation: vegetation.length
      ? `Vegetation includes ${vegetation.slice(0, 8).join(", ")}.`
      : "This biome lists little or no vegetation.",
    features: featureNames.length
      ? `Placed features include ${featureNames.slice(0, 12).join(", ")}.`
      : "No placed features are listed.",
    carvers: (biome?.carvers || []).length
      ? `Carvers include ${(biome.carvers || []).join(", ")}.`
      : "No carvers are listed.",
    spawnSettings: spawnBits.length ? spawnBits.join("; ") : "Spawn settings are empty or stored in attributes.",
    geometry: densityFiles.length
      ? `3D block geometry comes from ${densityFiles.map((file) => file.path).join(", ")}. final_density decides solid versus air.`
      : "3D geometry follows the dimension density functions.",
    placement: climate
      ? `Climate placement uses temperature ${JSON.stringify(climate.temperature)}, humidity ${JSON.stringify(climate.humidity)}, continentalness ${JSON.stringify(climate.continentalness)}, erosion ${JSON.stringify(climate.erosion)}, depth ${JSON.stringify(climate.depth)}, and weirdness ${JSON.stringify(climate.weirdness)}.`
      : `Placement follows the biome source for ${biomeName}.`,
    generation: noiseFiles.length
      ? `Generation uses ${noiseFiles.map((file) => file.path).join(", ")} together with the biome file.`
      : "Generation uses the vanilla noise settings unless this pack overrides them.",
    missingSideFiles,
  };
}

export function describedBiomeKeys() {
  return new Set([
    "attributes",
    "carvers",
    "downfall",
    "effects",
    "features",
    "has_precipitation",
    "temperature",
    "temperature_modifier",
    "spawners",
    "spawns_by_category",
    "spawn_costs",
    "creature_spawn_probability",
  ]);
}

export function cachePathFor(minecraftVersion) {
  return expectedVanillaCachePath(minecraftVersion);
}

export function isVanillaCacheFolder(packFolder, minecraftVersion) {
  if (!packFolder) return false;
  const resolved = path.resolve(packFolder);
  if (resolved === path.resolve(expectedVanillaCachePath(minecraftVersion))) return true;
  return looksLikeVanillaCache(resolved);
}

export { expectedPackFormat, hashPack };
