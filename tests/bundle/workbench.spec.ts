import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { canonicalJson } from "../../executas/citepulse-node/src/core/index.ts";
import { invokeTool } from "../../executas/citepulse-node/src/dispatch.ts";
import { envelopeTool, mount, productionStorage, productionTool, type Page } from "../helpers/bundle.ts";
import { DOWN_DOI, GOOD_DOI, GOOD_TITLE, MISSING_DOI, RETRACTED_DOI, offlineFetch } from "../helpers/registry.mjs";

const pages: Page[] = [];
const open = async (options?: Parameters<typeof mount>[0]) => {
  const mounted = await mount(options);
  pages.push(mounted.page);
  return mounted;
};

afterEach(() => {
  for (const page of pages.splice(0)) page.dom.window.close();
});

const verdicts = (page: Page, output: string) => page.all(`#${output} [data-verdict]`).map((entry) => entry.dataset.verdict);
const receiptDigest = (page: Page, output: string) => page.all(`#${output} .receipt__digest`)[0]?.textContent;
const verify = (page: Page, doi: string) => {
  page.click("tab-verify");
  page.type("verify-doi", doi);
  page.click("verify-run");
};
const saved = (page: Page) => vi.waitFor(() => {
  expect(page.all('.notice--error')).toHaveLength(0);
  expect(page.all('.receipt__saved[data-state="saved"]')).toHaveLength(1);
}, { timeout: 10_000 });

function exportPreview(page: Page, output: string, format: "json" | "markdown") {
  page.click(page.all(`#${output} [data-export="${format}"]`)[0]!);
  const preview = page.$(output).querySelector<HTMLTextAreaElement>(".export__text")!;
  expect(preview.closest(".export")?.hasAttribute("hidden")).toBe(false);
  expect(preview.readOnly).toBe(true);
  return preview.value;
}

