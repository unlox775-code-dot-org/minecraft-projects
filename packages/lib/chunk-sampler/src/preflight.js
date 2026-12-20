import { inspectPack } from "../../worldgen-files/index.js";

function prefixedHash(hash) {
  if (!hash) return null;
  return String(hash).startsWith("sha256:") ? String(hash) : `sha256:${hash}`;
}

function mapInspectFailure(inspection, extras) {
  const producer = inspection?.failure || {};
  const producerCode = producer.code || inspection?.code || null;
  const missing = inspection?.missingReferences || producer.missingReferences || [];
  if (producerCode === "pack-folder-missing" || producerCode === "not-a-datapack") {
    return {
      class: "permanent",
      code: producerCode === "not-a-datapack" ? "pack-failed-to-load" : "pack-missing",
      reason:
        producer.message ||
        `Pack folder ${extras.packFolder} is missing or is not a generation pack.`,
    };
  }
  if (producerCode === "version-mismatch") {
    return {
      class: "permanent",
      code: "version-mismatch",
      reason: producer.message || `Pack folder ${extras.packFolder} does not match Minecraft ${extras.minecraftVersion}.`,
    };
  }
  if (producerCode === "write-incomplete" || inspection?.completeForGenerator === false) {
    return {
      class: "permanent",
      code: "pack-incomplete",
      reason: producer.message || `Pack folder ${extras.packFolder} is incomplete for generation.`,
    };
  }
  if (
    producerCode === "vanilla-generation-source-missing" ||
    producerCode === "vanilla-cache-missing"
  ) {
    return {
      class: "setup",
      code: producerCode === "vanilla-cache-missing" ? "missing-game-files" : "missing-game-files",
      reason: producer.message || `Vanilla generation source for ${extras.minecraftVersion} is missing.`,
    };
  }
  if (producerCode === "io-busy" || producerCode === "write-wait-timeout" || producer.kind === "transient") {
    return {
      class: "transient",
      code: producerCode === "write-wait-timeout" ? "io-busy" : producerCode || "io-busy",
      reason: producer.message || `Pack folder ${extras.packFolder} stayed busy during preflight.`,
    };
  }
  const missingText = missing.length ? ` Missing ids: ${missing.join(", ")}.` : "";
  return {
    class: "permanent",
    code: "pack-failed-to-load",
    reason: `${producer.message || `Pack folder ${extras.packFolder} failed to load.`}${missingText}`.trim(),
    missingReferences: missing,
  };
}

export async function preflightPack({ minecraftVersion, packFolder, seed, region }) {
  const extras = { minecraftVersion, packFolder, seed, region };
  let inspection;
  try {
    inspection = await inspectPack(minecraftVersion, packFolder);
  } catch (error) {
    return {
      ok: false,
      class: "transient",
      code: "io-busy",
      reason: error.message || `Pack preflight stayed busy for ${packFolder}.`,
    };
  }

  if (!inspection?.ok || inspection.loadable !== true || inspection.completeForGenerator !== true) {
    return { ok: false, inspection, ...mapInspectFailure(inspection, extras) };
  }

  return {
    ok: true,
    inspection,
    packContentHash: prefixedHash(inspection.packContentHash),
    generationSource: inspection.generationSource || null,
    files: inspection.files || [],
    suggestedWorldDatapackName: inspection.suggestedWorldDatapackName || "workshop-pack",
    biomeName: inspection.biomeName || null,
    missingReferences: inspection.missingReferences || [],
  };
}
