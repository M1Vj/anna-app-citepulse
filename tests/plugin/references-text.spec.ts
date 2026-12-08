import { describe, expect, it } from "vitest";
import { InvalidInputError } from "../../executas/citepulse-node/src/core/index.ts";
import { MAX_REFERENCE_TEXT, parseReferenceText } from "../../executas/citepulse-node/src/references-text.ts";

const one = (text: string) => {
  const parsed = parseReferenceText(text);
  expect(parsed.claims).toHaveLength(1);
  return { claim: parsed.claims[0]!, entry: parsed.entries[0]! };
};

describe("reference formats", () => {
  it("reads an APA entry with a DOI link", () => {
    const { claim, entry } = one("LeCun, Y., Bengio, Y., & Hinton, G. (2015). Deep learning. Nature, 521(7553), 436–444. https://doi.org/10.1038/nature14539");
    expect(claim).toEqual({ doi: "10.1038/nature14539", title: "Deep learning", year: 2015, authors: ["LeCun, Y.", "Bengio, Y.", "Hinton, G."] });
    expect(entry.parsed_by).toBe("doi");
  });

  it("keeps parentheses that belong to a DOI and drops trailing punctuation", () => {
    expect(one("Wakefield, A. J. (1998). Ileal-lymphoid-nodular hyperplasia. The Lancet. https://doi.org/10.1016/S0140-6736(97)11096-0.").claim.doi)
      .toBe("10.1016/s0140-6736(97)11096-0");
    expect(one("See the original report (doi:10.1038/nature14539).").claim.doi).toBe("10.1038/nature14539");
    expect(one("Bare identifier 10.1038/nature14539, cited in passing").claim.doi).toBe("10.1038/nature14539");
  });

  it("turns an arXiv identifier into its DOI", () => {
    const { claim, entry } = one("Vaswani, A., Shazeer, N., & Polosukhin, I. (2017). Attention is all you need. arXiv:1706.03762v5");
    expect(claim.doi).toBe("10.48550/arxiv.1706.03762");
    expect(claim.title).toBe("Attention is all you need");
    expect(entry.parsed_by).toBe("arxiv");
  });

  it("reads an IEEE entry with a quoted title", () => {
    const { claim, entry } = one("[7] K. He, X. Zhang, S. Ren, and J. Sun, “Deep residual learning for image recognition,” in Proc. IEEE CVPR, 2016, pp. 770–778.");
    expect(claim.title).toBe("Deep residual learning for image recognition");
    expect(claim.year).toBe(2016);
    expect(claim.authors).toEqual(["K. He", "X. Zhang", "S. Ren", "J. Sun"]);
    expect(entry.parsed_by).toBe("quoted_title");
  });

  it("reads a title-only APA entry without an identifier", () => {
    const { claim, entry } = one("Watson, J. D., & Crick, F. H. C. (1953). Molecular structure of nucleic acids: A structure for deoxyribose nucleic acid. Nature, 171(4356), 737–738.");
    expect(claim).toEqual({
      title: "Molecular structure of nucleic acids: A structure for deoxyribose nucleic acid",
      year: 1953, authors: ["Watson, J. D.", "Crick, F. H. C."],
    });
    expect(entry.parsed_by).toBe("author_year");
  });

  it("reads a Vancouver entry", () => {
    const { claim, entry } = one("Halpern SD, Ubel PA, Caplan AL. Solid-organ transplantation in HIV-infected patients. N Engl J Med. 2002;347(4):284-7.");
    expect(claim.title).toBe("Solid-organ transplantation in HIV-infected patients");
    expect(claim.year).toBe(2002);
    expect(claim.authors).toEqual(["Halpern SD", "Ubel PA", "Caplan AL"]);
    expect(entry.parsed_by).toBe("vancouver");
  });

  it("does not mistake a page range or volume for the year", () => {
    expect(one("Shannon, C. E. (1948). A mathematical theory of communication. Bell System Technical Journal, 27(3), 1948–1999.").claim.year).toBe(1948);
    expect(one("Doe, J. Some undated working paper on measurement error, pages 1901–1987 and 2001–2010. doi:10.1234/abc").claim.year).toBeUndefined();
  });
});

