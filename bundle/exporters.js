import { countsLine, FLAGS, notTested, SOURCES, TOOLS, VERDICTS } from "./labels.js";

const line = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
/** Registry text is untrusted: keep it from forming Markdown links, images, HTML or table cells. */
const md = (value) => line(value).replace(/[\\`*_{}[\]()<>#+!|~]/g, "\\$&");
const code = (value) => `\`${line(value).replace(/`/g, "")}\``;

function paperLine(paper) {
  const authors = paper.authors?.length ? `${md(paper.authors.slice(0, 3).join(", "))}${paper.authors.length > 3 ? " et al." : ""}. ` : "";
  const year = paper.year ? ` (${paper.year})` : "";
  const venue = paper.venue ? ` ${md(paper.venue)}.` : "";
  const id = paper.doi ? ` DOI ${code(paper.doi)}` : paper.arxiv_id ? ` arXiv ${code(paper.arxiv_id)}` : "";
  return `${authors}**${md(paper.title || "Untitled work")}**${year}.${venue}${id}`;
}

function verificationLines(result, claim) {
  const verdict = VERDICTS[result.verdict]?.label ?? result.verdict;
  const subject = result.canonical ? paperLine(result.canonical) : `**${md(claim?.title || claim?.doi || "Unidentified reference")}**`;
  const lines = [`**${verdict.toUpperCase()}** — ${subject}`];
  const checked = Object.entries(result.field_status ?? {}).filter(([, state]) => state !== "not_claimed");
  if (checked.length) lines.push(`  - Fields: ${checked.map(([field, state]) => `${field} ${state.replace("_", " ")}`).join(", ")}`);
  const flags = (result.flags ?? []).map((flag) => FLAGS[flag] ?? flag);
  if (flags.length) lines.push(`  - ${flags.join(" ")}`);
  if (result.is_retracted === true && !flags.length) lines.push("  - Marked retracted or withdrawn.");
  return lines;
}

function receiptSection(receipt) {
  return [
    "## Receipt",
    "",
    `- Schema: ${code(receipt.schema_version)}`,
    `- SHA-256: ${code(receipt.receipt_sha256)}`,
    `- Sources: ${receipt.sources.map((source) => SOURCES[source] ?? source).join(", ")}`,
    "",
    "The digest covers the canonical JSON of this receipt without the `receipt_sha256` field. Export the JSON to recompute it.",
    "",
    "## Not tested",
    "",
    ...receipt.not_tested.map((item) => `- ${notTested(item)}`),
  ];
}

export function toMarkdown(record, now = new Date()) {
  const { receipt } = record;
  const { result } = receipt;
  const body = [];
  switch (receipt.tool) {
    case "check_reference_list":
      body.push(`${result.total} ${result.total === 1 ? "reference" : "references"} checked: ${countsLine(result.summary)}.`, "");
      result.references.forEach((reference, index) => {
        const [first, ...rest] = verificationLines(reference, reference.claim);
        body.push(`${index + 1}. ${first}`, ...rest.map((item) => `   ${item.trim()}`));
      });
      if (record.parsed?.skipped?.length) {
        body.push("", "### Not checked", "", ...record.parsed.skipped.map((entry) => `- Entry ${entry.position}: ${md(entry.raw)} — ${md(entry.reason)}`));
      }
      break;
    case "verify_doi_and_citation":
      body.push(...verificationLines(result, receipt.input).map((item) => item.replace(/^ {2}/, "")));
      if (result.canonical?.apa) body.push("", `> ${md(result.canonical.apa)}`);
      break;
    case "search_papers_structured":
      body.push(`Query: ${code(receipt.input.query)}`, "", ...result.papers.map((paper, index) => `${index + 1}. ${paperLine(paper)}`));
      if (!result.papers.length) body.push("No papers matched.");
      break;
    case "citation_graph_expand":
      if (!result.work) {
        body.push("OpenAlex has no record of this work.");
        break;
      }
      body.push(paperLine(result.work), "", `### Cited by (${result.citing_works.length} shown)`, "",
        ...result.citing_works.map((paper) => `- ${paperLine(paper)}`), "",
        `### References (${result.referenced_works.length} of ${result.referenced_count ?? "?"} shown)`, "",
        ...result.referenced_works.map((paper) => `- ${paperLine(paper)}`));
      break;
  }
  return [
    `# CitePulse — ${TOOLS[receipt.tool] ?? receipt.tool}`,
    "",
    `Exported ${now.toISOString().slice(0, 16).replace("T", " ")} UTC.`,
    "",
    ...body,
    "",
    ...receiptSection(receipt),
    "",
  ].join("\n");
}

function papersOf(receipt) {
  const { result } = receipt;
  switch (receipt.tool) {
    case "check_reference_list":
      return result.references.map((reference, index) => ({ paper: reference.canonical, note: `Reference ${index + 1}: ${reference.verdict.replace("_", " ")}`, claim: reference.claim }));
    case "verify_doi_and_citation":
      return [{ paper: result.canonical, note: `Verdict: ${result.verdict.replace("_", " ")}`, claim: receipt.input }];
    case "search_papers_structured":
      return result.papers.map((paper) => ({ paper }));
    case "citation_graph_expand":
      return [result.work, ...(result.referenced_works ?? []), ...(result.citing_works ?? [])].filter(Boolean).map((paper) => ({ paper }));
    default:
      return [];
  }
}

/** BibTeX straight from the registries. Entries without a registry record become comments, never invented entries. */
export function toBibtex(record) {
  const { receipt } = record;
  const seen = new Set();
  const blocks = [];
  for (const { paper, note, claim } of papersOf(receipt)) {
    const comment = note ? `% ${line(note)}\n` : "";
    if (!paper?.bibtex) {
      blocks.push(`${comment}% No registry record for: ${line(claim?.doi || claim?.title || "unidentified reference")}`);
      continue;
    }
    if (seen.has(paper.bibtex)) continue;
    seen.add(paper.bibtex);
    blocks.push(`${comment}${paper.bibtex}`);
  }
  return [`% CitePulse ${TOOLS[receipt.tool] ?? receipt.tool} · receipt sha256 ${receipt.receipt_sha256}`, ...blocks, ""].join("\n\n").replace(/\n\n$/, "\n");
}

export function toJson(record) {
  const { tool, headline, receipt, parsed } = record;
  return `${JSON.stringify({ contract: "citepulse_anna_v1", tool, headline, receipt, ...(parsed ? { parsed } : {}) }, null, 2)}\n`;
}

export const FORMATS = {
  markdown: { label: "Markdown", extension: "md", mime: "text/markdown", render: toMarkdown },
  bibtex: { label: "BibTeX", extension: "bib", mime: "application/x-bibtex", render: toBibtex },
  json: { label: "JSON", extension: "json", mime: "application/json", render: toJson },
};

export function fileName(record, format) {
  return `citepulse-${record.receipt.tool.split("_")[0]}-${record.receipt.receipt_sha256.slice(0, 10)}.${FORMATS[format].extension}`;
}
