import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Pin the reviewed CitePulse sources and the local Crossref contact change in PROVENANCE.md.
const AUDITED = {
  "errors.ts": "813a2144a3b5c5381df4d072a5b6a0a17ea9d24e9b9aec081e7f0fa9f57bafaf",
  "input.ts": "671cdf3e5e18bfd2db464f0d096bf4dffde5e0c4a06d50c3e27c134c0daac1f9",
  "paper.ts": "6cfc7dd56831a228f5358b1e6ebc0c9bd88909937bb6baa763137ad716dfe4dc",
  "receipt.ts": "096ece63fa6e83577d70ea3bb11b4c121c579547bdf166986b2b678e0b631a0a",
  "sources.ts": "10433ce77f8aa54382cc54557e0c87ed33c6b8fc61f82e9eeec15849f31f53d5",
  "tools.ts": "a6027a68975d84b80115f4055389905a45d942d023a87810b921af0023622bd3",
  "upstream.ts": "6f504142e7fe149571d488de2a061853cd8d9860c1e5fb82403b5bae08976413",
};
const core = new URL("../../executas/citepulse-node/src/core/", import.meta.url);

it("vendored core files match the audited hashes", () => {
  for (const [file, expected] of Object.entries(AUDITED)) {
    expect(createHash("sha256").update(readFileSync(new URL(file, core))).digest("hex"), file).toBe(expected);
  }
});

it("the core directory holds nothing unreviewed", () => {
  expect(readdirSync(core).sort()).toEqual([...Object.keys(AUDITED), "PROVENANCE.md", "index.ts"].sort());
});
