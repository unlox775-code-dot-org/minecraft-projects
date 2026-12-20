import { stateFor } from "./runtime-state.js";
import { readHeldWrites } from "./held.js";
import { resolveStorePath } from "./paths.js";

const recoveryChains = new Map();

export function isRecovering(storePath) {
  return Boolean(stateFor(storePath).recovering);
}

export async function recoverHeldWrites(storePath, replay) {
  const key = resolveStorePath(storePath);
  const previous = recoveryChains.get(key) || Promise.resolve();
  const run = previous.then(async () => {
    const state = stateFor(storePath);
    if (state.recovering) return;
    state.recovering = true;
    try {
      const held = await readHeldWrites(storePath);
      for (const item of held) {
        await replay(item);
      }
    } finally {
      state.recovering = false;
    }
  });
  recoveryChains.set(
    key,
    run.then(
      () => {},
      () => {},
    ),
  );
  return run;
}
