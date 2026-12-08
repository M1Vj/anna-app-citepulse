#!/usr/bin/env node
// Swaps the development Executa ids for the ids Anna mints at publish time, in every file that names them.
//
//   node scripts/set-tool-id.mjs status
//   node scripts/set-tool-id.mjs apply tool-yourhandle-citepulse-abcd1234 --skill skill-yourhandle-citepulse-skill-abcd1234
//   node scripts/set-tool-id.mjs reset
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEV = { tool: "tool-dev-citepulse", skill: "skill-dev-citepulse" };
const ID = { tool: /^tool-[a-z0-9][a-z0-9-]{1,80}$/, skill: /^skill-[a-z0-9][a-z0-9-]{1,80}$/ };
const SOURCE = { tool: "executas/citepulse-node/executa.json", skill: "executas/citepulse-skill/executa.json" };
const FILES = {
  tool: ["manifest.json", "bundle/ids.js", SOURCE.tool],
  skill: ["manifest.json", SOURCE.skill],
};
const USAGE = `Usage:
  node scripts/set-tool-id.mjs status
  node scripts/set-tool-id.mjs apply <tool-id> [--skill <skill-id>] [--dry-run]
  node scripts/set-tool-id.mjs reset [--dry-run]

apply   writes the ids Anna minted (shown by \`anna-app executa publish\`) into
        manifest.json, bundle/ids.js and both executa.json files.
reset   restores the development ids (${DEV.tool}, ${DEV.skill}).
status  prints the ids in use and checks that every file agrees.`;

class UsageError extends Error {}

function parse(argv) {
  const options = { root: resolve(dirname(fileURLToPath(import.meta.url)), ".."), dryRun: false, positional: [] };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--skill" || arg === "--root") {
      const value = argv[++index];
      if (!value || value.startsWith("--")) throw new UsageError(`${arg} needs a value.`);
      options[arg.slice(2)] = arg === "--root" ? resolve(value) : value;
    } else if (arg.startsWith("--")) throw new UsageError(`Unknown option ${arg}.`);
    else options.positional.push(arg);
  }
  return options;
}

function current(root) {
  return Object.fromEntries(Object.entries(SOURCE).map(([kind, file]) => {
    const path = join(root, file);
    if (!existsSync(path)) throw new Error(`${file} is missing. Run this from the CitePulse repository.`);
    const id = JSON.parse(readFileSync(path, "utf8")).tool_id;
    if (typeof id !== "string" || !ID[kind].test(id)) throw new Error(`${file} has no valid tool_id (found ${JSON.stringify(id)}).`);
    return [kind, id];
  }));
}

/** Files that should name `id` but do not. An empty list means the repository is consistent. */
function drift(root, kind, id) {
  return FILES[kind].filter((file) => !existsSync(join(root, file)) || !readFileSync(join(root, file), "utf8").includes(`"${id}"`));
}

function swap(root, kind, from, to, dryRun) {
  if (kind === "tool" && to.startsWith("skill-")) throw new UsageError("That is a skill id. Pass it with --skill.");
  if (!ID[kind].test(to)) {
    throw new UsageError(`"${to}" is not a ${kind} id. Expected ${kind}-<handle>-<slug>-<suffix>: lowercase letters, digits and hyphens.`);
  }
  const stale = drift(root, kind, from);
  if (stale.length) {
    throw new Error(`Cannot swap the ${kind} id: ${stale.join(", ")} ${stale.length === 1 ? "does" : "do"} not name "${from}". Fix the mismatch by hand, then run status.`);
  }
  if (from === to) return [];
  for (const file of FILES[kind]) {
    const path = join(root, file);
    if (!dryRun) writeFileSync(path, readFileSync(path, "utf8").replaceAll(`"${from}"`, `"${to}"`));
  }
  return FILES[kind];
}

function main(argv) {
  const options = parse(argv);
  const [command, toolId, ...extra] = options.positional;
  const { root, dryRun } = options;
  const now = current(root);

  if (command === "status" && !toolId) {
    const problems = [...drift(root, "tool", now.tool).map((file) => `${file} does not name ${now.tool}`),
      ...drift(root, "skill", now.skill).map((file) => `${file} does not name ${now.skill}`)];
    console.log(`tool   ${now.tool}${now.tool === DEV.tool ? "  (development id)" : ""}`);
    console.log(`skill  ${now.skill}${now.skill === DEV.skill ? "  (development id)" : ""}`);
    for (const problem of problems) console.error(`mismatch: ${problem}`);
    return problems.length ? 1 : 0;
  }

  let target;
  if (command === "apply" && toolId && !extra.length) target = { tool: toolId, skill: options.skill ?? now.skill };
  else if (command === "reset" && !toolId && !options.skill) target = DEV;
  else throw new UsageError(command ? `Wrong arguments for "${command}".` : "No command given.");

  // Validate both ids before touching any file, so a bad skill id cannot leave a half-applied swap.
  for (const kind of ["tool", "skill"]) swap(root, kind, now[kind], target[kind], true);
  const changed = new Set(["tool", "skill"].flatMap((kind) => swap(root, kind, now[kind], target[kind], dryRun)));

  if (!changed.size) {
    console.log("Already set. Nothing changed.");
    return 0;
  }
  console.log(`${dryRun ? "Would update" : "Updated"}: ${[...changed].join(", ")}`);
  if (now.tool !== target.tool) console.log(`tool   ${now.tool} -> ${target.tool}`);
  if (now.skill !== target.skill) console.log(`skill  ${now.skill} -> ${target.skill}`);
  if (!dryRun) console.log("Next: pnpm build && pnpm validate && pnpm test");
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(`error: ${error.message}`);
  if (error instanceof UsageError) console.error(`\n${USAGE}`);
  process.exitCode = error instanceof UsageError ? 2 : 1;
}