describe("splitting a pasted list", () => {
  it("splits numbered, bulleted and blank-line separated lists", () => {
    const numbered = parseReferenceText("1. First paper 10.1000/a1\n2. Second paper 10.1000/b2\n3) Third paper 10.1000/c3");
    expect(numbered.claims.map((claim) => claim.doi)).toEqual(["10.1000/a1", "10.1000/b2", "10.1000/c3"]);
    const bulleted = parseReferenceText("- First paper 10.1000/a1\n• Second paper 10.1000/b2");
    expect(bulleted.claims).toHaveLength(2);
    const blocks = parseReferenceText("First paper,\nwrapped onto a second line 10.1000/a1\n\nSecond paper 10.1000/b2");
    expect(blocks.claims.map((claim) => claim.doi)).toEqual(["10.1000/a1", "10.1000/b2"]);
  });

  it("joins wrapped lines inside a numbered entry and rejoins hyphenated words", () => {
    const parsed = parseReferenceText("[1] Rossi, M. (2020). A longitudinal study of measure-\nment drift in open registries. Journal of Data, 4(1), 1–9.\n[2] Second paper 10.1000/b2");
    expect(parsed.claims[0]!.title).toBe("A longitudinal study of measurement drift in open registries");
    expect(parsed.claims).toHaveLength(2);
  });

  it("joins hanging-indent entries", () => {
    const parsed = parseReferenceText("Rossi, M. (2020). A longitudinal study of drift.\n    Journal of Data. 10.1000/a1\nBianchi, L. (2021). Another registry study.\n    Journal of Data. 10.1000/b2");
    expect(parsed.claims.map((claim) => claim.doi)).toEqual(["10.1000/a1", "10.1000/b2"]);
  });

  it("skips headings and unreadable lines, and says why", () => {
    const parsed = parseReferenceText("Bibliography\n\n[1] ibid.\n[2] Real paper 10.1000/a1\n[3] ???");
    expect(parsed.claims).toHaveLength(1);
    expect(parsed.entries[0]).toMatchObject({ index: 0, parsed_by: "doi" });
    expect(parsed.skipped.map((entry) => entry.position)).toEqual([1, 3]);
    for (const entry of parsed.skipped) expect(entry.reason.length).toBeGreaterThan(10);
  });

  it("strips control characters before anything reaches the registries", () => {
    const { claim } = one("Rossi, M. (2020). A longitudinal\u0000 study of\u001b drift in registries. Journal of Data.");
    expect(JSON.stringify(claim)).not.toMatch(/\\u00(?:00|1b)/);
    expect(claim.title).toBe("A longitudinal study of drift in registries");
  });
});

describe("limits", () => {
  it("rejects empty, non-string and oversized input", () => {
    for (const bad of ["", "   \n ", 42, null, undefined, ["10.1000/a1"], "x".repeat(MAX_REFERENCE_TEXT + 1)]) {
      expect(() => parseReferenceText(bad), String(bad).slice(0, 20)).toThrow(InvalidInputError);
    }
  });

  it("rejects text with no readable reference", () => {
    expect(() => parseReferenceText("hello there\nthis is just a note")).toThrow(/No reference/i);
  });

  it("accepts 25 references and refuses 26 with the count", () => {
    const list = (count: number) => Array.from({ length: count }, (_, index) => `[${index + 1}] Paper ${index + 1}. 10.1000/n${index + 1}`).join("\n");
    expect(parseReferenceText(list(25)).claims).toHaveLength(25);
    expect(() => parseReferenceText(list(26))).toThrow(/Found 26 references; one audit covers at most 25/);
  });

  it("truncates the echoed raw text of a very long entry", () => {
    const parsed = parseReferenceText(`Rossi, M. (2020). A longitudinal study of drift. ${"Journal of Data and Registries. ".repeat(30)} 10.1000/a1`);
    expect(parsed.entries[0]!.raw.length).toBeLessThanOrEqual(601);
  });
});
