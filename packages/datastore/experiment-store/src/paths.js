import path from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(PACKAGE_ROOT, "../../..");

export function packageRoot() {
  return PACKAGE_ROOT;
}

export function repoRoot() {
  return REPO_ROOT;
}

export function productionStorePath() {
  return path.join(REPO_ROOT, ".local", "experiment-store");
}

export function sandboxStorePath() {
  return path.join(REPO_ROOT, ".local", "experiment-store-sandbox");
}

export function fixturePackFolder(name = "complete-hill-pack") {
  return path.join(PACKAGE_ROOT, "fixtures", name);
}

export function resolveStorePath(storePath) {
  return path.resolve(String(storePath));
}

export function experimentsDir(storePath) {
  return path.join(storePath, "experiments");
}

export function experimentDir(storePath, experimentId) {
  return path.join(experimentsDir(storePath), experimentId);
}

export function experimentRecordPath(storePath, experimentId) {
  return path.join(experimentDir(storePath, experimentId), "experiment.json");
}

export function packSnapshotPath(storePath, experimentId) {
  return path.join(experimentDir(storePath, experimentId), "pack");
}

export function volumesDir(storePath, experimentId) {
  return path.join(experimentDir(storePath, experimentId), "volumes");
}

export function volumeLocation(storePath, experimentId, volumeId) {
  return path.join(volumesDir(storePath, experimentId), volumeId);
}

export function fixtureVolumePath() {
  return path.join(repoRoot(), "packages/lib/chunk-sampler/fixtures/volumes/fixture-default.chunkvol");
}

export function fixture64BitVolumePath() {
  return path.join(repoRoot(), "packages/lib/chunk-sampler/fixtures/volumes/fixture-64bit-seed.chunkvol");
}

export function truncatedVolumePath() {
  return path.join(repoRoot(), "packages/lib/chunk-sampler/fixtures/volumes/truncated.chunkvol");
}

export function scratchWorldFixturePath() {
  return path.join(repoRoot(), "packages/lib/chunk-sampler/fixtures/scratch-world");
}

export function writeLogPath(storePath) {
  return path.join(storePath, "write-log.jsonl");
}

export function metaPath(storePath) {
  return path.join(storePath, "meta.json");
}

export function idempotencyPath(storePath) {
  return path.join(storePath, "idempotency.json");
}

export function heldWritesPath(storePath) {
  return path.join(storePath, "held-writes.json");
}

export function eventsPath(storePath) {
  return path.join(storePath, "events.jsonl");
}

export function indexPath(storePath) {
  return path.join(storePath, "index.json");
}

export function lockPath(storePath) {
  return path.join(storePath, ".write.lock");
}

export function toPosix(relativePath) {
  return String(relativePath).split(path.sep).join("/");
}

export function isInside(parent, child) {
  const resolvedParent = path.resolve(parent);
  const resolvedChild = path.resolve(child);
  return resolvedChild === resolvedParent || resolvedChild.startsWith(resolvedParent + path.sep);
}
