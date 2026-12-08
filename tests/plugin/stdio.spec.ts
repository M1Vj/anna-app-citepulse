import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { canonicalJson } from "../../executas/citepulse-node/src/core/index.ts";
import { DOWN_DOI, GOOD_DOI, GOOD_TITLE, MISSING_DOI, RETRACTED_DOI, WORK_ID } from "../helpers/registry.mjs";
import { startPlugin, type PluginProcess } from "../helpers/stdio.ts";

const committedManifest = JSON.parse(readFileSync(new URL("../../executas/citepulse-node/manifest.json", import.meta.url), "utf8"));
const executa = JSON.parse(readFileSync(new URL("../../executas/citepulse-node/executa.json", import.meta.url), "utf8"));

let plugin: PluginProcess | undefined;
const start = () => (plugin = startPlugin());
afterEach(async () => {
  await plugin?.exit();
  plugin = undefined;
});

function digestOf(receipt: Record<string, unknown>): string {
  const { receipt_sha256: _digest, ...payload } = receipt;
  return createHash("sha256").update(canonicalJson(payload)).digest("hex");
}

describe("lifecycle methods", () => {
  it("describes four tools with flat Executa parameters", async () => {
    const { result } = await start().request("describe");
    expect(result.name).toBe("citepulse");
    expect(result.version).toBe(executa.version);
    expect(result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      "verify_doi_and_citation", "check_reference_list", "search_papers_structured", "citation_graph_expand",
    ]);
    for (const tool of result.tools) {
      expect(tool.description.length).toBeGreaterThan(40);
      expect(tool.timeout).toBeGreaterThan(30);
      expect(tool).not.toHaveProperty("input_schema");
      for (const parameter of tool.parameters) {
        expect(parameter).toMatchObject({ name: expect.any(String), description: expect.any(String), required: expect.any(Boolean) });
        expect(["string", "integer", "number", "boolean", "array", "object"]).toContain(parameter.type);
      }
    }
    expect(result).not.toHaveProperty("credentials");
    expect(result).not.toHaveProperty("host_capabilities");
  });

  it("keeps the committed protocol manifest in step with describe", async () => {
    const { result } = await start().request("describe");
    expect(committedManifest).toEqual(result);
  });

  it("answers initialize and health", async () => {
    const running = start();
    const initialized = await running.request("initialize", { protocolVersion: "2.0" });
    expect(initialized.result).toEqual({ protocolVersion: "2.0", server_info: { name: "citepulse", version: executa.version }, capabilities: {} });
    const health = await running.request("health");
    expect(health.result.status).toBe("ready");
    expect(health.result.details.version).toBe(executa.version);
  });
});

