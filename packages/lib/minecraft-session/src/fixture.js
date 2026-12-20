import path from "node:path";
import { packageRoot } from "./runtime.js";

export function fixturePackPath() {
  return path.join(packageRoot(), "fixtures", "vanilla-fixture-pack");
}
