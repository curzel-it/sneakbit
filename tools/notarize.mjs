#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { loadReleaseEnv, localPath } from "./releaseEnv.mjs";

const PACKAGED_APP = localPath("dist/mac-arm64/SneakBit.app");
const KEYS = ["ASC_KEY_ID", "ASC_ISSUER_ID", "ASC_KEY_PATH"];

/** @param {string} zip @param {Record<string, string>} env */
export function submitArguments(zip, env) {
  return [
    "notarytool", "submit", zip, "--wait", "--timeout", "30m", "--output-format", "json",
    "--key", localPath(env.ASC_KEY_PATH), "--key-id", env.ASC_KEY_ID, "--issuer", env.ASC_ISSUER_ID,
  ];
}

/** Throws unless Apple accepted the app. @param {string} output what `notarytool submit` printed */
export function checkVerdict(output) {
  const { id, status } = JSON.parse(output);
  if (status !== "Accepted") throw new Error(`Apple answered ${status} for ${id}; see xcrun notarytool log ${id}`);
}

/** @param {string} app */
const isNotarized = (app) => spawnSync("xcrun", ["stapler", "validate", app]).status === 0;

/** Has Apple clear a signed Mac app and staples the ticket to it; one already cleared is left alone. @param {string} app */
export function notarize(app) {
  if (!existsSync(app)) throw new Error(`no app at ${app}`);
  if (isNotarized(app)) {
    console.log(`already notarized: ${app}`);
    return;
  }
  const env = loadReleaseEnv(KEYS, ["ASC_KEY_PATH"]);
  const temp = mkdtempSync(join(tmpdir(), "sneakbit-notarize-"));
  try {
    const zip = join(temp, "app.zip");
    run("ditto", ["-c", "-k", "--keepParent", app, zip]);
    console.log("waiting for Apple to notarize the Mac app");
    checkVerdict(run("xcrun", submitArguments(zip, env)));
    run("xcrun", ["stapler", "staple", app]);
    console.log(`notarized and stapled: ${app}`);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** @param {string} command @param {string[]} args */
function run(command, args) {
  const { status, error, stdout, stderr } = spawnSync(command, args, { encoding: "utf8" });
  if (status !== 0) throw new Error(`${command} ${args[0]} ${error?.message ?? `exited ${status}`}: ${stderr || stdout}`);
  return stdout;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    notarize(process.argv[2] ? resolve(process.argv[2]) : PACKAGED_APP);
  } catch (error) {
    console.error(`notarize: ${error.message}`);
    process.exitCode = 1;
  }
}
