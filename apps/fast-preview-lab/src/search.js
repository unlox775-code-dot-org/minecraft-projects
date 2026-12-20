export function filterBiomes(biomes, query) {
  const needle = String(query || "")
    .trim()
    .toLowerCase();
  if (!needle) return [...(biomes || [])];
  return (biomes || []).filter((biome) => {
    const name = String(biome?.name || "").toLowerCase();
    const label = String(biome?.label || "").toLowerCase();
    return name.includes(needle) || label.includes(needle);
  });
}
