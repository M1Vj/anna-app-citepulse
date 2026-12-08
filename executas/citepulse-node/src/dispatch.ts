import {
  InvalidInputError, isObject, isToolName, publicError, runTool, type Receipt, type RunOptions, type ToolName,
} from "./core/index.ts";
import { displayBlocks, headline } from "./display.ts";
import { parseReferenceText, type ParsedReferences } from "./references-text.ts";

export const CONTRACT = "citepulse_anna_v1";

/** A caller bug (unknown tool, malformed params). Reported as a JSON-RPC error frame, not a tool result. */
export class ProtocolError extends Error {
  constructor(readonly code: -32601 | -32602, message: string) {
    super(message);
  }
}

export interface ToolData {
  contract: typeof CONTRACT;
  tool: ToolName;
  headline: string;
  receipt: Receipt;
  parsed?: Pick<ParsedReferences, "entries" | "skipped">;
  _display?: { blocks: { type: "markdown"; text: string }[] };
}

export type InvokeResult = { success: true; data: ToolData } | { success: false; error: string };

const INTEGER_FIELDS = new Set(["year", "limit"]);

/** Hosts and models send absent optionals as null or "". Drop those; the core still validates everything that remains. */
function compact(value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === null || item === undefined || (typeof item === "string" && !item.trim())) continue;
    out[key] = INTEGER_FIELDS.has(key) && typeof item === "string" && /^\d{1,4}$/.test(item.trim()) ? Number(item) : item;
  }
  return out;
}

function referenceInput(args: Record<string, unknown>): { input: unknown; parsed?: ParsedReferences } {
  const { references_text: text, references, ...unknown } = args;
  if (Object.keys(unknown).length) {
    throw new InvalidInputError("check_reference_list accepts only references_text or references.");
  }
  if ((text === undefined) === (references === undefined)) {
    throw new InvalidInputError("Provide exactly one of references_text or references.");
  }
  if (text !== undefined) {
    const parsed = parseReferenceText(text);
    return { input: { references: parsed.claims }, parsed };
  }
  return {
    input: { references: Array.isArray(references) ? references.map((item) => isObject(item) ? compact(item) : item) : references },
  };
}

export async function invokeTool(tool: unknown, rawArguments: unknown, options: RunOptions = {}): Promise<InvokeResult> {
  if (!isToolName(tool)) throw new ProtocolError(-32601, `Unknown tool: ${typeof tool === "string" ? tool.slice(0, 80) : typeof tool}`);
  if (rawArguments !== undefined && !isObject(rawArguments)) throw new ProtocolError(-32602, "arguments must be an object.");
  try {
    const args = compact(rawArguments ?? {});
    const { input, parsed } = tool === "check_reference_list" ? referenceInput(args) : { input: args };
    const receipt = await runTool(tool, input, options);
    const display = displayBlocks(receipt, parsed);
    return {
      success: true,
      data: {
        contract: CONTRACT,
        tool,
        headline: headline(receipt),
        receipt,
        ...(parsed ? { parsed: { entries: parsed.entries, skipped: parsed.skipped } } : {}),
        ...(display ? { _display: display } : {}),
      },
    };
  } catch (error) {
    const known = publicError(error);
    if (known.code === "INTERNAL_ERROR") console.error("[citepulse] internal error:", error);
    return { success: false, error: `${known.code}: ${known.message}` };
  }
}
