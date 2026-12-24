// Writes js/musicOpener.js: the first launch's song with its levels, measured by
// the musicbox the lockfile pins. Run after every musicbox update.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { levels } from "musicbox/node";
import { GENRES, LENGTH, OPENER_SEED } from "../js/musicStation.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const lock = JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8"));
const sha = lock.packages["node_modules/musicbox"].resolved.split("#").pop();
const measured = await levels(OPENER_SEED, { genres: [...GENRES], length: [...LENGTH] });

writeFileSync(join(ROOT, "js/musicOpener.js"), `// Written by tools/musicOpener.mjs.
export const OPENER_MUSICBOX = "${sha}";
export const OPENER = Object.freeze({
  seed: "${OPENER_SEED}",
  levels:
    "${measured}",
});
`);
console.log(`measured "${OPENER_SEED}" with musicbox ${sha.slice(0, 7)}`);
