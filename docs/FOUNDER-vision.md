# Founder Vision

This document captures the founder perspective for the Minecraft projects repository. It is source material for architecture, not a requirements spec. Later slice-up and package docs should keep this intent intact.

Captured: 2026-12-19.

## Who this is for

The founder is the first user. The work is a personal workshop for learning how Minecraft worlds are actually made, then changing them.

The founder wants to:

- learn the common patterns people already use to mod Minecraft, from small tweaks to large generation changes;
- study Distant Horizons as a later example: larger visible worlds, and generation that is more than far-away colors — real 3D space above the ground, below the ground, biomes, and terrain;
- start with something smaller and concrete: a biome explorer.

The first customer is the founder sitting at a development machine, trying ideas quickly. Later customers are the same person using the same pieces for other Minecraft projects in this repository.

## The job to make easier

Today, inventing a biome means editing Minecraft data, launching the game, waiting, creating a world, and flying around. That loop is too slow for learning, and too slow for an AI helper that wants to try several guesses.

The job is:

1. Look at a real Minecraft biome and understand the whole place: hills, colors, textures, 3D block geometry, and the terrain generation that makes it.
2. Describe a new biome in ordinary language, including the land itself.
3. Get a best-guess set of Minecraft files that would create that biome.
4. See the generated blocks quickly, without waiting for the Minecraft client.
5. Try many seeds and see how the same idea looks in different places.
6. When the idea is worth it, open the same world in Minecraft, switch to spectator, and fly through it.

Speed is the main goal. Use the available CPU and memory on the development machine. The first pictures can be plain blocks. Real Minecraft block textures come later, and they remain part of the biome.

## The experience the founder wants

The founder wants a short loop:

- say an idea, such as “hills a little different from regular Minecraft hills”;
- see what that idea actually generates;
- change the guess;
- see it again.

The feeling should be a workbench, not a game launcher. Minecraft remains the truth check. The fast view is how ideas get judged before that check.

AI should be able to try a guess, generate it, and look at the result. The founder should be able to do the same thing by hand.

## Core flows that define success

### Learn a vanilla biome

Open the explorer, pick a biome such as plains or windswept hills, and see the whole place: hills, colors, textures, 3D block geometry, climate, weather, features, carvers, spawn settings, and the generation that produces the land. The founder should leave knowing that biome, in this project, means that whole place.

### Invent a slightly different hill biome

Describe a biome that is close to vanilla, but not the same: hills with a different rise, spacing, or valley shape, plus the colors and land that go with them. The helper proposes the Minecraft files. The founder sees the generated blocks for one seed, then for several seeds.

### See it without launching Minecraft

Generate a patch of world and look at the blocks in a simple 3D view. Waiting for the Minecraft window is the slow path, used when the idea already looks promising.

### Fly through it in Minecraft

Start a local Minecraft world that contains the custom biome, enter spectator, and fly. This is the confirmation step, and it must work with custom content, not only vanilla.

### Keep the workshop reusable

This repository will hold more than one Minecraft project. The first pieces should be useful again when the later work is Distant Horizons-style generation, underground spaces, or other mods.

## Examples that make this concrete

- “Show me what `minecraft:plains` actually contains, in plain language, next to the raw files.”
- “Make hills that are a bit steeper and closer together than vanilla hills, with grass on top.”
- “Generate that idea on seed 1, seed 2, and twenty random seeds, and show me the blocks.”
- “That one looks right. Open it in Minecraft so I can fly through it.”
- Later: “Show caves and overhangs, not just the surface.”
- Later: “Show this with real block textures.”
- Later: “Generate farther than vanilla render distance, the way Distant Horizons does, including the actual land.”

## Future possibilities to remember, not build now

- Distant Horizons-style far terrain and LOD, including generation rather than only distant colors.
- Full 3D inspection of caves, overhangs, and underground biomes.
- Preview that uses real Minecraft block textures.
- A broader library of Minecraft modding patterns: items, structures, dimensions, client rendering, server plugins.
- AI that runs many generation experiments unattended and reports which seeds or settings look closest to the idea.
- Other loaders and server types, if a later project needs them.

These belong in the long-term picture. The first useful version is the biome explorer, the fast block view, and a way to open the same custom world in Minecraft.

## Constraints the founder already accepted

- Specs and plans come before a large build. The repository should be laid out so later work can proceed one product at a time.
- There are two different harnesses:
  - the AI Product Slice Harness already installed in this repository, which plans and builds products;
  - a Minecraft runtime harness, still to be specified, which starts Minecraft with custom content, or generates and previews a world without the client.
- Custom Minecraft worlds should be openable in a real game session.
- Fast iteration without the client is equally important.
- Do not redistribute Minecraft game files. Download them locally when needed.

## What “done” feels like for the first useful version

The founder can pick a vanilla biome, read the whole place, describe a new hill biome, see generated blocks for several seeds in a fast view, and then open that same custom world in Minecraft and fly through it in spectator.

That is the first destination. Distant Horizons-scale generation is the horizon after that.
