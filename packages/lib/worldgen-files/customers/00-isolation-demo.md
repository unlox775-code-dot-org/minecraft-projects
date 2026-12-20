# Customer: isolation demo

Standing human customer for `packages/lib/worldgen-files`. A founder or developer operates this package alone, without Fast Preview Lab or Minecraft Lab.

## 1. Producer's initial understanding of the customer

The Isolation Demo is the factory floor for this package. Its customer is a founder or developer who needs to see, with their own hands, that worldgen-files can list biomes, read a vanilla biome as a whole place, write a pack from an idea, and explain the written files.

This customer launches `make -C packages/lib/worldgen-files demo` on a desktop machine and uses a local browser page. It does not open Fast Preview Lab or Minecraft Lab. It imports the same public functions those apps will import.

What this customer is expected to pass:

- Minecraft version
- pack folder, defaulting to the local vanilla cache for reads
- biome name, after the operator picks or types one
- Biome Idea and optional base biome when writing a pack

What this customer is expected to receive:

- biome names and labels
- a Vanilla Biome Card covering hills, colors, weather, surface, vegetation, features, carvers, spawn settings, 3D geometry, placement, and contributing files
- written pack files and guess notes
- a pack explanation with role labels and any missing references
- structured failures that name the folder, biome, or missing id

Data-mode expectations from the producer side:

- safe default is real read-only vanilla data
- writes default to a sandbox folder labeled SANDBOX
- SAMPLE data appears only as an unmistakable fallback
- the vanilla cache is never a write destination

This customer also needs an agent path: the same focus inputs and outputs without a browser, because pack files and biome cards are already inspectable.

The Isolation Demo is not a second product. It is this package’s standing human customer and package-local runnable target.

## 2. Customer request

TODO: Phase 04 fills this section from the isolation-demo perspective.

## 3. Producer response

TODO: Phase 05 fills this section.
