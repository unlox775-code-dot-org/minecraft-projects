import { downloadGameFiles } from "./download.js";
import { failResult, okResult } from "./result.js";
import {
  TARGET_MINECRAFT_VERSION,
  beginCustomerOp,
  defaultCachePath,
  eulaIsAccepted,
  eulaStep,
  inspectJdk,
  missingGamePaths,
  requiredJdkMajor,
} from "./runtime.js";

function resolveRuntimeOptions(options = {}) {
  const minecraftVersion = options.minecraftVersion || TARGET_MINECRAFT_VERSION;
  const cachePath = options.cachePath || defaultCachePath();
  return { ...options, minecraftVersion, cachePath };
}

function readinessSnapshot(options) {
  const { minecraftVersion, cachePath, jdkPath } = resolveRuntimeOptions(options);
  const jdk = inspectJdk({ minecraftVersion, jdkPath });
  const missingPaths = missingGamePaths(cachePath, minecraftVersion);
  const requiredJdk = requiredJdkMajor(minecraftVersion);
  if (!jdk.found || !jdk.matches) {
    return {
      status: "missing-jdk",
      class: "setup",
      code: "missing-jdk",
      reason: `Minecraft ${minecraftVersion} needs JDK ${requiredJdk}.`,
      minecraftVersion,
      cachePath,
      requiredJdk,
      jdkPath: jdk.jdkPath,
      missingPaths: [],
      eulaStep: null,
    };
  }
  if (missingPaths.length) {
    return {
      status: "missing-game-files",
      class: "setup",
      code: "missing-game-files",
      reason: `Cache path ${cachePath} is missing game files for Minecraft ${minecraftVersion}.`,
      minecraftVersion,
      cachePath,
      requiredJdk,
      jdkPath: jdk.jdkPath,
      missingPaths,
      eulaStep: null,
    };
  }
  if (!eulaIsAccepted(cachePath)) {
    return {
      status: "eula-needed",
      class: "setup",
      code: "eula-needed",
      reason: `Game files are present in ${cachePath}, but the Minecraft EULA is not accepted.`,
      minecraftVersion,
      cachePath,
      requiredJdk,
      jdkPath: jdk.jdkPath,
      missingPaths: [],
      eulaStep: eulaStep(cachePath),
    };
  }
  return {
    status: "ready",
    class: null,
    code: null,
    reason: null,
    minecraftVersion,
    cachePath,
    requiredJdk,
    jdkPath: jdk.jdkPath,
    missingPaths: [],
    eulaStep: null,
  };
}

function asRuntimeResult(snapshot, extras = {}) {
  const ready = snapshot.status === "ready";
  return {
    ok: true,
    ...snapshot,
    failure: ready
      ? null
      : {
          class: "setup",
          code: snapshot.code,
          reason: snapshot.reason,
          minecraftVersion: snapshot.minecraftVersion,
          cachePath: snapshot.cachePath,
        },
    ...extras,
  };
}

export async function getRuntimeStatus(options = {}) {
  const done = beginCustomerOp();
  try {
    const snapshot = readinessSnapshot(options);
    return asRuntimeResult(snapshot, { downloaded: false });
  } catch (error) {
    return failResult("transient", "io-busy", error.message || "Runtime status stayed busy.", {
      minecraftVersion: options.minecraftVersion,
      cachePath: options.cachePath,
    });
  } finally {
    done();
  }
}

export async function prepareRuntime(options = {}) {
  const done = beginCustomerOp();
  try {
    const resolved = resolveRuntimeOptions(options);
    const downloadMissingGameFiles = options.downloadMissingGameFiles === true;
    let snapshot = readinessSnapshot(resolved);
    if (!downloadMissingGameFiles) {
      return asRuntimeResult(snapshot, { downloaded: false, download: null });
    }
    if (snapshot.status === "missing-jdk") {
      return asRuntimeResult(snapshot, { downloaded: false, download: null });
    }
    if (snapshot.status !== "missing-game-files" && snapshot.status !== "ready" && snapshot.status !== "eula-needed") {
      return asRuntimeResult(snapshot, { downloaded: false, download: null });
    }
    if (snapshot.status !== "missing-game-files") {
      return asRuntimeResult(snapshot, { downloaded: false, download: null });
    }
    try {
      const download = await downloadGameFiles({
        minecraftVersion: resolved.minecraftVersion,
        cachePath: resolved.cachePath,
        downloadTimeoutMs: options.downloadTimeoutMs,
        onProgress: options.onProgress,
      });
      snapshot = readinessSnapshot(resolved);
      return asRuntimeResult(snapshot, { downloaded: true, download });
    } catch (error) {
      if (error?.permanent) {
        return failResult("permanent", error.code || "unknown-minecraft-version", error.message, {
          minecraftVersion: resolved.minecraftVersion,
          cachePath: resolved.cachePath,
        });
      }
      return failResult(
        "transient",
        "download-interrupted",
        error?.message || "Game-file download was interrupted.",
        {
          minecraftVersion: resolved.minecraftVersion,
          cachePath: resolved.cachePath,
        },
      );
    }
  } catch (error) {
    return failResult("transient", "io-busy", error.message || "Runtime prepare stayed busy.", {
      minecraftVersion: options.minecraftVersion,
      cachePath: options.cachePath,
    });
  } finally {
    done();
  }
}

export { okResult };
