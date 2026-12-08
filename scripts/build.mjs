import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const executa = join(root, "executas", "citepulse-node");
const entry = "dist/citepulse-plugin.mjs";
const config = JSON.parse(readFileSync(join(executa, "executa.json"), "utf8"));
const read = (path) => readFileSync(join(root, path));

const { metafile } = await build({
  metafile: true,
  entryPoints: [join(executa, "src", "plugin.ts")],
  outfile: join(executa, entry),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  legalComments: "none",
  logLevel: "warning",
  banner: { js: "#!/usr/bin/env node\n// CitePulse for Anna. MIT License. Bundles fast-xml-parser (MIT); see THIRD_PARTY_NOTICES.md." },
});

// The notice file is derived from what esbuild actually inlined, so it cannot drift from the bundle.
const bundled = new Map();
for (const input of Object.keys(metafile.inputs)) {
  const at = input.lastIndexOf("node_modules/");
  if (at < 0) continue;
  const [scopeOrName, scoped] = input.slice(at + "node_modules/".length).split("/");
  const dir = join(root, input.slice(0, at), "node_modules", scopeOrName.startsWith("@") ? join(scopeOrName, scoped) : scopeOrName);
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const licenseFile = readdirSync(dir).find((name) => /^licen[cs]e(\.md|\.txt)?$/i.test(name));
  bundled.set(pkg.name, {
    version: pkg.version,
    license: pkg.license,
    text: licenseFile ? readFileSync(join(dir, licenseFile), "utf8").trim() : `No license file is published with this package. Declared license: ${pkg.license}.`,
  });
}
const unexpected = [...bundled].filter(([, pkg]) => !/^(MIT|ISC|BSD-[23]-Clause|Apache-2\.0)$/.test(String(pkg.license)));
if (unexpected.length) throw new Error(`Bundled package with an unreviewed license: ${unexpected.map(([name, pkg]) => `${name} (${pkg.license})`).join(", ")}`);
const notices = [
  "# Third-party notices",
  "",
  `The built plugin \`executas/citepulse-node/${entry}\` inlines the packages below. This file is written by \`scripts/build.mjs\` from the bundler's own input list.`,
  ...[...bundled].sort(([a], [b]) => a.localeCompare(b)).flatMap(([name, pkg]) => ["", `## ${name} ${pkg.version} (${pkg.license})`, "", "```text", pkg.text, "```"]),
  "",
].join("\n");
writeFileSync(join(root, "THIRD_PARTY_NOTICES.md"), notices);

const described = spawnSync(process.execPath, [join(executa, entry)], {
  input: `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "describe" })}\n`,
  encoding: "utf8",
  timeout: 20_000,
});
if (described.status !== 0) throw new Error(`Built plugin exited ${described.status}: ${described.stderr}`);
const manifest = JSON.parse(described.stdout).result;
if (manifest.version !== config.version) {
  throw new Error(`Version drift: describe reports ${manifest.version}, executa.json says ${config.version}.`);
}
writeFileSync(join(executa, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

const POSIX_SHIM = `#!/bin/sh
set -eu
: "\${ANNA_NODE_EXECUTABLE:?CitePulse requires the Anna platform Node.js runtime.}"
exec "$ANNA_NODE_EXECUTABLE" "$EXECUTA_HOME/${entry}" "$@"
`;
const WINDOWS_SHIM = `@echo off\r
if "%ANNA_NODE_EXECUTABLE%"=="" (echo CitePulse requires the Anna platform Node.js runtime. 1>&2 & exit /b 2)\r
"%ANNA_NODE_EXECUTABLE%" "%EXECUTA_HOME%\\${entry.replace("/", "\\")}" %*\r
`;
const installManifest = {
  name: config.slug,
  version: config.version,
  runtime: {
    ...config.runtime,
    binary: {
      entrypoint: { default: "bin/citepulse", "windows-x86_64": "bin/citepulse.cmd", "windows-arm64": "bin/citepulse.cmd" },
      permissions: { "bin/citepulse": "0o755" },
    },
  },
};
const files = [
  ["manifest.json", Buffer.from(`${JSON.stringify(installManifest, null, 2)}\n`), 0o644],
  ["bin/citepulse", Buffer.from(POSIX_SHIM), 0o755],
  ["bin/citepulse.cmd", Buffer.from(WINDOWS_SHIM), 0o644],
  [entry, readFileSync(join(executa, entry)), 0o644],
  ["LICENSE", read("LICENSE"), 0o644],
  ["THIRD_PARTY_NOTICES.md", Buffer.from(notices), 0o644],
];

// A fixed mtime and owner keep the archive byte-identical across builds, so Anna's
// content-addressed upload skips artifacts that have not changed.
function tarEntry(name, body, mode) {
  const header = Buffer.alloc(512);
  const field = (value, offset, length) => header.write(value, offset, length, "utf8");
  const octal = (value, offset, length) => field(`${value.toString(8).padStart(length - 1, "0")}\0`, offset, length);
  field(name, 0, 100);
  octal(mode, 100, 8);
  octal(0, 108, 8);
  octal(0, 116, 8);
  octal(body.length, 124, 12);
  octal(0, 136, 12);
  field("        ", 148, 8);
  field("0", 156, 1);
  field("ustar\0" + "00", 257, 8);
  octal(header.reduce((sum, byte) => sum + byte, 0), 148, 7);
  header[155] = 0x20;
  return [header, body, Buffer.alloc((512 - (body.length % 512)) % 512)];
}

const archive = gzipSync(Buffer.concat([...files.flatMap(([name, body, mode]) => tarEntry(name, body, mode)), Buffer.alloc(1024)]), { level: 9 });
const release = join(executa, "release");
rmSync(release, { recursive: true, force: true });
mkdirSync(release, { recursive: true });
const archiveName = `citepulse-${config.version}.tar.gz`;
writeFileSync(join(release, archiveName), archive);

const kib = (bytes) => `${(bytes / 1024).toFixed(1)} KiB`;
console.log(`plugin   executas/citepulse-node/${entry}  ${kib(readFileSync(join(executa, entry)).length)}`);
console.log(`notices  THIRD_PARTY_NOTICES.md  ${[...bundled.keys()].sort().join(", ")}`);
console.log(`manifest executas/citepulse-node/manifest.json  ${manifest.tools.length} tools`);
console.log(`archive  executas/citepulse-node/release/${archiveName}  ${kib(archive.length)}  sha256 ${createHash("sha256").update(archive).digest("hex")}`);
