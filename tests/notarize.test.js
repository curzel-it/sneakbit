import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { checkVerdict, submitArguments } from "../tools/notarize.mjs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

test("the app is submitted with the App Store Connect key, waiting for the answer", () => {
  const args = submitArguments("/tmp/app.zip", { ASC_KEY_ID: "KEY", ASC_ISSUER_ID: "ISSUER", ASC_KEY_PATH: "/keys/key.p8" });
  assert.deepEqual(args.slice(0, 4), ["notarytool", "submit", "/tmp/app.zip", "--wait"]);
  assert.equal(args[args.indexOf("--key") + 1], "/keys/key.p8");
  assert.equal(args[args.indexOf("--key-id") + 1], "KEY");
  assert.equal(args[args.indexOf("--issuer") + 1], "ISSUER");
});

test("only an accepted app passes", () => {
  assert.doesNotThrow(() => checkVerdict('{"id":"1","status":"Accepted"}'));
  assert.throws(() => checkVerdict('{"id":"abc","status":"Invalid"}'), /Invalid for abc/);
  assert.throws(() => checkVerdict('{"id":"abc","status":"In Progress"}'), /In Progress/);
});

test("dist signs with a real identity, then notarizes", () => {
  assert.notEqual(pkg.build.mac.identity, "-");
  assert.equal(pkg.build.mac.forceCodeSigning, true);
  assert.match(pkg.scripts.dist, /electron-builder .*--mac.* && node tools\/notarize\.mjs$/);
});