describe("invoke", () => {
  it("verifies a DOI and returns a receipt whose digest can be recomputed", async () => {
    const { result } = await start().request("invoke", {
      tool: "verify_doi_and_citation",
      arguments: { doi: `https://doi.org/${GOOD_DOI}`, title: GOOD_TITLE, authors: ["Ana-Maria García"], year: 2022 },
      context: { user_id: "u1" },
    });
    expect(result.success).toBe(true);
    expect(result.duration_ms).toEqual(expect.any(Number));
    const { data } = result;
    expect(data.contract).toBe("citepulse_anna_v1");
    expect(data.headline).toBe(`VERIFIED: Café citations & reproducible science (2022)`);
    expect(data.receipt.schema_version).toBe("citepulse_receipt_v1");
    expect(data.receipt.input.doi).toBe(GOOD_DOI);
    expect(data.receipt.result).toMatchObject({
      verdict: "verified", is_retracted: false,
      field_status: { title: "match", authors: "match", year: "match", venue: "not_claimed" },
    });
    expect(data.receipt.receipt_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(digestOf(data.receipt)).toBe(data.receipt.receipt_sha256);
  });

  it("flags a retracted work, a mismatch, a missing DOI and an unreachable registry", async () => {
    const running = start();
    const verify = (args: Record<string, unknown>) => running.request("invoke", { tool: "verify_doi_and_citation", arguments: args });
    const [retracted, mismatch, missing, down] = await Promise.all([
      verify({ doi: RETRACTED_DOI }),
      verify({ doi: GOOD_DOI, year: 2019, authors: ["Somebody Else"] }),
      verify({ doi: MISSING_DOI }),
      verify({ doi: DOWN_DOI }),
    ]);
    expect(retracted.result.data.receipt.result).toMatchObject({ verdict: "retracted", is_retracted: true });
    expect(retracted.result.data.headline).toMatch(/^RETRACTED: /);
    expect(mismatch.result.data.receipt.result).toMatchObject({
      verdict: "mismatch", field_status: { year: "mismatch", authors: "mismatch" },
    });
    expect(missing.result.data.receipt.result).toMatchObject({ verdict: "not_found", canonical: null });
    expect(down.result).toMatchObject({ success: false, error: expect.stringMatching(/^UPSTREAM_UNAVAILABLE: /) });
    expect(down.result.error).not.toMatch(/https?:|stack|at \w+ \(/);
  });

  it("keeps auditing a list when the registries fail for one entry", async () => {
    const { result } = await start().request("invoke", { tool: "check_reference_list", arguments: { references: [DOWN_DOI, GOOD_DOI] } });
    expect(result.success).toBe(true);
    expect(result.data.receipt.result.status).toBe("partial");
    expect(result.data.receipt.result.references.map((reference: { verdict: string }) => reference.verdict)).toEqual(["unavailable", "verified"]);
    expect(result.data.receipt.result.references[0].flags).toEqual(["upstream_unavailable"]);
  });

  it("audits pasted bibliography text in one receipt", async () => {
    const references_text = [
      "References",
      "",
      `[1] García, A.-M., & Tan, K. (2022). Café citations & reproducible science. Journal of Citations, 3(2), 100–108. https://doi.org/${GOOD_DOI}`,
      `[2] Ashby, R. (2011). Miracle outcomes from a twelve-patient cohort. Annals of Small Samples. doi:${RETRACTED_DOI}`,
      `[3] Okafor, L. M. (2023). Entangled transformers for instant protein folding. Nature, 618, 211–219. https://doi.org/${MISSING_DOI}`,
      "[4] see above",
    ].join("\n");
    const { result } = await start().request("invoke", { tool: "check_reference_list", arguments: { references_text } });
    expect(result.success).toBe(true);
    const { data } = result;
    expect(data.receipt.result.total).toBe(3);
    expect(data.receipt.result.summary).toMatchObject({ verified: 1, retracted: 1, not_found: 1 });
    expect(data.receipt.result.references.map((reference: { flags: string[] }) => reference.flags)).toEqual([
      [], ["retracted_reference"], ["potentially_fabricated_reference"],
    ]);
    expect(data.parsed.entries.map((entry: { parsed_by: string }) => entry.parsed_by)).toEqual(["doi", "doi", "doi"]);
    expect(data.parsed.skipped).toEqual([expect.objectContaining({ position: 4, raw: "see above" })]);
    expect(data.headline).toBe("3 references: 1 verified · 1 not found · 1 retracted");
    expect(digestOf(data.receipt)).toBe(data.receipt.receipt_sha256);
  });

  it("accepts structured references and tolerates null optionals from the host", async () => {
    const { result } = await start().request("invoke", {
      tool: "check_reference_list",
      arguments: { references: [GOOD_DOI, { doi: RETRACTED_DOI, title: null, year: "2011", venue: "" }], references_text: null },
    });
    expect(result.success).toBe(true);
    expect(result.data.receipt.input.references).toEqual([{ doi: GOOD_DOI }, { doi: RETRACTED_DOI, year: 2011 }]);
    expect(result.data.receipt.result.summary).toMatchObject({ verified: 1, retracted: 1 });
    expect(result.data).not.toHaveProperty("parsed");
  });

  it("searches and expands a citation graph", async () => {
    const running = start();
    const [search, graph] = await Promise.all([
      running.request("invoke", { tool: "search_papers_structured", arguments: { query: "reproducible science citations", limit: "3" } }),
      running.request("invoke", { tool: "citation_graph_expand", arguments: { openalex_id: WORK_ID, limit: 2 } }),
    ]);
    expect(search.result.success).toBe(true);
    expect(search.result.data.receipt.input).toEqual({ query: "reproducible science citations", limit: 3 });
    expect(search.result.data.receipt.result.papers[0]).toMatchObject({ doi: GOOD_DOI, title: GOOD_TITLE });
    expect(graph.result.success).toBe(true);
    expect(graph.result.data.receipt.result).toMatchObject({ status: "found", work: { doi: GOOD_DOI, openalex_id: WORK_ID } });
    expect(graph.result.data.receipt.sources).toEqual(["openalex"]);
  });

  it("returns display blocks inside the documented limits", async () => {
    const running = start();
    const references = Array.from({ length: 25 }, (_, index) => (index % 2 ? RETRACTED_DOI : GOOD_DOI));
    const [list, single] = await Promise.all([
      running.request("invoke", { tool: "check_reference_list", arguments: { references } }),
      running.request("invoke", { tool: "verify_doi_and_citation", arguments: { doi: GOOD_DOI } }),
    ]);
    for (const frame of [list, single]) {
      const { blocks } = frame.result.data._display;
      expect(blocks.length).toBeGreaterThanOrEqual(1);
      expect(blocks.length).toBeLessThanOrEqual(8);
      let total = 0;
      for (const block of blocks) {
        expect(block.type).toBe("markdown");
        expect(block.text.trim().length).toBeGreaterThan(0);
        expect(block.text.length).toBeLessThanOrEqual(4000);
        total += block.text.length;
      }
      expect(total).toBeLessThanOrEqual(16000);
      expect(blocks.at(-1).text).toContain(frame.result.data.receipt.receipt_sha256);
    }
    expect(list.result.data.receipt.result.total).toBe(25);
  });
});

describe("failures", () => {
  it("reports bad input as a tool failure, not a protocol error", async () => {
    const running = start();
    const cases: [string, Record<string, unknown>, RegExp][] = [
      ["verify_doi_and_citation", {}, /^INVALID_INPUT: /],
      ["verify_doi_and_citation", { doi: "http://169.254.169.254/latest/meta-data" }, /^INVALID_INPUT: /],
      ["verify_doi_and_citation", { doi: GOOD_DOI, url: "https://internal.example/" }, /^INVALID_INPUT: /],
      ["search_papers_structured", { query: "x", limit: 26 }, /^INVALID_INPUT: /],
      ["citation_graph_expand", { doi: GOOD_DOI, openalex_id: WORK_ID }, /^INVALID_INPUT: /],
      ["check_reference_list", {}, /^INVALID_INPUT: Provide exactly one of references_text or references\.$/],
      ["check_reference_list", { references_text: "x", references: [GOOD_DOI] }, /^INVALID_INPUT: Provide exactly one/],
      ["check_reference_list", { references_text: "nothing that looks like a citation" }, /^INVALID_INPUT: /],
      ["check_reference_list", { references: Array.from({ length: 26 }, () => GOOD_DOI) }, /^INVALID_INPUT: /],
    ];
    for (const [tool, args, pattern] of cases) {
      const frame = await running.request("invoke", { tool, arguments: args });
      expect(frame.error, `${tool} ${JSON.stringify(args)}`).toBeUndefined();
      expect(frame.result.success).toBe(false);
      expect(frame.result.error).toMatch(pattern);
      expect(frame.result).not.toHaveProperty("data");
    }
  });

  it("uses JSON-RPC error frames for caller mistakes", async () => {
    const running = start();
    expect((await running.request("no_such_method")).error?.code).toBe(-32601);
    expect((await running.request("invoke", { tool: "delete_everything", arguments: {} })).error?.code).toBe(-32601);
    expect((await running.request("invoke", { tool: "verify_doi_and_citation", arguments: "10.1234/x" })).error?.code).toBe(-32602);
    expect((await running.request("invoke", "verify_doi_and_citation")).error?.code).toBe(-32602);

    running.write("{ this is not json");
    expect(await running.next()).toMatchObject({ id: null, error: { code: -32700 } });
    running.write(JSON.stringify({ id: 99, method: "health" }));
    expect(await running.next()).toMatchObject({ id: 99, error: { code: -32600 } });
    running.write(JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "health" }]));
    expect(await running.next()).toMatchObject({ id: null, error: { code: -32600 } });

    expect((await running.request("health")).result.status).toBe("ready");
  });
});

