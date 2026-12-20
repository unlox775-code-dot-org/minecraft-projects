const KNOWN = {
  "minecraft:air": [0, 0, 0, 0],
  "minecraft:grass_block": [86, 140, 52, 255],
  "minecraft:dirt": [121, 85, 58, 255],
  "minecraft:stone": [128, 128, 128, 255],
  "minecraft:cobblestone": [110, 110, 110, 255],
  "minecraft:sand": [219, 207, 142, 255],
  "minecraft:water": [48, 92, 186, 180],
  "minecraft:oak_log": [102, 81, 50, 255],
  "minecraft:oak_leaves": [54, 110, 38, 220],
  "minecraft:spruce_log": [74, 56, 36, 255],
  "minecraft:spruce_leaves": [42, 82, 42, 220],
  "minecraft:snow_block": [240, 246, 250, 255],
  "minecraft:gravel": [136, 126, 122, 255],
  "minecraft:andesite": [136, 136, 136, 255],
  "minecraft:diorite": [188, 188, 188, 255],
  "minecraft:granite": [154, 106, 90, 255],
  "minecraft:bedrock": [60, 60, 60, 255],
  "minecraft:deepslate": [70, 70, 74, 255],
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

export function colorHex(blockId) {
  const [r, g, b] = colorForBlock(blockId);
  return `#${[r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}
