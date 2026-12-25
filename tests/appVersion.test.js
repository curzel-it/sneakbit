import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

import { appVersionDefine } from "../tools/appVersionDefine.mjs";

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const pkg = JSON.parse(readFileSync(path("../package.json"), "utf8"));

test("the build stamps the package.json version into the game", async () => {
  const result = await esbuild.build({
    entryPoints: [path("../js/appVersion.js")],
    bundle: true,
    format: "esm",
    define: appVersionDefine,
    write: false,
  });
  const source = Buffer.from(result.outputFiles[0].contents).toString("base64");
  const built = await import(`data:text/javascript;base64,${source}`);
  assert.equal(built.APP_VERSION, pkg.version);
});