describe("process behaviour", () => {
  it("writes nothing but JSON-RPC frames to stdout and logs to stderr", async () => {
    const running = start();
    running.write("");
    running.write(JSON.stringify({ jsonrpc: "2.0", method: "health" }));
    await running.request("describe");
    await running.request("invoke", { tool: "verify_doi_and_citation", arguments: { doi: GOOD_DOI } });
    await running.request("invoke", { tool: "verify_doi_and_citation", arguments: {} });
    expect(await running.exit()).toBe(0);
    plugin = undefined;
    expect(running.lines).toHaveLength(3);
    for (const line of running.lines) {
      const frame = JSON.parse(line);
      expect(frame.jsonrpc).toBe("2.0");
      expect(frame).toHaveProperty("id");
    }
    expect(running.stderr()).toContain("[citepulse]");
  });

  it("answers concurrent requests by id", async () => {
    const running = start();
    const frames = await Promise.all([
      running.request("invoke", { tool: "verify_doi_and_citation", arguments: { doi: GOOD_DOI } }),
      running.request("health"),
      running.request("invoke", { tool: "verify_doi_and_citation", arguments: { doi: RETRACTED_DOI } }),
      running.request("describe"),
    ]);
    expect(frames[0]!.result.data.receipt.result.verdict).toBe("verified");
    expect(frames[1]!.result.status).toBe("ready");
    expect(frames[2]!.result.data.receipt.result.verdict).toBe("retracted");
    expect(frames[3]!.result.tools).toHaveLength(4);
  });

  it("finishes in-flight work when stdin closes, then exits 0", async () => {
    const running = start();
    const pending = running.request("invoke", { tool: "verify_doi_and_citation", arguments: { doi: GOOD_DOI } });
    const code = await running.exit();
    plugin = undefined;
    expect(code).toBe(0);
    expect((await pending).result.success).toBe(true);
  });

  it("exits 0 on SIGTERM", async () => {
    const running = start();
    await running.request("health");
    const exited = new Promise((resolve) => running.child.on("exit", (code, signal) => resolve({ code, signal })));
    running.child.kill("SIGTERM");
    expect(await exited).toEqual({ code: 0, signal: null });
    plugin = undefined;
  });
});
