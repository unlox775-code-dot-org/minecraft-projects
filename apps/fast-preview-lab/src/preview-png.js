import zlib from "node:zlib";
import { colorForBlock } from "./colors.js";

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

export function encodePng(width, height, rgba) {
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

function gridIndex(region, x, y, z) {
  return ((x - region.originX) * region.sizeZ + (z - region.originZ)) * region.sizeY + (y - region.originY);
}

function blockAt(grid, x, y, z) {
  const { region, palette, indices } = grid;
  if (
    x < region.originX ||
    y < region.originY ||
    z < region.originZ ||
    x >= region.originX + region.sizeX ||
    y >= region.originY + region.sizeY ||
    z >= region.originZ + region.sizeZ
  ) {
    return "minecraft:air";
  }
  return palette[indices[gridIndex(region, x, y, z)]] || "minecraft:air";
}

function visibleCells(grid, { surfaceOnly = false, sliceY = null } = {}) {
  const { region } = grid;
  const cells = [];
  const maxY = sliceY == null ? region.originY + region.sizeY - 1 : Number(sliceY);
  for (let x = region.originX; x < region.originX + region.sizeX; x += 1) {
    for (let z = region.originZ; z < region.originZ + region.sizeZ; z += 1) {
      if (surfaceOnly) {
        for (let y = Math.min(maxY, region.originY + region.sizeY - 1); y >= region.originY; y -= 1) {
          const blockId = blockAt(grid, x, y, z);
          if (blockId !== "minecraft:air") {
            cells.push({ x, y, z, blockId });
            break;
          }
        }
        continue;
      }
      for (let y = region.originY; y <= maxY && y < region.originY + region.sizeY; y += 1) {
        const blockId = blockAt(grid, x, y, z);
        if (blockId === "minecraft:air") continue;
        const covered =
          blockAt(grid, x, y + 1, z) !== "minecraft:air" &&
          blockAt(grid, x + 1, y, z) !== "minecraft:air" &&
          blockAt(grid, x - 1, y, z) !== "minecraft:air" &&
          blockAt(grid, x, y, z + 1) !== "minecraft:air" &&
          blockAt(grid, x, y, z - 1) !== "minecraft:air";
        if (!covered || y === maxY) cells.push({ x, y, z, blockId });
      }
    }
  }
  cells.sort((a, b) => a.x + a.z + a.y - (b.x + b.z + b.y) || a.y - b.y);
  return cells;
}

function putPixel(rgba, width, height, x, y, color) {
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  const offset = (y * width + x) * 4;
  rgba[offset] = color[0];
  rgba[offset + 1] = color[1];
  rgba[offset + 2] = color[2];
  rgba[offset + 3] = color[3];
}

function fillDiamond(rgba, width, height, cx, cy, hw, hh, color) {
  for (let dy = -hh; dy <= hh; dy += 1) {
    const span = Math.round(hw * (1 - Math.abs(dy) / Math.max(1, hh)));
    for (let dx = -span; dx <= span; dx += 1) {
      putPixel(rgba, width, height, cx + dx, cy + dy, color);
    }
  }
}

export function renderPreviewRgba(grid, options = {}) {
  const cells = visibleCells(grid, options);
  const tileW = 8;
  const tileH = 4;
  const heightScale = 4;
  const region = grid.region;
  const width = Math.max(320, (region.sizeX + region.sizeZ) * tileW + 48);
  const height = Math.max(240, (region.sizeX + region.sizeZ) * tileH + region.sizeY * heightScale + 64);
  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    rgba[i * 4] = 214;
    rgba[i * 4 + 1] = 226;
    rgba[i * 4 + 2] = 232;
    rgba[i * 4 + 3] = 255;
  }
  const originX = Math.round(width / 2);
  const originY = 36 + region.sizeY * heightScale;
  for (const cell of cells) {
    const lx = cell.x - region.originX;
    const lz = cell.z - region.originZ;
    const ly = cell.y - region.originY;
    const sx = originX + (lx - lz) * tileW;
    const sy = originY + (lx + lz) * tileH - ly * heightScale;
    const color = colorForBlock(cell.blockId);
    fillDiamond(rgba, width, height, sx, sy, tileW, tileH, color);
  }
  return { width, height, rgba, cellsDrawn: cells.length, usedBulkGrid: true, readBlockCalls: 0 };
}

export function renderPreviewPng(grid, options = {}) {
  const rendered = renderPreviewRgba(grid, options);
  return {
    ...rendered,
    png: encodePng(rendered.width, rendered.height, rendered.rgba),
  };
}
