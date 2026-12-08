import { TOOL_ID } from "./ids.js";

export const CONTRACT = "citepulse_anna_v1";
export const TOOL_TIMEOUT_MS = 60_000;

const MESSAGES = {
  not_connected: "CitePulse is open outside Anna, so it cannot reach its tool. Open it from your Anna dashboard to run an audit.",
  UPSTREAM_UNAVAILABLE: "The scholarly registries did not answer, so nothing was checked. Try again in a minute.",
  UPSTREAM_TIMEOUT: "The registries took too long to answer. Try again, or audit a shorter list.",
  INTERNAL_ERROR: "CitePulse stopped on an internal error. Try again.",
  RUNTIME_UNSUPPORTED: "The Anna agent on this machine runs a Node.js version CitePulse cannot use. Update the agent.",
  tool_timeout: "The audit ran past Anna's time limit. Try a shorter list.",
  timeout: "The audit ran past Anna's time limit. Try a shorter list.",
  agent_unavailable: "Your Anna agent is offline, so the CitePulse tool could not run. Start the agent and try again.",
  agent_waking: "Your Anna agent is still starting. Wait a few seconds and try again.",
  executa_unavailable: "The CitePulse tool is not running on your Anna agent yet. Wait a few seconds and try again.",
  executa_not_deployed: "The CitePulse tool is still being installed on your Anna agent. Try again shortly.",
  permission_denied: "Anna refused the call to the CitePulse tool. Reinstall the app so the tool is linked to it.",
  DENIED: "Anna refused the call to the CitePulse tool. Reinstall the app so the tool is linked to it.",
  rate_limited: "Too many requests in a short time. Wait a moment and try again.",
  bad_response: "The CitePulse tool answered in a format this window does not understand. Update the app and try again.",
};
const RETRYABLE = new Set([
  "UPSTREAM_UNAVAILABLE", "UPSTREAM_TIMEOUT", "INTERNAL_ERROR", "tool_timeout", "timeout", "agent_unavailable",
  "agent_waking", "executa_unavailable", "executa_not_deployed", "rate_limited",
  "bad_response",
]);
const TOOL_CODE = /\b(INVALID_INPUT|UPSTREAM_UNAVAILABLE|UPSTREAM_TIMEOUT|INTERNAL_ERROR|RUNTIME_UNSUPPORTED):\s*([\s\S]*)$/;

export class HostError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "HostError";
    this.code = code;
    this.retryable = RETRYABLE.has(code);
  }
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value) => (typeof value === "string" ? value : "");

/** Turns anything the host or the tool can throw into one error with a message fit to show a person. */
export function toHostError(failure) {
  if (failure instanceof HostError) return failure;
  const detail = isObject(failure) ? failure : { message: text(failure) };
  const raw = text(detail.message) || text(detail.error) || text(detail.error?.message);
  const toolCode = TOOL_CODE.exec(raw);
  if (toolCode) {
    const [, code, message] = toolCode;
    return new HostError(code, code === "INVALID_INPUT" ? message.trim() || "That input was not accepted." : MESSAGES[code]);
  }
  const code = text(detail.code) || text(detail.error?.code) || "tool_failed";
  return new HostError(code, MESSAGES[code] ?? (raw.slice(0, 300) || "The CitePulse tool failed without saying why."));
}

/**
 * Anna hands back the plugin payload directly in production; the local harness and older hosts
 * wrap it in one or two `{ success, data }` envelopes. Accept each of them.
 */
export function unwrap(raw, tool) {
  let value = raw;
  for (let depth = 0; depth < 4 && isObject(value); depth++) {
    if (value.contract === CONTRACT && isObject(value.receipt)) {
      const { receipt } = value;
      if (value.tool !== tool || receipt.tool !== tool || typeof value.headline !== "string"
        || receipt.schema_version !== "citepulse_receipt_v1" || typeof receipt.receipt_sha256 !== "string"
        || !/^[0-9a-f]{64}$/.test(receipt.receipt_sha256) || !isObject(receipt.input) || !isObject(receipt.result)
        || !Array.isArray(receipt.sources) || !Array.isArray(receipt.not_tested)) break;
      return value;
    }
    if (value.success === false || (value.error && value.data === undefined && value.result === undefined)) throw toHostError(value);
    value = value.data ?? value.result;
  }
  throw new HostError("bad_response", MESSAGES.bad_response);
}

export function createHost(anna) {
  const need = () => {
    if (!anna) throw new HostError("not_connected", MESSAGES.not_connected);
    return anna;
  };
  return {
    connected: Boolean(anna),

    async invoke(tool, args) {
      let raw;
      try {
        raw = await need().tools.invoke({ tool_id: TOOL_ID, method: tool, args, timeoutMs: TOOL_TIMEOUT_MS });
      } catch (failure) {
        throw toHostError(failure);
      }
      return unwrap(raw, tool);
    },

    /**
     * Resolves to the stored value, or null when the key is absent. Anna answers
     * `{ value, exists }`; the test harness answers with the bare value. Every record
     * this app stores carries a `v` field, which tells the two apart.
     */
    async load(key) {
      const found = await need().storage.get({ key });
      if (!isObject(found) || "v" in found) return found ?? null;
      if (found.exists === false) return null;
      return "value" in found ? found.value ?? null : null;
    },

    async save(key, value) {
      await need().storage.set({ key, value });
    },

    async remove(key) {
      try {
        await need().storage.delete({ key });
      } catch (failure) {
        if (text(failure?.code) !== "not_found") throw failure;
      }
    },

    async setTitle(title) {
      try {
        await anna?.window?.set_title({ title: title.slice(0, 120) });
      } catch {
        // The title is decoration; a host that refuses it must not break an audit.
      }
    },
  };
}
