import { failResult, okResult } from "./result.js";
import {
  AIR,
  AXIS_ORDER,
  FORMAT_VERSION,
  beginCustomerOp,
  fs,
  fsSync,
  inColumn,
  inRegion,
  isDecimalSeed,
  path,
  sha256Prefixed,
  volumeIndex,
  withIoRetry,
} from "./runtime.js";

const REGION_KEYS = ["originX", "originY", "originZ", "sizeX", "sizeY", "sizeZ"];

export function normalizeRegion(region) {
  if (!region || typeof region !== "object") return null;
  const normalized = {};
  for (const key of REGION_KEYS) {
    const value = Number(region[key]);
    if (!Number.isInteger(value)) return null;
    normalized[key] = value;
  }
  if (normalized.sizeX <= 0 || normalized.sizeY <= 0 || normalized.sizeZ <= 0) return null;
  return normalized;
}

export function unwrapVolume(input) {
  if (!input) return null;
  if (input.volume && (input.ok === true || input.palette == null)) return input.volume;
  return input;
}

function asIndexArray(indices, expectedLength) {
  if (!indices) return null;
  const array = ArrayBuffer.isView(indices) ? Array.from(indices) : Array.isArray(indices) ? indices : null;
  if (!array || array.length !== expectedLength) return null;
  for (const value of array) {
    if (!Number.isInteger(value) || value < 0) return null;
  }
  return array;
}

export function validateVolume(input, extras = {}) {
  const volume = unwrapVolume(input);
  if (!volume || typeof volume !== "object") {
    return failResult("permanent", "invalid-volume", "The Block Volume is missing or malformed.", extras);
  }
  const region = normalizeRegion(volume.region);
  if (!region) {
    return failResult("permanent", "invalid-volume", "The Block Volume is missing a complete region.", {
      ...extras,
      packFolder: volume.packFolder,
      seed: volume.seed,
    });
  }
  if (!isDecimalSeed(volume.seed)) {
    return failResult("permanent", "invalid-volume", "The Block Volume seed must be a decimal string.", {
      ...extras,
      packFolder: volume.packFolder,
      region,
    });
  }
  if (!volume.packContentHash || typeof volume.packContentHash !== "string") {
    return failResult("permanent", "invalid-volume", "The Block Volume is missing packContentHash.", {
      ...extras,
      packFolder: volume.packFolder,
      seed: volume.seed,
      region,
    });
  }
  if (!volume.generationDepth) {
    return failResult("permanent", "invalid-volume", "The Block Volume is missing generationDepth.", {
      ...extras,
      packFolder: volume.packFolder,
      seed: volume.seed,
      region,
    });
  }
  if (!Array.isArray(volume.palette) || volume.palette.length === 0) {
    return failResult("permanent", "invalid-volume", "The Block Volume is missing a palette.", {
      ...extras,
      packFolder: volume.packFolder,
      seed: volume.seed,
      region,
    });
  }
  const expected = region.sizeX * region.sizeY * region.sizeZ;
  const indices = asIndexArray(volume.indices, expected);
  if (!indices) {
    return failResult("permanent", "invalid-volume", "The Block Volume indices do not cover the region.", {
      ...extras,
      packFolder: volume.packFolder,
      seed: volume.seed,
      region,
    });
  }
  for (const index of indices) {
    if (index >= volume.palette.length) {
      return failResult("permanent", "invalid-volume", "The Block Volume has an index outside the palette.", {
        ...extras,
        packFolder: volume.packFolder,
        seed: volume.seed,
        region,
      });
    }
  }
  return {
    ok: true,
    volume: {
      ...volume,
      region,
      seed: String(volume.seed),
      palette: [...volume.palette],
      indices: volume.indices instanceof Uint16Array ? volume.indices : Uint16Array.from(indices),
      axisOrder: volume.axisOrder || AXIS_ORDER,
    },
  };
}

