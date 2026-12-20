const KNOWN = {
  "minecraft:air": [0, 0, 0, 0],
  "minecraft:grass_block": [86, 140, 52, 255],
  "minecraft:dirt": [121, 85, 58, 255],
  "minecraft:stone": [128, 128, 128, 255],
  "minecraft:sand": [219, 207, 142, 255],
  "minecraft:water": [48, 92, 186, 180],
  "minecraft:oak_leaves": [54, 110, 38, 220],
  "minecraft:spruce_leaves": [42, 82, 42, 220],
};

function hashColor(blockId) {
  let hash = 0;
  for (const char of String(blockId || "")) hash = (hash * 33 + char.charCodeAt(0)) >>> 0;
  return [40 + (hash & 127), 40 + ((hash >> 8) & 127), 40 + ((hash >> 16) & 127), 255];
}

export function colorForBlock(blockId) {
  if (!blockId || blockId === "minecraft:air") return [0, 0, 0, 0];
  return KNOWN[blockId] || hashColor(blockId);
}

function gridIndex(region, x, y, z) {
  return ((x - region.originX) * region.sizeZ + (z - region.originZ)) * region.sizeY + (y - region.originY);
}

export function blockAt(grid, x, y, z) {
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

function rotate(x, z, yaw) {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return { x: x * cos - z * sin, z: x * sin + z * cos };
}

export function visibleCells(grid, { surfaceOnly = false, sliceY = null } = {}) {
  const { region } = grid;
  const cells = [];
  const maxY = sliceY == null || sliceY === "" ? region.originY + region.sizeY - 1 : Number(sliceY);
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
        cells.push({ x, y, z, blockId });
      }
    }
  }
  return cells;
}

export function createPreviewView(canvas) {
  const state = {
    grid: null,
    yaw: 0.7,
    zoom: 1,
    panX: 0,
    panY: 0,
    surfaceOnly: false,
    sliceY: null,
    dragging: false,
    lastX: 0,
    lastY: 0,
    hits: [],
    readBlockCalls: 0,
    usedBulkGrid: true,
  };

  function project(cell) {
    const region = state.grid.region;
    const lx = cell.x - region.originX - region.sizeX / 2;
    const lz = cell.z - region.originZ - region.sizeZ / 2;
    const ly = cell.y - region.originY;
    const rotated = rotate(lx, lz, state.yaw);
    const tileW = 10 * state.zoom;
    const tileH = 5 * state.zoom;
    const heightScale = 6 * state.zoom;
    return {
      sx: canvas.width / 2 + state.panX + (rotated.x - rotated.z) * tileW,
      sy: canvas.height / 2 + 40 + state.panY + (rotated.x + rotated.z) * tileH - ly * heightScale,
      tileW,
      tileH,
    };
  }

  function drawDiamond(ctx, sx, sy, hw, hh, color) {
    ctx.beginPath();
    ctx.moveTo(sx, sy - hh);
    ctx.lineTo(sx + hw, sy);
    ctx.lineTo(sx, sy + hh);
    ctx.lineTo(sx - hw, sy);
    ctx.closePath();
    ctx.fillStyle = `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${(color[3] ?? 255) / 255})`;
    ctx.fill();
    ctx.strokeStyle = "rgba(20, 24, 28, 0.25)";
    ctx.stroke();
  }

  function draw() {
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#d6e2e8";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    state.hits = [];
    if (!state.grid) return;
    const cells = visibleCells(state.grid, {
      surfaceOnly: state.surfaceOnly,
      sliceY: state.sliceY,
    });
    cells.sort((a, b) => {
      const ar = rotate(a.x, a.z, state.yaw);
      const br = rotate(b.x, b.z, state.yaw);
      return ar.x + ar.z + a.y - (br.x + br.z + b.y);
    });
    for (const cell of cells) {
      const projected = project(cell);
      drawDiamond(ctx, projected.sx, projected.sy, projected.tileW, projected.tileH, colorForBlock(cell.blockId));
      state.hits.push({ ...cell, ...projected });
    }
  }

  function pick(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * canvas.width;
    const y = ((clientY - rect.top) / rect.height) * canvas.height;
    for (let i = state.hits.length - 1; i >= 0; i -= 1) {
      const hit = state.hits[i];
      const dx = Math.abs(x - hit.sx) / Math.max(1, hit.tileW);
      const dy = Math.abs(y - hit.sy) / Math.max(1, hit.tileH);
      if (dx + dy <= 1.05) return hit;
    }
    return null;
  }

  canvas.addEventListener("pointerdown", (event) => {
    state.dragging = true;
    state.lastX = event.clientX;
    state.lastY = event.clientY;
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!state.dragging) return;
    const dx = event.clientX - state.lastX;
    const dy = event.clientY - state.lastY;
    state.lastX = event.clientX;
    state.lastY = event.clientY;
    if (event.shiftKey) {
      state.panX += dx;
      state.panY += dy;
    } else {
      state.yaw += dx * 0.01;
    }
    draw();
  });
  canvas.addEventListener("pointerup", () => {
    state.dragging = false;
  });
  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      state.zoom = Math.min(3, Math.max(0.35, state.zoom * (event.deltaY > 0 ? 0.92 : 1.08)));
      draw();
    },
    { passive: false },
  );

  return {
    setGrid(grid) {
      state.grid = grid;
      if (grid?.region) {
        state.sliceY = grid.region.originY + grid.region.sizeY - 1;
      }
      draw();
    },
    setSurfaceOnly(value) {
      state.surfaceOnly = Boolean(value);
      draw();
    },
    setSliceY(value) {
      state.sliceY = value;
      draw();
    },
    draw,
    pick,
    stats() {
      return {
        usedBulkGrid: state.usedBulkGrid,
        readBlockCalls: state.readBlockCalls,
        cellCount: state.hits.length,
      };
    },
    findGrass() {
      if (!state.grid) return null;
      const cells = visibleCells(state.grid, { surfaceOnly: true, sliceY: state.sliceY });
      return cells.find((cell) => cell.blockId === "minecraft:grass_block") || null;
    },
  };
}
