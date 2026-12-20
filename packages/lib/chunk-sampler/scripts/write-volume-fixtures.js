#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { inspectPack } from "../../worldgen-files/index.js";
import { writeVolumeFile } from "../index.js";
import {
  TARGET_MINECRAFT_VERSION,
  fixturePackPath,
  fixtureVolumePath,
  fixture64BitVolumePath,
  truncatedVolumePath,
  exampleFailurePath,
  scratchWorldFixturePath,
} from "../src/runtime.js";

const REGION = { originX: 0, originY: 0, originZ: 0, sizeX: 4, sizeY: 6, sizeZ: 4 };

function buildIndices() {
  const palette = ["minecraft:air", "minecraft:stone", "minecraft:grass_block", "minecraft:dirt"];
  const indices = [];
  for (let x = 0; x < REGION.sizeX; x += 1) {
    for (let z = 0; z < REGION.sizeZ; z += 1) {
      const hill = x === 1 && z === 1 ? 4 : 3;
      for (let y = 0; y < REGION.sizeY; y += 1) {
        let block = 0;
        if (y === 0) block = 1;
        else if (y < hill - 1) block = 3;
        else if (y === hill - 1) block = 2;
        indices.push(block);
      }
    }
  }
  return { palette, indices };
}

async function writeVolume(seed, outputPath, packContentHash) {
  const { palette, indices } = buildIndices();
  const volume = {
    packFolder: "fixtures/packs/sample-hills",
    packContentHash,
    generationSource: "fixture-pack",
    minecraftVersion: TARGET_MINECRAFT_VERSION,
    seed,
    region: REGION,
    generationDepth: "blocks",
    generationTimeMs: 12,
    palette,
    indices,
    axisOrder: "x-then-z-then-y",
    requestId: "fixture-request",
  };
  const written = await writeVolumeFile(volume, outputPath);
  if (!written.ok) {
    throw new Error(written.reason);
  }
  return written;
}

async function main() {
  const packFolder = fixturePackPath();
  const inspected = await inspectPack(TARGET_MINECRAFT_VERSION, packFolder);
  if (!inspected.ok || !inspected.packContentHash) {
    throw new Error(`Fixture pack inspect failed: ${inspected.failure?.message || "no hash"}`);
  }
  const packContentHash = inspected.packContentHash.startsWith("sha256:")
    ? inspected.packContentHash
    : `sha256:${inspected.packContentHash}`;

  await fs.mkdir(path.dirname(fixtureVolumePath()), { recursive: true });
  const first = await writeVolume("42", fixtureVolumePath(), packContentHash);
  const second = await writeVolume("9007199254740993", fixture64BitVolumePath(), packContentHash);

  const complete = await fs.readFile(fixtureVolumePath(), "utf8");
  await fs.writeFile(truncatedVolumePath(), complete.slice(0, Math.floor(complete.length / 2)));

  const scratch = scratchWorldFixturePath();
  await fs.mkdir(path.join(scratch, "region"), { recursive: true });
  await fs.writeFile(path.join(scratch, "level.dat"), Buffer.from("scratch-world-fixture"));

  const failure = {
    class: "permanent",
    code: "pack-failed-to-load",
    reason: "Fixture pack fixtures/packs/sample-hills failed to load for seed 42 in the documented example region.",
    packFolder: "fixtures/packs/sample-hills",
    seed: "42",
    region: REGION,
    requestId: "example-failed-request",
  };
  await fs.mkdir(path.dirname(exampleFailurePath()), { recursive: true });
  await fs.writeFile(exampleFailurePath(), `${JSON.stringify(failure, null, 2)}\n`);

  process.stdout.write(
    `${JSON.stringify(
      {
        packContentHash,
        generationSource: inspected.generationSource,
        fixtureDefault: { path: fixtureVolumePath(), contentHash: first.contentHash, seed: "42" },
        fixture64Bit: { path: fixture64BitVolumePath(), contentHash: second.contentHash, seed: "9007199254740993" },
      },
      null,
      2,
    )}\n`,
  );
}

await main();