export function serializeVolume(volume) {
  const checked = validateVolume(volume);
  if (!checked.ok) return checked;
  const source = checked.volume;
  const document = {
    formatVersion: FORMAT_VERSION,
    minecraftVersion: source.minecraftVersion,
    packFolder: source.packFolder,
    packContentHash: source.packContentHash,
    generationSource: source.generationSource || null,
    seed: source.seed,
    region: {
      originX: source.region.originX,
      originY: source.region.originY,
      originZ: source.region.originZ,
      sizeX: source.region.sizeX,
      sizeY: source.region.sizeY,
      sizeZ: source.region.sizeZ,
    },
    generationDepth: source.generationDepth,
    generationTimeMs: source.generationTimeMs ?? 0,
  };
  if (source.requestId != null) document.requestId = source.requestId;
  if (source.sweepId != null) document.sweepId = source.sweepId;
  if (source.sequenceNumber != null) document.sequenceNumber = source.sequenceNumber;
  document.palette = [...source.palette];
  document.axisOrder = AXIS_ORDER;
  document.indices = Array.from(source.indices);
  return { ok: true, text: `${JSON.stringify(document, null, 2)}\n`, volume: source };
}

function looksLikeScratchWorld(target, stat) {
  if (!stat?.isDirectory()) return false;
  return (
    fsSync.existsSync(path.join(target, "level.dat")) ||
    fsSync.existsSync(path.join(target, "region")) ||
    fsSync.existsSync(path.join(target, "level.dat_old"))
  );
}

function parseVolumeDocument(text, extras) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return failResult("permanent", "invalid-volume", "The volume file is truncated or is not valid JSON.", extras);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return failResult("permanent", "invalid-volume", "The volume file is not a Block Volume document.", extras);
  }
  if (parsed.formatVersion == null) {
    return failResult("permanent", "invalid-volume", "The volume file is missing formatVersion.", extras);
  }
  if (parsed.formatVersion !== FORMAT_VERSION) {
    return failResult(
      "permanent",
      "unknown-format-version",
      `Unknown volume formatVersion ${parsed.formatVersion} at ${extras.volumePath || "bytes"}.`,
      { ...extras, formatVersion: parsed.formatVersion },
    );
  }
  if (!isDecimalSeed(parsed.seed) || !normalizeRegion(parsed.region) || !parsed.generationDepth) {
    return failResult(
      "permanent",
      "invalid-volume",
      "The volume file is missing seed, region, or generation depth.",
      extras,
    );
  }
  if (!parsed.packContentHash) {
    return failResult("permanent", "invalid-volume", "The volume file is missing packContentHash.", extras);
  }
  const checked = validateVolume(parsed, extras);
  if (!checked.ok) return checked;
  return { ok: true, document: parsed, volume: checked.volume };
}

function successFromParsed({ parsed, volumePath, contentHash, listedHash }) {
  if (listedHash && listedHash !== contentHash) {
    return failResult(
      "permanent",
      "volume-changed",
      `Volume file ${volumePath || "bytes"} no longer matches the listed contentHash.`,
      { volumePath, path: volumePath, seed: parsed.document.seed, packFolder: parsed.document.packFolder, region: parsed.volume.region },
    );
  }
  const volume = {
    ...parsed.volume,
    formatVersion: parsed.document.formatVersion,
    contentHash,
    volumeFilePath: volumePath || null,
    filePath: volumePath || null,
  };
  return okResult({
    volume,
    volumePath: volumePath || null,
    formatVersion: parsed.document.formatVersion,
    contentHash,
    seed: parsed.document.seed,
    packFolder: parsed.document.packFolder,
    packContentHash: parsed.document.packContentHash,
    minecraftVersion: parsed.document.minecraftVersion,
    region: parsed.volume.region,
    generationDepth: parsed.document.generationDepth,
    generationTimeMs: parsed.document.generationTimeMs,
    requestId: parsed.document.requestId,
    sweepId: parsed.document.sweepId,
    sequenceNumber: parsed.document.sequenceNumber,
    generationSource: parsed.document.generationSource,
  });
}

export async function readVolumeBytes(bytes, optionalSourcePath, listedHash) {
  let sourcePath = optionalSourcePath || null;
  let expectedHash = listedHash || null;
  if (optionalSourcePath && typeof optionalSourcePath === "object") {
    sourcePath = optionalSourcePath.volumePath || optionalSourcePath.path || null;
    expectedHash = optionalSourcePath.contentHash || optionalSourcePath.listedContentHash || expectedHash;
  }
  const extras = { volumePath: sourcePath, path: sourcePath };
  const buffer = Buffer.isBuffer(bytes)
    ? bytes
    : bytes instanceof Uint8Array
      ? Buffer.from(bytes)
      : typeof bytes === "string"
        ? Buffer.from(bytes, "utf8")
        : null;
  if (!buffer) {
    return failResult("permanent", "invalid-volume", "Volume bytes are missing or unreadable.", extras);
  }
  const parsed = parseVolumeDocument(buffer.toString("utf8"), extras);
  if (!parsed.ok) return parsed;
  return successFromParsed({
    parsed,
    volumePath: sourcePath,
    contentHash: sha256Prefixed(buffer),
    listedHash: expectedHash,
  });
}

