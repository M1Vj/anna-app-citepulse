import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export const PLUGIN = fileURLToPath(new URL("../../executas/citepulse-node/dist/citepulse-plugin.mjs", import.meta.url));
const OFFLINE = fileURLToPath(new URL("./offline-preload.mjs", import.meta.url));

export interface Frame {
  jsonrpc?: string;
  id?: string | number | null;
  result?: any;
  error?: { code: number; message: string };
}

export interface PluginProcess {
  child: ChildProcessWithoutNullStreams;
  /** Every stdout line, verbatim, in arrival order. */
  lines: string[];
  stderr: () => string;
  write: (line: string) => void;
  request: (method: string, params?: unknown) => Promise<Frame>;
  next: () => Promise<Frame>;
  exit: () => Promise<number | null>;
}

export function startPlugin({ offline = true }: { offline?: boolean } = {}): PluginProcess {
  const child = spawn(process.execPath, [...(offline ? ["--import", OFFLINE] : []), PLUGIN], { stdio: "pipe" });
  const lines: string[] = [];
  const byId = new Map<string | number, (frame: Frame) => void>();
  const anonymous: ((frame: Frame) => void)[] = [];
  const unclaimed: Frame[] = [];
  let errorOutput = "";
  let nextId = 1;
  child.stderr.on("data", (chunk) => { errorOutput += String(chunk); });
  createInterface({ input: child.stdout }).on("line", (line) => {
    lines.push(line);
    const frame = JSON.parse(line) as Frame;
    const waiting = frame.id != null ? byId.get(frame.id) : undefined;
    if (waiting) {
      byId.delete(frame.id!);
      waiting(frame);
    } else if (anonymous.length) anonymous.shift()!(frame);
    else unclaimed.push(frame);
  });
  const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
  return {
    child,
    lines,
    stderr: () => errorOutput,
    write: (line) => { child.stdin.write(`${line}\n`); },
    request(method, params) {
      const id = nextId++;
      return new Promise((resolve) => {
        byId.set(id, resolve);
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) })}\n`);
      });
    },
    next: () => new Promise((resolve) => {
      const ready = unclaimed.shift();
      if (ready) resolve(ready);
      else anonymous.push(resolve);
    }),
    exit() {
      child.stdin.end();
      return exited;
    },
  };
}
