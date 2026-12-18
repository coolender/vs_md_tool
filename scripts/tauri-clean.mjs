import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

function stripTrailingSep(p) {
  return p.length > 3 ? p.replace(/[\\/]+$/, "") : p;
}

function listSubdirs(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join(dir, d.name));
  } catch {
    return [];
  }
}

function expandPrefixVariants(rawPrefix) {
  const clean = stripTrailingSep(path.resolve(rawPrefix));
  const out = new Set();
  const bases = [clean];
  if (process.platform === "win32" && /^[a-zA-Z]:/.test(clean)) {
    const rest = clean.slice(1);
    bases.push(clean[0].toLowerCase() + rest);
    bases.push(clean[0].toUpperCase() + rest);
  }
  for (const b of bases) {
    out.add(b);
    out.add(b.replace(/\\/g, "/"));
  }
  return [...out];
}

function buildRemapFlags() {
  const home = os.homedir();
  const rustupHome = process.env.RUSTUP_HOME || path.join(home, ".rustup");
  const cargoHome = process.env.CARGO_HOME || path.join(home, ".cargo");
  const workspace = process.cwd();

  // Ordered broadest -> most specific so rustc's last matching rule wins.
  const pairs = [
    [home, "/home"],
    [rustupHome, "/rustup"],
    [cargoHome, "/cargo"],
    ...listSubdirs(path.join(cargoHome, "registry", "src")).map((dir) => [
      dir,
      "/cargo/registry/src/crates",
    ]),
    ...listSubdirs(path.join(cargoHome, "git", "checkouts")).map((dir) => [
      dir,
      "/cargo/git/checkouts",
    ]),
    [workspace, "/workspace"],
  ];

  const flags = [];
  const seen = new Set();
  for (const [src, target] of pairs) {
    if (!src) continue;
    for (const variant of expandPrefixVariants(src)) {
      const flag = `--remap-path-prefix=${variant}=${target}`;
      if (!seen.has(flag)) {
        seen.add(flag);
        flags.push(flag);
      }
    }
  }
  return flags;
}

const args = process.argv.slice(2);
const env = { ...process.env };

if (args[0] === "build") {
  const existing = [];
  if (env.CARGO_ENCODED_RUSTFLAGS) {
    existing.push(...env.CARGO_ENCODED_RUSTFLAGS.split("\x1f").filter(Boolean));
  } else if (env.RUSTFLAGS) {
    existing.push(...env.RUSTFLAGS.trim().split(/\s+/).filter(Boolean));
  }
  const merged = [...existing, ...buildRemapFlags()];
  env.CARGO_ENCODED_RUSTFLAGS = merged.join("\x1f");
  delete env.RUSTFLAGS;
}

const tauriBin = require.resolve("@tauri-apps/cli/tauri.js");
const res = spawnSync(process.execPath, [tauriBin, ...args], {
  stdio: "inherit",
  env,
});
if (res.error) {
  console.error(res.error);
  process.exit(1);
}
process.exit(res.status ?? 1);
