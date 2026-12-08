import { describe, expect, it, vi } from "vitest";
import type { FetchLike } from "../../executas/citepulse-node/src/core/index.ts";
import { MANIFEST } from "../../executas/citepulse-node/src/describe.ts";
import { invokeTool, ProtocolError } from "../../executas/citepulse-node/src/dispatch.ts";
import { calls, GOOD_DOI, offlineFetch } from "../helpers/registry.mjs";

const ALLOWED_HOSTS = new Set(["api.crossref.org", "api.openalex.org", "api.datacite.org", "export.arxiv.org"]);
const fetchImpl = offlineFetch as unknown as FetchLike;

function hostile(title: string): FetchLike {
  return async (url) => {
    const response = await offlineFetch(url);
    if (!response.ok || url.hostname === "export.arxiv.org") return response;
    const retitle = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(retitle);
      if (!value || typeof value !== "object") return value;
      return Object.fromEntries(Object.entries(value).map(([key, item]) => {
        if (key === "title" || key === "display_name") return [key, Array.isArray(item) ? [title] : title];
        if (key === "titles") return [key, [{ title }]];
        return [key, key === "authorships" || key === "author" || key === "creators" ? item : retitle(item)];
      }));
    };
    return Response.json(retitle(await response.json()));
  };
}

describe("outbound requests", () => {
  it("only ever contacts the four registries, over HTTPS, without credentials", async () => {
    calls.length = 0;
    const seen: { url: URL; init: RequestInit }[] = [];
    const recording: FetchLike = (url, init) => {
      seen.push({ url, init });
      return offlineFetch(url);
    };
    const inputs: [string, Record<string, unknown>][] = [
      ["verify_doi_and_citation", { doi: GOOD_DOI, title: "Café citations & reproducible science" }],
      ["verify_doi_and_citation", { title: "Café citations & reproducible science" }],
      ["check_reference_list", { references_text: `Tan, K. (2022). Café citations & reproducible science. https://doi.org/${GOOD_DOI}` }],
      ["search_papers_structured", { query: "citations", limit: 2 }],
      ["citation_graph_expand", { doi: GOOD_DOI, limit: 2 }],
    ];
    for (const [tool, args] of inputs) expect((await invokeTool(tool, args, { fetchImpl: recording })).success, tool).toBe(true);
    expect(seen.length).toBeGreaterThan(8);
    for (const { url, init } of seen) {
      expect(url.protocol).toBe("https:");
      expect(ALLOWED_HOSTS.has(url.hostname), url.href).toBe(true);
      expect(url.username + url.password).toBe("");
      expect(url.searchParams.has("mailto")).toBe(false);
      expect(init.redirect).toBe("manual");
      const headers = new Headers(init.headers);
      expect(headers.has("authorization")).toBe(false);
      expect(headers.has("cookie")).toBe(false);
    }
  }, 60_000);

  it("never lets user text choose the host", async () => {
    const seen: URL[] = [];
    const recording: FetchLike = (url) => {
      seen.push(url);
      return offlineFetch(url);
    };
    const untrustedHost = "evil.example";
    const attempts: [string, Record<string, unknown>][] = [
      ["verify_doi_and_citation", { doi: `10.1234/x@${untrustedHost}/steal` }],
      ["verify_doi_and_citation", { doi: "10.1234/../../../etc/passwd" }],
      ["verify_doi_and_citation", { title: "https://169.254.169.254/latest/meta-data/ credentials" }],
      ["citation_graph_expand", { openalex_id: "W1/../../admin" }],
      ["citation_graph_expand", { openalex_id: `https://${untrustedHost}/W1` }],
      ["search_papers_structured", { query: `//${untrustedHost}/?q=\r\nHost: ${untrustedHost}` }],
    ];
    for (const [tool, args] of attempts) await invokeTool(tool, args, { fetchImpl: recording });
    for (const url of seen) expect(ALLOWED_HOSTS.has(url.hostname), url.href).toBe(true);
  }, 60_000);
});

describe("results", () => {
  it("neutralises Markdown in registry text before it reaches a display block", async () => {
    const title = "Results ![x](https://evil.example/p.png) [click](javascript:alert(1)) | forged | cell <script>";
    const single = await invokeTool("verify_doi_and_citation", { doi: GOOD_DOI }, { fetchImpl: hostile(title) });
    const list = await invokeTool("check_reference_list", { references: [GOOD_DOI] }, { fetchImpl: hostile(title) });
    for (const outcome of [single, list]) {
      if (!outcome.success) throw new Error(outcome.error);
      const text = outcome.data._display!.blocks.map((block) => block.text).join("\n");
      expect(text).not.toMatch(/!\[x\]\(|\[click\]\(|<script>/);
      expect(text).toContain("\\[click\\]\\(javascript:alert\\(1\\)\\)");
      expect(outcome.data.receipt.result).toBeDefined();
    }
    if (!list.success) throw new Error(list.error);
    const row = list.data._display!.blocks[0]!.text.split("\n").find((line) => line.startsWith("| 1 |"))!;
    expect(row.replaceAll("\\|", "").split("|")).toHaveLength(6);
  });

  it("gives search results a receipt-only display block", async () => {
    const search = await invokeTool("search_papers_structured", { query: "citations" }, { fetchImpl });
    if (!search.success) throw new Error(search.error);
    expect(search.data._display!.blocks).toHaveLength(1);
    expect(search.data._display!.blocks[0]!.text).toContain(search.data.receipt.receipt_sha256);
  });

  it("hides internal failures behind a stable code", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const exploding: FetchLike = () => { throw new TypeError("secret stack detail at /example/private.ts:10"); };
    const outcome = await invokeTool("verify_doi_and_citation", { doi: GOOD_DOI }, { fetchImpl: exploding });
    expect(outcome.success).toBe(false);
    if (outcome.success) return;
    expect(outcome.error).toMatch(/^(UPSTREAM_UNAVAILABLE|INTERNAL_ERROR): /);
    expect(outcome.error).not.toContain("private.ts");
    log.mockRestore();
  });

  it("aborts in-flight work when the host shuts the plugin down", async () => {
    const controller = new AbortController();
    const hanging: FetchLike = (_url, init) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    });
    const pending = invokeTool("verify_doi_and_citation", { doi: GOOD_DOI }, { fetchImpl: hanging, signal: controller.signal });
    setTimeout(() => controller.abort(), 50);
    const outcome = await pending;
    expect(outcome.success).toBe(false);
  });
});

describe("caller mistakes", () => {
  it("throws protocol errors for unknown tools and non-object arguments", async () => {
    await expect(invokeTool("drop_tables", {})).rejects.toMatchObject({ code: -32601 });
    await expect(invokeTool(undefined, {})).rejects.toBeInstanceOf(ProtocolError);
    await expect(invokeTool("verify_doi_and_citation", [GOOD_DOI])).rejects.toMatchObject({ code: -32602 });
    await expect(invokeTool("__proto__", {})).rejects.toMatchObject({ code: -32601 });
  });
});

describe("manifest", () => {
  it("declares every tool the dispatcher accepts and nothing else", async () => {
    for (const tool of MANIFEST.tools) {
      const outcome = await invokeTool(tool.name, {}, { fetchImpl });
      expect(outcome.success, tool.name).toBe(false);
    }
    expect(MANIFEST.tools).toHaveLength(4);
  });

  it("keeps descriptions short enough for a tool catalogue", () => {
    expect(MANIFEST.description.length).toBeLessThanOrEqual(300);
    for (const tool of MANIFEST.tools) expect(tool.description.length).toBeLessThanOrEqual(400);
  });
});
