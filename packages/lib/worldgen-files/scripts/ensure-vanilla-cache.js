#!/usr/bin/env node
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  TARGET_MINECRAFT_VERSION,
  expectedVanillaCachePath,
  findLocalGameJars,
  siblingVanillaExtract,
  vanillaCacheLooksPresent,
} from "../src/runtime.js";

const COPY_PATHS = [
  "data/minecraft/worldgen",
  "data/minecraft/tags/worldgen",
  "data/minecraft/dimension_type",
  "reports/reports/biome_parameters",
  "version.json",
];

async function copyIfPresent(fromRoot, toRoot, relative) {
  const from = path.join(fromRoot, relative);
  if (!fsSync.existsSync(from)) return false;
  const to = path.join(toRoot, relative);
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.cp(from, to, { recursive: true });
  return true;
}

async function extractFromJar(jarPath, cachePath) {
  const work = path.join(cachePath, ".extract-work");
  await fs.mkdir(work, { recursive: true });
  const listed = spawnSync("unzip", ["-Z1", jarPath], { encoding: "utf8" });
  if (listed.status !== 0) {
    throw new Error(`Could not list ${jarPath}: ${listed.stderr}`);
  }
  const wanted = listed.stdout
    .split("\n")
    .filter((name) =>
      name === "version.json" ||
      name.startsWith("data/minecraft/worldgen/") ||
      name.startsWith("data/minecraft/tags/worldgen/") ||
      name.startsWith("data/minecraft/dimension_type/"),
    );
  if (!wanted.length) throw new Error(`No worldgen files found in ${jarPath}`);
  const unzip = spawnSync("unzip", ["-qo", jarPath, ...wanted, "-d", work], { encoding: "utf8" });
  if (unzip.status !== 0) {
    throw new Error(`Could not extract worldgen JSON from ${jarPath}: ${unzip.stderr}`);
  }
  for (const relative of COPY_PATHS) {
    await copyIfPresent(work, cachePath, relative);
  }
  await fs.rm(work, { recursive: true, force: true });
}

async function main() {
  const version = process.argv[2] || TARGET_MINECRAFT_VERSION;
  const cachePath = expectedVanillaCachePath(version);
  if (vanillaCacheLooksPresent(cachePath)) {
    process.stdout.write(`vanilla cache present: ${cachePath}\n`);
    return;
  }

  await fs.mkdir(cachePath, { recursive: true });
  const sibling = siblingVanillaExtract(version);
  if (vanillaCacheLooksPresent(sibling)) {
    for (const relative of COPY_PATHS) {
      await copyIfPresent(sibling, cachePath, relative);
    }
    if (vanillaCacheLooksPresent(cachePath)) {
      process.stdout.write(`vanilla cache prepared from local extract: ${cachePath}\n`);
      return;
    }
  }

  const jars = findLocalGameJars(version);
  if (!jars.length) {
    process.stdout.write(
      `vanilla cache missing: ${cachePath}\nNo local ${version} extract or game jar was found. This package does not download Minecraft.\n`,
    );
    process.exitCode = 0;
    return;
  }

  await extractFromJar(jars[0], cachePath);
  if (!vanillaCacheLooksPresent(cachePath)) {
    throw new Error(`Extract finished but biome files are still missing in ${cachePath}`);
  }
  process.stdout.write(`vanilla cache prepared from local jar: ${cachePath}\n`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
