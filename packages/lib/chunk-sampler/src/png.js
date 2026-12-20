import zlib from "node:zlib";
import { failResult, okResult } from "./result.js";
import { AIR, beginCustomerOp, fs, path } from "./runtime.js";
import { unwrapVolume, validateVolume } from "./volume.js";
import { surfaceHeight } from "./inspect.js";

function crc32(buffer) {
  return zlib.crc32(buffer) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([length, typeBuf, data, crc]);
}

function colorFor(blockId) {
  if (!blockId || blockId === AIR) return [135, 206, 235, 255];
  let hash = 0;
  for (const char of blockId) hash = (hash * 33 + char.charCodeAt(0)) >>> 0;
  return [40 + (hash & 127), 40 + ((hash >> 8) & 127), 40 + ((hash >> 16) & 127), 255];
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export async function writeSurfacePng(volumeInput, outputPath) {
  const done = beginCustomerOp();
  const volume = unwrapVolume(volumeInput);
  try {
    const checked = validateVolume(volumeInput);
    if (!checked.ok) return checked;
    if (!outputPath || typeof outputPath !== "string") {
      return failResult("permanent", "cannot-write-volume", "A caller-chosen PNG output path is required.", {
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
      packFolder: checked.volume.packFolder,
      seed: checked.volume.seed,
      region: checked.volume.region,
    };
    try {
      const width = checked.volume.region.sizeX;
      const height = checked.volume.region.sizeZ;
      const rgba = Buffer.alloc(width * height * 4);
      for (let z = 0; z < height; z += 1) {
        for (let x = 0; x < width; x += 1) {
          const worldX = checked.volume.region.originX + x;
          const worldZ = checked.volume.region.originZ + z;
          const surface = await surfaceHeight(checked.volume, worldX, worldZ);
          const color = colorFor(surface.blockId);
          const offset = (z * width + x) * 4;
          rgba[offset] = color[0];
          rgba[offset + 1] = color[1];
          rgba[offset + 2] = color[2];
          rgba[offset + 3] = color[3];
        }
      }
      const png = encodePng(width, height, rgba);
      const temp = `${resolved}.partial-${process.pid}-${Date.now()}`;
      await fs.mkdir(path.dirname(resolved), { recursive: true });
      await fs.writeFile(temp, png);
      await fs.rename(temp, resolved);
      return okResult({ pngPath: resolved, path: resolved, volume: checked.volume });
    } catch (error) {
      return failResult(
        "permanent",
        "cannot-write-volume",
        `Cannot write PNG ${resolved}: ${error.message}`,
        extras,
      );
    }
  } finally {
    done();
  }
}
