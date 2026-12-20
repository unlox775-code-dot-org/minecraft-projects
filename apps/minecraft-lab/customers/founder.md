# Customer: founder

Standing human customer for `apps/minecraft-lab`.

## 1. Producer's initial understanding of the customer

Minecraft Lab exists so the founder can open a custom Minecraft world and fly
through it. The founder is the first user: a person at a development machine
who already invents biomes in Fast Preview Lab, then comes here for the truth
check.

What the founder is trying to do:

- Pick a saved Experiment or a pack folder.
- Pick a seed.
- Start a client (game window) or a server (no window).
- See whether the world is ready.
- Enter spectator and fly through the custom land.
- Stop with the world saved, reopen it, and read logs when something fails.
- Learn what this machine still needs: a matching JDK, local game files, or
  EULA acceptance.

How the founder arrives:

- Opens Minecraft Lab directly. The first screen is Start Session. If any
  Experiment is saved, the latest one is already selected.
- Clicks “Open in Minecraft Lab” in Fast Preview Lab. Minecraft Lab loads that
  Experiment id from experiment-store. If the id is missing, the screen names
  the miss and does not invent another pack.

What the founder needs to see, in ordinary language:

- Which Experiment or pack is about to open, and on which seed.
- Whether the runtime is ready.
- Session state, world path, and log path.
- Spectator available only when a client world is ready.
- A clear mark that the screen is showing real Experiments, real packs, and a
  live session — never a hidden sample pack.

What the founder should not have to do:

- Author biome files inside Minecraft Lab.
- Draw or orbit a 3D Fast Preview here.
- Hunt for jars in git.
- Click Start again because a previous session is still saving. The next start
  waits in a queue.
- Guess which Experiment failed to load.

Durability the founder should be able to trust:

- The pack and seed stay selected after a crash. The log path is named.
- Stop either saves the world or names what was not saved.
- Opening an Experiment reads the store; it does not rewrite the idea.

An AI helper working for the founder is the same customer on a second path:
start a server session, read world path and logs, and stop, without a browser.
Spectator flight remains the founder’s human check.

Assumptions this producer is making until Phase 04 writes the founder’s own
request:

- The founder has a display for the Minecraft window.
- Fast Preview Lab is the place ideas are written and saved.
- Later Minecraft projects in this repository may reuse Minecraft Lab without
  opening the biome tools.
- Phone and iOS launch are out of the first slice.

## 2. Customer request

TODO. Phase 04 fills this section if a relationship agent is assigned. Apps
have no Isolation Demo customer. The founder’s own request belongs here.

## 3. Producer response

TODO. Phase 05 fills this section with how Minecraft Lab will meet the
founder’s request.
