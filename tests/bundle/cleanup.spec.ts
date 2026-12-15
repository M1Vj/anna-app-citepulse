import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanReferences, exportCleanup } from "../../bundle/cleanup.js";
import { mount, open, sdk, type Page } from "../helpers/bundle.ts";

let page: Page;
afterEach(() => {
  page?.dom.window.close();
  vi.unstubAllGlobals();
});
const preview = () => page.$<HTMLTextAreaElement>("local-preview");
const checkboxes = () => page.all(".local-rows input") as HTMLInputElement[];
function choose(id: string, value: string) {
  const select = page.$<HTMLSelectElement>(id);
  select.value = value;
  select.dispatchEvent(new page.dom.window.Event("change", { bubbles: true }));
}

describe("offline reference cleanup", () => {
  it("preserves conflicting claims, distinct identifiers, years and near matches", () => {
    const { rows } = cleanReferences([
      "[1] García.  Work A.  https://doi.org/10.1234/ABC(21).",
      "2. García. Work A. https://doi.org/10.1234/ABC(21).",
      "Smith. Work B. doi:10.1234/abc(21)",
      "García. Work A. https://doi.org/10.1234/abc(22)",
      "2020. First edition", "2020. first edition",
    ].join("\r\n"));
    expect(rows?.map((row) => row.keep)).toEqual([true, false, true, true, true, true]);
    expect(rows?.[0]?.sharedWith).toBe(3);
    expect(rows?.[2]?.sharedWith).toBe(1);
    expect(exportCleanup(rows, "dois")).toBe("10.1234/abc(21)\n10.1234/abc(22)");
    expect(exportCleanup(rows, "plain")).toContain("2020. First edition\n2020. first edition");
  });

  it("keeps ambiguous, malformed and missing DOI text out of the identifier export", () => {
    const input = [
      "doi: 10.123/bad", "https://doi.org/10.1234/", "10.1234/abc)",
      "10.1234/abc 10.1245/def", "10.1234/abc;10.1234/def", "10.1234/foo?bar",
      "https://notdoi.org/10.1234/abc", "10.1234/...", "Title without an identifier",
    ].join("\n");
    const { rows } = cleanReferences(input);
    expect(exportCleanup(rows, "plain")).toBe(input);
    expect(exportCleanup(rows, "dois")).toBe("");
    expect(rows?.every((row) => row.note)).toBe(true);
  });

  it("joins only on explicit boundaries and rejects oversized input without a partial export", () => {
    const input = "[1] First\n  wrapped\n\n[2] Second\ncontinued";
    for (const layout of ["numbered", "blocks"]) {
      const { rows } = cleanReferences(input, layout);
      expect(rows?.map((row) => row.line)).toEqual([1, 4]);
      expect(exportCleanup(rows, "numbered")).toBe("[1] First wrapped\n[2] Second continued");
    }
    expect(cleanReferences(input).rows).toHaveLength(4);
    expect(cleanReferences("Unmarked\n[2] Second", "numbered").error).toContain("Start the list");
    expect(cleanReferences("a\n".repeat(250)).rows).toHaveLength(250);
    expect(cleanReferences("x".repeat(60_000)).rows).toHaveLength(1);
    for (const text of [" \r\n", "a\n".repeat(251), "a".repeat(60_001)]) {
      expect(cleanReferences(text).error).toBeTruthy();
      expect(cleanReferences(text).rows).toBeUndefined();
    }
  });

  it("works without a bridge, preserves input and lets the editor restore or omit rows", async () => {
    const fetch = vi.fn(() => { throw new Error("Unexpected network call"); });
    vi.stubGlobal("fetch", fetch);
    page = open(null);
    const source = "  [1]   10.1234/ABC  \n2. https://doi.org/10.1234/abc\n\n<img src=x onerror=alert(1)>";
    page.type("references-text", source);
    page.click("local-run");
    expect(page.$<HTMLTextAreaElement>("references-text").value).toBe(source);
    expect(checkboxes().map((item) => item.checked)).toEqual([true, false, true]);
    expect(page.all("#local-output img, #local-output a, .receipt, [data-verdict]")).toHaveLength(0);
    expect(page.text("local-output")).toContain("Repeat of line 1");
    expect(preview().readOnly).toBe(true);
    expect(preview().value).toBe("10.1234/ABC\n<img src=x onerror=alert(1)>");
    page.click(checkboxes()[1]!);
    page.click(checkboxes()[0]!);
    choose("local-format", "numbered");
    expect(preview().value).toBe("[1] https://doi.org/10.1234/abc\n[2] <img src=x onerror=alert(1)>");
    choose("local-format", "review");
    expect(JSON.parse(preview().value)).toMatchObject({
      scope: "Local cleanup only. No registry checks.",
      rows: [{ keep: false }, { keep: true, duplicate: 1 }, { line: 4, keep: true }],
    });
    choose("local-format", "dois");
    expect(preview().value).toBe("10.1234/abc");
    page.click("local-copy");
    await Promise.resolve();
    expect(preview().selectionEnd).toBe(preview().value.length);
    expect(page.all("textarea.offscreen")).toHaveLength(0);
    page.click("local-download");
    expect(page.text("toast")).toContain("Downloads are blocked");
    page.click(checkboxes()[1]!);
    expect(preview().value).toBe("");
    expect(page.$<HTMLButtonElement>("local-download").disabled).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps samples out of existing drafts and only fills an empty editor on request", () => {
    const connect = vi.fn();
    page = open(null, connect);
    const editor = page.$<HTMLTextAreaElement>("references-text");
    const audit = page.buttonIn("references-samples", "Audit samples");
    const cleanup = page.buttonIn("references-samples", "Cleanup example");
    page.click(audit);
    expect(page.$("audit-card").hidden).toBe(false);
    expect(page.$("cleanup-card").hidden).toBe(true);
    expect(audit.getAttribute("aria-pressed")).toBe("true");
    expect(editor.value).toBe("");
    page.type("references-text", "My original\nMy original");
    expect(page.$("sample-lock").hidden).toBe(false);
    const noDoi = page.buttonIn("references-samples", "No DOI");
    expect(noDoi.disabled).toBe(true);
    page.click(noDoi);
    page.click(cleanup);
    page.click("load-cleanup");
    expect(editor.value).toBe("My original\nMy original");
    page.click("local-run");
    expect(preview().value).toBe("My original");
    page.click("references-clear");
    page.click(audit);
    page.click(noDoi);
    expect(editor.value).toContain("Watson");
    expect(page.document.activeElement).toBe(editor);
    expect(connect).not.toHaveBeenCalled();
  });

  it("produces the selected file and drops stale previews on edit, split or clear", async () => {
    page = open(null);
    const win = page.dom.window;
    const blobs: Blob[] = [];
    win.URL.createObjectURL = (blob) => { blobs.push(blob as Blob); return "blob:local"; };
    const downloads: string[] = [];
    win.HTMLAnchorElement.prototype.click = function () { downloads.push(this.download); };
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(win.navigator, "clipboard", { value: { writeText } });
    page.click("load-cleanup");
    page.click("local-run");
    expect(page.text("local-output")).toContain("3 of 4 kept");
    expect(page.text("local-output")).toContain("Same DOI as line 2");
    const allKept = preview().value;
    page.click("local-compare");
    expect(page.all(".local-rows--compare [data-related]")).toHaveLength(3);
    expect(preview().value).toBe(allKept);
    choose("local-format", "numbered");
    page.click("local-copy");
    page.click("local-download");
    expect(writeText).toHaveBeenCalledWith(preview().value);
    expect(downloads).toEqual(["citepulse-numbered.txt"]);
    expect(await blobs[0]!.text()).toBe(preview().value);
    expect(blobs[0]!.type).toBe("text/plain");
    for (const change of [
      () => page.type("references-text", "A\nB"),
      () => choose("local-layout", "blocks"),
      () => page.click("references-clear"),
    ]) {
      change();
      expect(page.all("#local-preview")).toHaveLength(0);
      page.click("local-run");
    }
    expect(page.text("local-output")).toContain("Paste at least one");
  });

  it("never requests the SDK on cleanup and remains interactive during a stalled connection", () => {
    const connect = vi.fn(() => new Promise<null>(() => {}));
    page = open(null, connect);
    page.type("references-text", "A\nA");
    page.$("references-text").dispatchEvent(new page.dom.window.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true }));
    expect(preview().value).toBe("A");
    expect(connect).not.toHaveBeenCalled();
    page.click("connect");
    expect(connect).toHaveBeenCalledOnce();
    page.type("references-text", "B\nB");
    page.click("local-run");
    expect(preview().value).toBe("B");
  });

  it("keeps local work after a failed connection and sends only an explicit audit to a late bridge", async () => {
    const mounted = await mount({ mocks: {
      "tools.invoke": () => { throw Object.assign(new Error("offline"), { code: "agent_unavailable" }); },
    } });
    mounted.page.dom.window.close();
    const bridge = sdk(mounted.harness, { theme: "dark", entryPayload: { references_text: "Other", auto_run: true } });
    const connect = vi.fn(async (): Promise<typeof bridge | null> => bridge).mockResolvedValueOnce(null);
    page = open(null, connect);
    page.type("references-text", "Original\nOriginal");
    page.click("local-run");
    page.click("connect");
    await new Promise(setImmediate);
    expect(page.text("status")).toContain("unavailable");
    expect(preview().value).toBe("Original");
    expect(mounted.harness.calls.byNs("tools.invoke")).toHaveLength(0);
    page.click("references-run");
    await new Promise(setImmediate);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(page.text("status")).toBe("Connected to Anna");
    expect(page.document.documentElement.dataset.theme).toBe("dark");
    expect(mounted.harness.calls.byNs("tools.invoke")).toHaveLength(1);
    expect(mounted.harness.calls.lastOf("tools.invoke")?.args).toMatchObject({
      method: "check_reference_list", args: { references_text: "Original\nOriginal" },
    });
    expect(preview().value).toBe("Original");
    expect(mounted.harness.calls.byNs("storage.set")).toHaveLength(0);
  });

  it("never sends an oversized list or a draft cleared during a delayed handshake", async () => {
    const mounted = await mount();
    mounted.page.dom.window.close();
    const connect = vi.fn(async () => sdk(mounted.harness));
    page = open(null, connect);
    page.type("references-text", "x".repeat(60_001));
    page.click("references-run");
    expect(connect).not.toHaveBeenCalled();
    page.type("references-text", "Discard this draft");
    page.click("references-run");
    page.click("references-clear");
    await new Promise(setImmediate);
    expect(connect).toHaveBeenCalledOnce();
    expect(mounted.harness.calls.byNs("tools.invoke")).toHaveLength(0);
    expect(page.text("references-output")).toBe("");
    expect(page.$<HTMLButtonElement>("references-run").disabled).toBe(false);
  });

  it("does not run tools or save on input, auto-run payloads, sample fills or local cleanup", async () => {
    const mounted = await mount({ anna: { entryPayload: { references_text: "A\nA", auto_run: true } } });
    page = mounted.page;
    page.click("local-run");
    page.app.applyPayload({ references_text: "replacement", auto_run: true });
    expect(preview().value).toBe("A");
    page.app.applyPayload({ doi: "10.1234/test", auto_run: true });
    page.app.applyPayload({ query: "paper", auto_run: true });
    page.click(page.all("#search-samples button")[0]!);
    expect(mounted.harness.calls.byNs("tools.invoke")).toHaveLength(0);
    expect(mounted.harness.calls.byNs("storage.get")).toHaveLength(0);
    expect(mounted.harness.calls.byNs("storage.set")).toHaveLength(0);
  });
});
