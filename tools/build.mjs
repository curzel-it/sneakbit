// Production build — bundles the module graph into one content-hashed file
// and assembles a self-contained publish dir (_site/) for the VPS deploy.
//
// Why a build at all: dev and the e2e harness load raw ES modules straight
// from js/ (no build), but production used to cache-bust by pinning
// `?v=<date>` to all ~660 imports via sed. esbuild replaces that: the
// bundle's filename carries a content hash, so caches invalidate
// automatically and only when the bytes change, and first load drops from
// 112 module fetches to one.
//
//   node tools/build.mjs        # writes _site/
//
// Runtime asset/data loads (./data/*.json, assets/*) are fetched against the
// document base, not bundled — so they're copied verbatim into _site/
// alongside the rewritten game shell (root index.html) and the account page.
// The only devDependency is esbuild; everything else is node: built-ins.

import * as esbuild from "esbuild";
import { rmSync, cpSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { appVersionDefine } from "./appVersionDefine.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..");
const OUT_DIR = join(REPO_ROOT, "_site");

// The mobile and Mac apps play musicbox natively, so --native leaves its web build out.
const NATIVE = process.argv.includes("--native");
const withoutWebMusic = {
  name: "without-web-music",
  setup(b) {
    b.onResolve({ filter: /musicbox\/web\/index\.js$/ }, () => ({ path: "musicbox", namespace: "absent" }));
    b.onLoad({ filter: /.*/, namespace: "absent" }, () => ({ contents: "export {};" }));
  },
};

// Top-level entries that must NOT ship: source modules (bundled instead),
// tooling, tests, the server, VCS/CI/editor metadata, and dev cruft. Anything
// else at the repo root (data/, assets/, docs/, favicon, …) is copied as-is,
// so a newly added runtime asset ships without touching this script.
const DENYLIST = new Set([
  "js", "tests", "tools", "server", "node_modules", "docs",
  ".git", ".github", ".claude", "venv", "__pycache__", "_site",
  ".gitignore", "package.json", "package-lock.json",
  // Desktop (Electron/Steam) wrapper — built separately, never part of the web bundle.
  "electron", "dist",
  // iOS / Android app wrappers — built separately (npm run build-ios /
  // build-android), never part of the web bundle.
  "ios", "android",
  // Build scratch + Steam packaging scratch — never runtime assets.
  "temp", "build",
  // The depot ids @curzel-it/steam-tools uploads with. Not a secret, and not a
  // runtime asset either: copying it here published it at the site root and packed
  // it into app.asar, where it made the three platforms' archives differ by
  // whenever each was last built — which is exactly what the upload's same-build
  // guard is watching for.
  "steam.config.json",
  // Google Play release credentials for npm run playstore.
  "play-service-account.json",
]);

function isDenied(name) {
  if (DENYLIST.has(name)) return true;
  // Any dotenv file (.env, .env.local, .env.production, …) holds secrets and
  // must never ship — match the whole family, not just the literal ".env".
  if (name === ".env" || name.startsWith(".env.")) return true;
  // Docs/dev cruft — never part of the runtime.
  if (name.endsWith(".log") || name.endsWith(".py") || name.endsWith(".md")) return true;
  return false;
}

// Rewrite a `from` substring to `to` in an already-copied _site/ HTML file, in
// place. Throws if the marker isn't found (entry path drifted) so a silent
// no-op can't ship a page pointing at a non-existent raw module.
function rewriteScript(htmlPath, from, to) {
  const src = readFileSync(htmlPath, "utf8");
  const out = src.replace(from, to);
  if (out === src) throw new Error(`build: '${from}' not found in ${htmlPath} (script tag changed?)`);
  writeFileSync(htmlPath, out);
}

async function build() {
  rmSync(OUT_DIR, { recursive: true, force: true });

  const result = await esbuild.build({
    // Entries: the game shell (js/main.js, loaded by /) and the account UI
    // (js/siteAccount.js, loaded by /account/). Both must be bundled because
    // js/ is denylisted from _site/ — raw module loads would 404 in
    // production.
    entryPoints: [
      join(REPO_ROOT, "js/main.js"),
      join(REPO_ROOT, "js/siteAccount.js"),
    ],
    bundle: true,
    plugins: NATIVE ? [withoutWebMusic] : [],
    format: "esm",
    minify: true,
    sourcemap: true,
    target: "es2022",
    define: appVersionDefine,
    entryNames: "[name]-[hash]",
    // Code-splitting so the two entries share one copy of the modules they
    // both pull in (and any dynamic import lands in its own lazy chunk)
    // instead of duplicating them. Chunk filenames are content-hashed.
    splitting: true,
    chunkNames: "chunk-[hash]",
    outdir: OUT_DIR,
    metafile: true,
    logLevel: "info",
  });

  // Find each hashed entry output (the .js, not its .map) from the metafile.
  const bundleFor = (entryPoint) => {
    const entry = Object.entries(result.metafile.outputs)
      .find(([, o]) => o.entryPoint === entryPoint);
    if (!entry) throw new Error(`build: could not locate ${entryPoint} output in metafile`);
    return entry[0].split("/").pop(); // e.g. main-AB12CD34.js
  };
  const bundleName = bundleFor("js/main.js");
  const siteBundle = bundleFor("js/siteAccount.js");

  // Copy every shippable top-level entry into _site/ verbatim — including the
  // game shell (root index.html), the account page, and the /play/ redirect
  // stub. The two pages with module scripts are rewritten in place below.
  const { readdirSync } = await import("node:fs");
  for (const name of readdirSync(REPO_ROOT)) {
    if (isDenied(name)) continue;
    cpSync(join(REPO_ROOT, name), join(OUT_DIR, name), { recursive: true });
  }

  // Rewrite each page's raw module <script src> to its hashed bundle. The game
  // shell is served at root; the account page carries <base href="/">, so
  // `./<bundle>` resolves to root where esbuild wrote it either way.
  rewriteScript(join(OUT_DIR, "index.html"), "./js/main.js", `./${bundleName}`);
  rewriteScript(join(OUT_DIR, "account", "index.html"), "./js/siteAccount.js", `./${siteBundle}`);
  rewriteScript(join(OUT_DIR, "delete-account", "index.html"), "./js/siteAccount.js", `./${siteBundle}`);

  console.log(`\nbuilt _site/ — game ${bundleName}, account ${siteBundle}`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
