import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { genres } from "musicbox/node";

import { GENRES, packSong, songAfter, unpackSong } from "../js/musicStation.js";
import { OPENER_MUSICBOX } from "../js/musicOpener.js";

test("every genre on the station is one musicbox has", async () => {
  const known = new Set((await genres()).map((g) => g.name));
  for (const name of GENRES) assert.ok(known.has(name), name);
});

test("songs are numbered from the one a launch opens with", () => {
  assert.equal(songAfter("s:1", "sneakbit"), "s:1:1");
  assert.equal(songAfter("s:1", "s:1:1"), "s:1:2");
});

test("a kept song is read back only by the musicbox that measured it", () => {
  const stored = packSong({ seed: "a", levels: "b" }, "one");
  assert.deepEqual(unpackSong(stored, "one"), { seed: "a", levels: "b" });
  assert.equal(unpackSong(stored, "two"), null);
  assert.equal(unpackSong("nonsense", "one"), null);
});

test("the shipped opener was measured by the musicbox installed (node tools/musicOpener.mjs)", () => {
  const lock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));
  assert.equal(OPENER_MUSICBOX, lock.packages["node_modules/musicbox"].resolved.split("#").pop());
});
