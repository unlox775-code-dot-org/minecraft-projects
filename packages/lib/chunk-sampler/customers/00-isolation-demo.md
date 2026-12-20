# Customer: isolation demo

Standing human customer for `packages/lib/chunk-sampler`. A founder or developer operates this package alone, without Fast Preview Lab or Minecraft Lab.

## 1. Producer's initial understanding of the customer

The Isolation Demo is the factory floor for chunk-sampler. The customer is a founder or developer sitting at a development machine who needs to see generation work without opening Fast Preview Lab, Minecraft Lab, or a Minecraft client window.

This customer is not another product. The demo lives inside this package, calls the same public operations production customers call, and is documented here so the package can be operated by itself.

What this customer needs from chunk-sampler:

- Check whether the local machine can generate: matching JDK, downloaded game files, and accepted EULA. `prepareRuntime(minecraftVersion, cachePath)` is the call that answers that.
- Point at a pack folder, a seed, and a region, then run `generateBlockVolume` and see the blocks Minecraft would place.
- Run `sweepSeeds` and keep every seed visible, including failures and sequence gaps.
- Inspect a finished volume without treating internal request ids as the product: block id at X/Y/Z, surface height, block counts, generation time.
- See a named failure when generation cannot finish, including pack folder, seed, and region.
- Operate the same work from an agent path with no browser, using a written volume file as the machine-readable output.

The producer will give this customer a package-local web page launched by `make -C packages/lib/chunk-sampler demo`, plus `demo-agent` commands for the no-browser path. The page has Generate, Seed Sweep, Runtime, and Details. The safe default is a fixture pack labeled SAMPLE DATA. A real pack folder is labeled REAL PACK. Optional volume and PNG export writes only to a sandbox folder labeled SANDBOX WRITE.

This customer does not ask the package to draw the Fast Preview 3D orbit view, start Minecraft, write a Biome Pack, or save experiments. Those jobs belong to other selected products. The demo may show a top-down Block Map so the volume is visible; that map is part of the factory floor, not a UI package.

Assumptions: the operator may start with missing runtime setup. The demo must name the missing JDK, game files, or EULA. Fixture data is a fallback so the page can open; the operator can point Pack folder at a real Biome Pack.

## 2. Customer request

TODO: Phase 04 fills this section from the isolation-demo perspective.

## 3. Producer response

TODO: Phase 05 fills this section.
