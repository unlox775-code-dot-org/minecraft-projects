# Customer: founder

Standing human customer for `apps/fast-preview-lab`.

## 1. Producer's initial understanding of the customer

Fast Preview Lab understands the founder as the first user of this repository: a person sitting at a development machine who wants a short workbench loop, with Minecraft remaining the truth check in the other app.

The founder wants to:

- open a real vanilla biome, such as plains or windswept hills, and learn the whole place: hills, colors, textures, 3D block geometry, weather, features, and the generation that makes the land;
- describe a new biome in ordinary language, including the land itself, for example “hills a bit steeper and closer than vanilla hills, grass on top”;
- see a best-guess Biome Pack, then see the generated blocks quickly without waiting for the Minecraft client;
- try many seeds and see how the same idea looks in different places;
- save the Experiment so the same pack and seed can be reopened later;
- when a seed looks right, hand that Experiment to Minecraft Lab and fly through it in spectator.

The expected first screen is Vanilla Biomes, with real biome names. The ordinary actions are open a biome, type an idea, generate, preview, sweep seeds, save, and open in Minecraft Lab.

This app assumes the founder has, or can install, a matching JDK and local Minecraft game files. Missing JDK, missing jars, or an unaccepted EULA are setup problems the Setup screen names. Game files stay on the machine and out of git.

The founder also expects an AI helper to run the same loop: propose a pack, generate, inspect a Block Volume or PNG, and retry. A guess that fails the check stays on New Idea for the founder to edit. The helper does not silently replace a saved pack.

What this app will provide to that customer:

- the six screens named in the product spec;
- colored-block Fast Preview drawn in this app;
- durable saves only through `experiment-store`;
- a PNG export so the result can be inspected without the 3D canvas;
- an Experiment-id handoff to Minecraft Lab.

What this app will not ask the founder to do: serialize Generate clicks, retry a save “once and move on,” or launch Minecraft from this workbench.

## 2. Customer request

TODO: Phase 04 fills this section if a relationship agent is assigned. Apps have no Isolation Demo customer.

## 3. Producer response

TODO: Phase 05 fills this section.