describe("CitePulse workbench", () => {
  it("starts in bibliography mode and audits all five built-in samples on demand", async () => {
    const { page, harness } = await open({ mocks: productionStorage() });
    expect(page.text("status")).toBe("Connected to Anna");
    expect(page.$("tab-references").getAttribute("aria-selected")).toBe("true");
    expect(page.text("references-count")).toBe("Nothing pasted yet.");
    expect(harness.calls.byNs("tools.invoke")).toHaveLength(0);
    page.click(page.buttonIn("references-samples", "Audit samples"));
    page.click(page.buttonIn("references-samples", "All five"));
    const sample = page.$<HTMLTextAreaElement>("references-text").value;
    expect(page.text("references-count")).toMatch(/^5 lines/);
    page.click("references-run");
    await saved(page);
    expect(verdicts(page, "references-output")).toEqual(["retracted", "not_found", "mismatch", "verified", "verified"]);
    expect(harness.calls.lastOf("tools.invoke")?.args).toMatchObject({ method: "check_reference_list", args: { references_text: sample } });
    expect(page.text("references-output")).toContain("Cited as 2019. The registry says 2017.");
  });

  it("passes pasted bibliography text through unchanged and distinguishes all five verdicts", async () => {
    const { page, harness } = await open({ mocks: { ...productionStorage(), "tools.invoke": envelopeTool } });
    const text = `1. ${GOOD_DOI}\n2. ${RETRACTED_DOI}\n3. Tan, K. (1999). ${GOOD_TITLE}. https://doi.org/${GOOD_DOI}\n4. ${MISSING_DOI}\n5. ${DOWN_DOI}\n`;
    page.type("references-text", text);
    page.click("references-run");
    await saved(page);
    expect(harness.calls.lastOf("tools.invoke")?.args).toMatchObject({ method: "check_reference_list", args: { references_text: text } });
    expect(verdicts(page, "references-output")).toEqual(["retracted", "not_found", "mismatch", "unavailable", "verified"]);
    for (const [verdict, label] of Object.entries({ verified: "Verified", retracted: "Retracted", mismatch: "Mismatch", not_found: "Not found", unavailable: "Unavailable" })) {
      expect(page.all(`#references-output [data-verdict="${verdict}"] .stamp`)[0]?.textContent).toBe(label);
    }
    expect(page.text("references-output")).toContain("Registries unavailable for this entry.");
    expect(page.all("#references-output .entry__raw")).toHaveLength(5);
  });

  it("verifies a DOI link and resolves a citation by title, checking the claimed fields", async () => {
    const { page, harness } = await open({ mocks: productionStorage() });
    verify(page, `https://doi.org/${GOOD_DOI}`);
    await saved(page);
    expect(verdicts(page, "verify-output")).toEqual(["verified"]);
    expect(page.all("#verify-output a.mono")[0]?.getAttribute("href")).toBe(`https://doi.org/${GOOD_DOI}`);

    page.type("verify-doi", "");
    page.type("verify-claimed-title", GOOD_TITLE);
    page.type("verify-authors", "Ana-Maria García; Kai Tan");
    page.type("verify-year", "2019");
    page.click("verify-run");
    await saved(page);
    expect(harness.calls.lastOf("tools.invoke")?.args).toMatchObject({
      method: "verify_doi_and_citation", args: { title: GOOD_TITLE, authors: ["Ana-Maria García", "Kai Tan"], year: 2019 },
    });
    expect(verdicts(page, "verify-output")).toEqual(["mismatch"]);
    expect(page.text("verify-output")).toContain("Title matches");
    expect(page.text("verify-output")).toContain("Cited as 2019. The registry says 2022.");
  });

  it("searches for work, expands its citation graph and saves it on demand", async () => {
    const { page, harness } = await open({ mocks: productionStorage() });
    page.click("tab-search");
    page.type("search-query", "reproducible science citations");
    page.click("search-run");
    await vi.waitFor(() => expect(page.text("search-output")).toContain(GOOD_TITLE));
    page.click(page.buttonIn("search-output", "Citation graph"));
    await vi.waitFor(() => expect(page.text("graph-output")).toContain("Cited by"));
    expect(page.text("graph-output")).toContain("References");
    expect(harness.calls.byNs("tools.invoke").map(({ args }) => args)).toEqual([
      expect.objectContaining({ method: "search_papers_structured" }),
      expect.objectContaining({ method: "citation_graph_expand", args: { openalex_id: "W123456", limit: 10 } }),
    ]);
    expect(harness.calls.byNs("storage.set")).toHaveLength(0);
    page.click(page.buttonIn("graph-output", "Save to history"));
    await saved(page);
    page.click(page.buttonIn("graph-output", "Close graph"));
    expect(page.text("graph-output")).toBe("");
  });

  it("recomputes a deterministic SHA-256 and downloads the JSON and Markdown previews verbatim", async () => {
    const { page } = await open({ mocks: productionStorage() });
    const win = page.dom.window;
    const blobs: Blob[] = [];
    const downloads: string[] = [];
    Object.defineProperties(win.URL, {
      createObjectURL: { value: (blob: Blob) => (blobs.push(blob), "blob:https://anna.test/download") },
      revokeObjectURL: { value: () => undefined },
    });
    page.document.addEventListener("click", (event) => {
      if (event.target instanceof win.HTMLAnchorElement && event.target.download) {
        event.preventDefault();
        downloads.push(event.target.download);
      }
    });
    verify(page, GOOD_DOI);
    await saved(page);
    await vi.waitFor(() => expect(page.all('#verify-output .receipt__check[data-state="match"]')).toHaveLength(1));
    const json = exportPreview(page, "verify-output", "json");
    const exported = JSON.parse(json) as { receipt: { receipt_sha256: string } & Record<string, unknown> };
    const { receipt_sha256: digest, ...payload } = exported.receipt;
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(digest).toBe(createHash("sha256").update(canonicalJson(payload)).digest("hex"));
    expect(exported).toMatchObject({ contract: "citepulse_anna_v1", tool: "verify_doi_and_citation", receipt: { input: { doi: GOOD_DOI }, result: { verdict: "verified" } } });
    expect(receiptDigest(page, "verify-output")).toBe(digest);
    page.click(page.buttonIn("verify-output", "Download file"));
    const markdown = exportPreview(page, "verify-output", "markdown");
    expect(markdown).toContain("# CitePulse — Single citation");
    expect(markdown).toContain(`SHA-256: \`${digest}\``);
    expect(markdown).toContain("## Not tested");
    page.click(page.buttonIn("verify-output", "Download file"));
    expect(downloads).toEqual([`citepulse-verify-${digest.slice(0, 10)}.json`, `citepulse-verify-${digest.slice(0, 10)}.md`]);
    expect(blobs.map(({ type }) => type)).toEqual(["application/json", "text/markdown"]);
    expect(await Promise.all(blobs.map((blob) => blob.text()))).toEqual([json, markdown]);

    verify(page, GOOD_DOI);
    await saved(page);
    expect(receiptDigest(page, "verify-output")).toBe(digest);
    expect(page.text("verify-output")).toContain("Already in saved audits.");
  });

  it("reopens a saved audit and its original receipt after a new app mount", async () => {
    const mocks = productionStorage();
    const { page } = await open({ mocks });
    page.type("references-text", `${GOOD_DOI}\n${RETRACTED_DOI}`);
    page.click("references-run");
    await saved(page);
    const original = exportPreview(page, "references-output", "json");
    page.dom.window.close();

    const { page: reloaded, harness } = await open({ mocks });
    reloaded.click("tab-history");
    await vi.waitFor(() => expect(reloaded.all("#history-output .ledger__row")).toHaveLength(1));
    reloaded.click(reloaded.buttonIn("history-output", "Open"));
    await vi.waitFor(() => expect(reloaded.text("references-output")).toContain("Saved audit from"));
    expect(reloaded.$("tab-references").getAttribute("aria-selected")).toBe("true");
    expect(verdicts(reloaded, "references-output")).toEqual(["retracted", "verified"]);
    expect(exportPreview(reloaded, "references-output", "json")).toBe(original);
    expect(harness.calls.byNs("tools.invoke")).toHaveLength(0);
    expect(harness.calls.byNs("storage.set")).toHaveLength(0);
  });

  it("keeps a checked receipt exportable after an ETag conflict and saves when storage recovers", async () => {
    const storage = productionStorage();
    const { page, harness } = await open({ mocks: {
      ...storage,
      "storage.set": () => { throw Object.assign(new Error("stale ETag"), { code: "etag_mismatch" }); },
    } });
    verify(page, GOOD_DOI);
    await vi.waitFor(() => expect(page.all('.receipt__saved[data-state="unsaved"]')).toHaveLength(1));
    expect(page.text("verify-output")).toContain("It is still on screen and can be exported.");
    expect(verdicts(page, "verify-output")).toEqual(["verified"]);
    const original = exportPreview(page, "verify-output", "json");
    page.click("tab-history");
    await vi.waitFor(() => expect(page.text("history-output")).toContain("No saved audits yet."));
    expect(harness.calls.lastOf("storage.set")?.errorCode).toBe("etag_mismatch");

    harness.mock("storage.set", storage["storage.set"]!);
    verify(page, GOOD_DOI);
    await saved(page);
    expect(exportPreview(page, "verify-output", "json")).toBe(original);

    harness.mock("storage.get", () => { throw Object.assign(new Error("storage offline"), { code: "storage_unavailable" }); });
    page.click("tab-history");
    await vi.waitFor(() => expect(page.text("history-output")).toContain("Saved audits could not be loaded"));
    expect(verdicts(page, "verify-output")).toEqual(["verified"]);
    harness.mock("storage.get", storage["storage.get"]!);
    page.click(page.buttonIn("history-output", "Try again"));
    await vi.waitFor(() => expect(page.all("#history-output .ledger__row")).toHaveLength(1));
  });

  it.each(["offline host", "malformed host reply", "unreachable registries"])("retries after %s and writes no failed receipt", async (failure) => {
    const { page, harness } = await open({ mocks: productionStorage() });
    if (failure === "offline host") {
      harness.mock("tools.invoke", () => { throw Object.assign(new Error("offline"), { code: "agent_unavailable" }); });
    } else if (failure === "malformed host reply") {
      harness.mock("tools.invoke", () => ({ contract: "citepulse_anna_v1", tool: "verify_doi_and_citation", receipt: { receipt_sha256: "0".repeat(64) } }));
    } else {
      harness.mock("tools.invoke", envelopeTool);
    }
    verify(page, failure === "unreachable registries" ? DOWN_DOI : GOOD_DOI);
    await vi.waitFor(() => expect(page.text("verify-output")).toContain("The audit did not run"));
    expect(page.$<HTMLButtonElement>("verify-run").disabled).toBe(false);
    expect(receiptDigest(page, "verify-output")).toBeUndefined();
    expect(harness.calls.byNs("storage.set")).toHaveLength(0);
    harness.mock("tools.invoke", productionTool);
    page.type("verify-doi", GOOD_DOI);
    page.click(page.buttonIn("verify-output", "Try again"));
    await saved(page);
    expect(verdicts(page, "verify-output")).toEqual(["verified"]);
  });

  it("flags an altered receipt and refuses to save it", async () => {
    const { page, harness } = await open({ mocks: {
      ...productionStorage(),
      "tools.invoke": async () => {
        const outcome = await invokeTool("verify_doi_and_citation", { doi: GOOD_DOI }, { fetchImpl: offlineFetch });
        if (!outcome.success) throw new Error(outcome.error);
        return { ...outcome.data, receipt: { ...outcome.data.receipt, receipt_sha256: "0".repeat(64) } };
      },
    } });
    verify(page, GOOD_DOI);
    await vi.waitFor(() => expect(page.all('.receipt__saved[data-state="unsaved"]')).toHaveLength(1));
    expect(page.all('.receipt__check[data-state="mismatch"]')).toHaveLength(1);
    expect(page.text("verify-output")).toContain("This receipt cannot be saved because its digest does not match.");
    expect(harness.calls.byNs("storage.set")).toHaveLength(0);
  });

  it("applies the starting theme and both host theme_changed payload forms", async () => {
    const { page, harness } = await open({ anna: { theme: "dark" } });
    expect(page.document.documentElement.dataset.theme).toBe("dark");
    harness.events.emit("theme_changed", { theme: "light" });
    expect(page.document.documentElement.dataset.theme).toBe("light");
    harness.events.emit("theme_changed", "dark");
    expect(page.document.documentElement.dataset.theme).toBe("dark");
    expect(page.$("tab-references").getAttribute("aria-selected")).toBe("true");
  });
});