export async function readVolumeFile(volumePath, options = {}) {
  const done = beginCustomerOp();
  try {
    if (volumePath && typeof volumePath === "object") {
      options = volumePath;
      volumePath = options.volumePath || options.path;
    }
    if (!volumePath || typeof volumePath !== "string") {
      return failResult("permanent", "cannot-read-volume", "A volume path is required.", { volumePath, path: volumePath });
    }
    const resolved = path.resolve(volumePath);
    const extras = { volumePath: resolved, path: resolved };
    const listedHash = options?.contentHash || options?.listedContentHash || null;

    const stat = await withIoRetry(() => fs.stat(resolved));
    if (!stat.ok) {
      if (stat.error?.code === "ENOENT") {
        return failResult("permanent", "cannot-read-volume", `Cannot read volume file ${resolved}.`, extras);
      }
      if (stat.transient) {
        return failResult("transient", "io-busy", `The volume file ${resolved} stayed busy.`, extras);
      }
      return failResult("permanent", "cannot-read-volume", `Cannot read volume file ${resolved}.`, extras);
    }
    if (stat.value.isDirectory() || looksLikeScratchWorld(resolved, stat.value)) {
      return failResult(
        "permanent",
        "not-a-volume-file",
        `Path ${resolved} is a scratch Minecraft world or directory, not a .chunkvol file.`,
        extras,
      );
    }
    const read = await withIoRetry(() => fs.readFile(resolved));
    if (!read.ok) {
      if (read.transient) {
        return failResult("transient", "io-busy", `The volume file ${resolved} stayed busy.`, extras);
      }
      return failResult("permanent", "cannot-read-volume", `Cannot read volume file ${resolved}.`, extras);
    }
    return readVolumeBytes(read.value, resolved, listedHash);
  } finally {
    done();
  }
}

export async function writeVolumeFile(volumeInput, outputPath) {
  const done = beginCustomerOp();
  const volume = unwrapVolume(volumeInput);
  try {
    if (!outputPath || typeof outputPath !== "string") {
      return failResult("permanent", "cannot-write-volume", "A caller-chosen .chunkvol output path is required.", {
        volumePath: outputPath,
        path: outputPath,
        packFolder: volume?.packFolder,
        seed: volume?.seed,
        region: volume?.region,
      });
    }
    const resolved = path.resolve(outputPath);
    const extras = {
      volumePath: resolved,
      path: resolved,
      packFolder: volume?.packFolder,
      seed: volume?.seed,
      region: volume?.region,
    };
    const serialized = serializeVolume(volume);
    if (!serialized.ok) return serialized;
    const bytes = Buffer.from(serialized.text, "utf8");
    const temp = `${resolved}.partial-${process.pid}-${Date.now()}`;
    try {
      await fs.mkdir(path.dirname(resolved), { recursive: true });
      await fs.writeFile(temp, bytes);
      await fs.rename(temp, resolved);
    } catch (error) {
      try {
        await fs.unlink(temp);
      } catch {
        // Partial sibling cleanup must not hide the write failure.
      }
      return failResult(
        "permanent",
        "cannot-write-volume",
        `Cannot write volume file ${resolved}: ${error.message}`,
        extras,
      );
    }
    const contentHash = sha256Prefixed(bytes);
    serialized.volume.volumeFilePath = resolved;
    serialized.volume.filePath = resolved;
    serialized.volume.contentHash = contentHash;
    return okResult({
      volumePath: resolved,
      path: resolved,
      contentHash,
      volume: serialized.volume,
    });
  } finally {
    done();
  }
}

export function blockIdAt(volume, x, y, z) {
  const index = volumeIndex(volume.region, x, y, z);
  return volume.palette[volume.indices[index]];
}

export { AIR, inColumn, inRegion };
