import { describe, expect, it } from "vitest";
import { startPlugin } from "../helpers/stdio.ts";

// Hits the real registries. Run with `pnpm test:live`; skipped in the default offline suite.
describe.skipIf(!process.env.CITEPULSE_LIVE)("live registries", () => {
  it("verifies one real DOI over stdio", async () => {
    const plugin = startPlugin({ offline: false });
    const { result } = await plugin.request("invoke", {
      tool: "verify_doi_and_citation",
      arguments: { doi: "10.1038/nature14539", title: "Deep learning", year: 2015 },
    });
    expect(await plugin.exit()).toBe(0);
    expect(result.success, result.error).toBe(true);
    expect(result.data.receipt.result).toMatchObject({
      verdict: "verified",
      is_retracted: false,
      canonical: { doi: "10.1038/nature14539", year: 2015, venue: "Nature" },
    });
    expect(result.data.receipt.receipt_sha256).toMatch(/^[0-9a-f]{64}$/);
  }, 60_000);
});
