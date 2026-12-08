import type { Receipt } from "./core/index.ts";
import type { ParsedReferences } from "./references-text.ts";

const MAX_BLOCK = 4000;
const MAX_ROWS = 25;
const SOURCE_NAMES: Record<string, string> = {
  crossref: "Crossref", openalex: "OpenAlex", datacite: "DataCite", arxiv: "arXiv",
};
const VERDICTS: Record<string, string> = {
  verified: "VERIFIED", mismatch: "MISMATCH", not_found: "NOT FOUND", retracted: "RETRACTED",
  ambiguous: "AMBIGUOUS", unavailable: "UNAVAILABLE",
};
const FLAGS: Record<string, string> = {
  potentially_fabricated_reference: "no registry match, possibly fabricated",
  upstream_unavailable: "registries unavailable",
  ambiguous_reference: "several close matches",
  year_mismatch: "year differs",
  author_mismatch: "authors differ",
  title_mismatch: "title differs",
  venue_mismatch: "venue differs",
  retracted_reference: "retracted",
  indexed_metadata_missing: "registry record incomplete",
};

type Block = { type: "markdown"; text: string };
type Verification = Extract<Receipt, { tool: "verify_doi_and_citation" }>["result"];
type Paper = NonNullable<Verification["canonical"]>;

/** Registry text is untrusted: neutralise Markdown so a title cannot inject links, images or table cells. */
function plain(value: unknown, max = 110): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  const cut = text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
  return cut.replace(/[\\`*_{}[\]()<>#+!|~]/g, "\\$&");
}

function work(paper: Paper | null, fallback: { title?: string; doi?: string }): string {
  if (!paper) return plain(fallback.title ?? fallback.doi ?? "Untitled reference");
  const year = paper.year === null ? "" : ` (${paper.year})`;
  return `${plain(paper.title || paper.doi || "Untitled work")}${year}`;
}

function fieldLine(result: Verification): string {
  const claimed = Object.entries(result.field_status).filter(([, state]) => state !== "not_claimed");
  if (!claimed.length) return "No title, author, year or venue was claimed, so only the identifier was checked.";
  return claimed.map(([field, state]) => `${field} ${state === "match" ? "matches" : state === "mismatch" ? "differs" : "not in registry"}`)
    .join(" · ");
}

function retractionLine(result: Verification): string {
  if (result.is_retracted === true) return "Retraction: this work is marked retracted or withdrawn.";
  if (result.is_retracted === false) return "Retraction: none indexed by OpenAlex or Crossref.";
  return "Retraction: status could not be determined.";
}

export function verificationHeadline(result: Verification, claim: { title?: string; doi?: string }): string {
  return `${VERDICTS[result.verdict]}: ${work(result.canonical, claim)}`;
}

export function summaryCounts(summary: Record<string, number>): string {
  return Object.entries(summary).filter(([, count]) => count > 0)
    .map(([verdict, count]) => `${count} ${VERDICTS[verdict]!.toLowerCase()}`).join(" · ");
}

function receiptBlock(receipt: Receipt): Block {
  const sources = receipt.sources.map((source) => SOURCE_NAMES[source] ?? source).join(", ");
  return {
    type: "markdown",
    text: `Receipt \`${receipt.schema_version}\` · SHA-256 \`${receipt.receipt_sha256}\` · sources: ${sources}`,
  };
}

function resultBlock(receipt: Receipt, parsed?: ParsedReferences): Block | undefined {
  switch (receipt.tool) {
    case "verify_doi_and_citation": {
      const { result, input } = receipt;
      const lines = [`**CitePulse — ${verificationHeadline(result, input)}**`];
      if (result.canonical?.doi) lines.push(`DOI: \`${result.canonical.doi.replace(/`/g, "")}\``);
      if (result.verdict === "not_found") lines.push("No matching record in Crossref, OpenAlex or DataCite. Treat this citation as unverified.");
      else if (result.canonical) lines.push(fieldLine(result), retractionLine(result));
      return { type: "markdown", text: lines.join("\n\n") };
    }
    case "check_reference_list": {
      const { result } = receipt;
      const rows = result.references.slice(0, MAX_ROWS).map((reference) => {
        const flags = reference.flags.map((flag) => FLAGS[flag] ?? flag).join("; ") || "—";
        return `| ${reference.index + 1} | ${VERDICTS[reference.verdict]} | ${work(reference.canonical, reference.claim)} | ${plain(flags, 90)} |`;
      });
      const skipped = parsed?.skipped.length
        ? `\n\n${parsed.skipped.length} pasted ${parsed.skipped.length === 1 ? "entry was" : "entries were"} not checked because no DOI or title could be read.`
        : "";
      const head = `**CitePulse audit — ${result.total} ${result.total === 1 ? "reference" : "references"}:** ${summaryCounts(result.summary)}`;
      const table = ["| # | Verdict | Reference | Notes |", "|---|---|---|---|", ...rows];
      while (table.length > 3 && [head, table.join("\n")].join("\n\n").length + skipped.length + 60 > MAX_BLOCK) table.pop();
      const hidden = result.references.length - (table.length - 2);
      const more = hidden > 0 ? `\n\n${hidden} more in the full receipt.` : "";
      return { type: "markdown", text: `${head}\n\n${table.join("\n")}${more}${skipped}` };
    }
    default:
      return undefined;
  }
}

/** Verbatim cards for the Anna chat: the verdict and the receipt digest must reach the user unparaphrased. */
export function displayBlocks(receipt: Receipt, parsed?: ParsedReferences): { blocks: Block[] } | undefined {
  const blocks = [resultBlock(receipt, parsed), receiptBlock(receipt)].filter((block): block is Block => Boolean(block));
  return blocks.every((block) => block.text.length > 0 && block.text.length <= MAX_BLOCK) ? { blocks } : undefined;
}

export function headline(receipt: Receipt): string {
  switch (receipt.tool) {
    case "verify_doi_and_citation":
      return verificationHeadline(receipt.result, receipt.input);
    case "check_reference_list":
      return `${receipt.result.total} ${receipt.result.total === 1 ? "reference" : "references"}: ${summaryCounts(receipt.result.summary)}`;
    case "search_papers_structured":
      return `${receipt.result.papers.length} ${receipt.result.papers.length === 1 ? "paper" : "papers"} for "${receipt.input.query}"`;
    case "citation_graph_expand":
      return receipt.result.work
        ? `${receipt.result.citing_works.length} citing and ${receipt.result.referenced_works.length} referenced works for ${receipt.result.work.title}`
        : "Work not found in OpenAlex";
  }
}
