import { createInterface } from "node:readline";
import process from "node:process";
import { isObject } from "./core/index.ts";
import { MANIFEST } from "./describe.ts";
import { invokeTool, ProtocolError } from "./dispatch.ts";

type Id = string | number | null;

const MAX_REQUEST_CHARS = 1_000_000;
const SHUTDOWN_GRACE_MS = 4000;
const shutdown = new AbortController();
const inFlight = new Set<Promise<void>>();
const runtimeProblem = typeof AbortSignal.any === "function" && globalThis.crypto?.subtle
  ? ""
  : `CitePulse needs Node.js 20.3 or newer; this is ${process.version}.`;

// stdout carries protocol frames only. Anything else a dependency prints goes to stderr.
console.log = console.info = console.debug = (...values: unknown[]) => console.error(...values);

function send(frame: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...frame })}\n`);
}

function fail(id: Id, code: number, message: string): void {
  send({ id, error: { code, message } });
}

async function handle(method: string, params: unknown): Promise<unknown> {
  switch (method) {
    case "initialize":
      return { protocolVersion: "2.0", server_info: { name: MANIFEST.name, version: MANIFEST.version }, capabilities: {} };
    case "describe":
      return MANIFEST;
    case "health":
      return {
        status: runtimeProblem ? "error" : "ready",
        message: runtimeProblem,
        details: { version: MANIFEST.version, node: process.version, in_flight: inFlight.size },
      };
    case "invoke": {
      if (!isObject(params)) throw new ProtocolError(-32602, "invoke params must be an object with tool and arguments.");
      if (runtimeProblem) return { success: false, error: `RUNTIME_UNSUPPORTED: ${runtimeProblem}` };
      const started = Date.now();
      const result = await invokeTool(params.tool, params.arguments, { signal: shutdown.signal });
      return { ...result, duration_ms: Date.now() - started };
    }
    default:
      throw new ProtocolError(-32601, `Method not found: ${method.slice(0, 80)}`);
  }
}

function receive(line: string): void {
  if (line.length > MAX_REQUEST_CHARS) return fail(null, -32600, "Request exceeds 1 MB.");
  let request: unknown;
  try {
    request = JSON.parse(line);
  } catch {
    return fail(null, -32700, "Parse error: each line must be one JSON object.");
  }
  const id: Id = isObject(request) && (typeof request.id === "string" || typeof request.id === "number") ? request.id : null;
  if (!isObject(request) || request.jsonrpc !== "2.0" || typeof request.method !== "string") {
    return fail(id, -32600, "Invalid request: expected a JSON-RPC 2.0 object with a method.");
  }
  const notification = !("id" in request);
  const work = handle(request.method, request.params).then(
    (result) => { if (!notification) send({ id, result }); },
    (error: unknown) => {
      if (notification) return;
      if (error instanceof ProtocolError) return fail(id, error.code, error.message);
      console.error("[citepulse] unexpected failure:", error);
      fail(id, -32603, "Internal error.");
    },
  ).finally(() => inFlight.delete(work));
  inFlight.add(work);
}

let closing = false;
function close(reason: string): void {
  if (closing) return;
  closing = true;
  console.error(`[citepulse] shutting down (${reason})`);
  const exit = () => process.stdout.write("", () => process.exit(0));
  const timer = setTimeout(() => {
    shutdown.abort();
    void Promise.allSettled(inFlight).then(exit);
  }, reason === "stdin closed" ? SHUTDOWN_GRACE_MS * 8 : 0);
  void Promise.allSettled(inFlight).then(() => {
    clearTimeout(timer);
    exit();
  });
}

process.stdout.on("error", () => process.exit(0));
process.on("SIGTERM", () => close("SIGTERM"));
process.on("SIGINT", () => close("SIGINT"));
process.on("uncaughtException", (error) => {
  console.error("[citepulse] uncaught exception:", error);
  process.exit(1);
});
process.on("unhandledRejection", (error) => {
  console.error("[citepulse] unhandled rejection:", error);
  process.exit(1);
});

createInterface({ input: process.stdin, crlfDelay: Infinity })
  .on("line", (raw) => {
    const line = raw.trim();
    if (line) receive(line);
  })
  .on("close", () => close("stdin closed"));

console.error(`[citepulse] ${MANIFEST.display_name} v${MANIFEST.version} ready on Node ${process.version}`);
