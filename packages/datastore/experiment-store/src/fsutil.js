import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { isTransientIo } from "./errors.js";

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function sha256Hex(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

export function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(4).toString("hex")}`;
}

export async function pathExists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

export async function statSafe(target) {
  try {
    return { ok: true, stat: await fs.stat(target) };
  } catch (error) {
    return { ok: false, error, transient: isTransientIo(error) };
  }
}

export async function readFileSafe(target) {
  try {
    return { ok: true, bytes: await fs.readFile(target) };
  } catch (error) {
    return { ok: false, error, transient: isTransientIo(error) };
  }
}

export async function readJsonSafe(target) {
  const read = await readFileSafe(target);
  if (!read.ok) return read;
  try {
    return { ok: true, value: JSON.parse(read.bytes.toString("utf8")), bytes: read.bytes };
  } catch (error) {
    return { ok: false, error, corrupt: true };
  }
}

export async function fsyncPath(target) {
  const handle = await fs.open(target, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export async function writeFileAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString("hex")}.tmp`;
  const handle = await fs.open(tmp, "w");
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fs.rename(tmp, filePath);
  try {
    await fsyncPath(dir);
  } catch {
    // Directory fsync is best-effort on platforms that reject it.
  }
}

export async function writeJsonAtomic(filePath, value) {
  await writeFileAtomic(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

export async function appendJsonl(filePath, value) {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const handle = await fs.open(filePath, "a");
  try {
    await handle.writeFile(`${JSON.stringify(value)}\n`);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export async function copyFileVerified(source, dest, expectedSha256) {
  await fs.mkdir(path.dirname(dest), { recursive: true });
  const bytes = await fs.readFile(source);
  const actual = sha256Hex(bytes);
  if (expectedSha256 && actual !== expectedSha256) {
    const error = new Error(`hash mismatch copying ${source}`);
    error.code = "EINTR";
    throw error;
  }
  const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
  const handle = await fs.open(tmp, "w");
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fs.rename(tmp, dest);
  const copied = await fs.readFile(dest);
  if (sha256Hex(copied) !== actual) {
    const error = new Error(`copied bytes changed for ${dest}`);
    error.code = "EINTR";
    throw error;
  }
  return { byteLength: copied.length, sha256: actual };
}

export async function rmrf(target) {
  let lastError;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      await fs.rm(target, { recursive: true, force: true });
      return;
    } catch (error) {
      lastError = error;
      if (error?.code !== "ENOTEMPTY" && error?.code !== "EBUSY") throw error;
      await sleep(25 * (attempt + 1));
    }
  }
  throw lastError;
}

export function looksLikeUtf8Text(buffer) {
  if (buffer.includes(0)) return false;
  const text = buffer.toString("utf8");
  return Buffer.from(text, "utf8").equals(buffer);
}
