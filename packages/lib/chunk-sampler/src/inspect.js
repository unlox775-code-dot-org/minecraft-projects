import { failResult, okResult } from "./result.js";
import { AIR, AXIS_ORDER, beginCustomerOp, inColumn, inRegion } from "./runtime.js";
import { blockIdAt, unwrapVolume, validateVolume } from "./volume.js";

function malformed(input, extras = {}) {
  const volume = unwrapVolume(input);
  return failResult("permanent", "invalid-volume", "The Block Volume is malformed.", {
    ...extras,
    packFolder: volume?.packFolder,
    seed: volume?.seed,
    region: volume?.region,
  });
}

export async function readBlock(volumeInput, x, y, z) {
  const done = beginCustomerOp();
  try {
    const checked = validateVolume(volumeInput);
    if (!checked.ok) return checked;
    const volume = checked.volume;
    if (!inRegion(volume.region, x, y, z)) {
      return failResult(
        "permanent",
        "out-of-region",
        `Coordinate ${x},${y},${z} is outside the volume region.`,
        { packFolder: volume.packFolder, seed: volume.seed, region: volume.region, x, y, z },
      );
    }
    return okResult({
      blockId: blockIdAt(volume, x, y, z),
      x,
      y,
      z,
    });
  } finally {
    done();
  }
}

export async function getBlockGrid(volumeInput) {
  const done = beginCustomerOp();
  try {
    const checked = validateVolume(volumeInput);
    if (!checked.ok) return malformed(volumeInput);
    const volume = checked.volume;
    return okResult({
      region: { ...volume.region },
      axisOrder: AXIS_ORDER,
      palette: [...volume.palette],
      indices: volume.indices instanceof Uint16Array ? new Uint16Array(volume.indices) : Uint16Array.from(volume.indices),
    });
  } finally {
    done();
  }
}

export async function surfaceHeight(volumeInput, x, z) {
  const done = beginCustomerOp();
  try {
    const checked = validateVolume(volumeInput);
    if (!checked.ok) return checked;
    const volume = checked.volume;
    if (!inColumn(volume.region, x, z)) {
      return failResult(
        "permanent",
        "out-of-region",
        `Column ${x},${z} is outside the volume region.`,
        { packFolder: volume.packFolder, seed: volume.seed, region: volume.region, x, z },
      );
    }
    for (let y = volume.region.originY + volume.region.sizeY - 1; y >= volume.region.originY; y -= 1) {
      const blockId = blockIdAt(volume, x, y, z);
      if (blockId !== AIR) {
        return okResult({ height: y, y, x, z, blockId, status: "surface" });
      }
    }
    return okResult({
      status: "empty-column",
      code: "empty-column",
      height: null,
      x,
      z,
    });
  } finally {
    done();
  }
}

export async function summarizeBlockVolume(volumeInput) {
  const done = beginCustomerOp();
  try {
    const checked = validateVolume(volumeInput);
    if (!checked.ok) return malformed(volumeInput);
    const volume = checked.volume;
    const blockCounts = {};
    for (const blockId of volume.palette) blockCounts[blockId] = 0;
    for (const index of volume.indices) {
      const blockId = volume.palette[index];
      blockCounts[blockId] = (blockCounts[blockId] || 0) + 1;
    }
    let minSurfaceHeight = null;
    let maxSurfaceHeight = null;
    for (let x = volume.region.originX; x < volume.region.originX + volume.region.sizeX; x += 1) {
      for (let z = volume.region.originZ; z < volume.region.originZ + volume.region.sizeZ; z += 1) {
        const surface = await surfaceHeight(volume, x, z);
        if (surface.status === "empty-column") continue;
        if (minSurfaceHeight == null || surface.height < minSurfaceHeight) minSurfaceHeight = surface.height;
        if (maxSurfaceHeight == null || surface.height > maxSurfaceHeight) maxSurfaceHeight = surface.height;
      }
    }
    return okResult({
      seed: volume.seed,
      packFolder: volume.packFolder,
      packContentHash: volume.packContentHash,
      minecraftVersion: volume.minecraftVersion,
      region: { ...volume.region },
      generationDepth: volume.generationDepth,
      generationTimeMs: volume.generationTimeMs ?? 0,
      blockCounts,
      minSurfaceHeight,
      maxSurfaceHeight,
    });
  } finally {
    done();
  }
}
