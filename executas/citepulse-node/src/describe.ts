import { MAX_LIMIT, type ToolName } from "./core/index.ts";
import { MAX_REFERENCE_TEXT } from "./references-text.ts";

export const VERSION = "1.0.0";
export const TOOL_TIMEOUT_SECONDS = 45;

interface Parameter {
  name: string;
  type: "string" | "integer" | "array" | "object";
  description: string;
  required: boolean;
  default?: number;
  items?: { type: "string" | "object" };
}

const doi: Parameter = {
  name: "doi", type: "string", required: false,
  description: "DOI or doi.org URL, e.g. 10.1038/nature14539.",
};
const limit: Parameter = {
  name: "limit", type: "integer", required: false, default: 10,
  description: `Number of records to return, 1-${MAX_LIMIT}.`,
};

const tools: { name: ToolName; description: string; parameters: Parameter[] }[] = [
  {
    name: "verify_doi_and_citation",
    description: "Verify one citation against Crossref, OpenAlex and DataCite. Give a DOI, a title, or both. "
      + "Returns a verdict (verified, mismatch, not_found, retracted, ambiguous, unavailable), per-field checks, "
      + "retraction evidence, BibTeX, APA and a SHA-256 receipt. Use before repeating or trusting any citation.",
    parameters: [
      doi,
      { name: "title", type: "string", required: false, description: "Claimed title. Required when no DOI is given." },
      { name: "authors", type: "array", items: { type: "string" }, required: false,
        description: "Claimed author names, e.g. [\"LeCun, Y.\", \"Yoshua Bengio\"]. Every claimed surname must appear in the registry record." },
      { name: "year", type: "integer", required: false, description: "Claimed publication year." },
      { name: "venue", type: "string", required: false, description: "Claimed journal or venue name." },
    ],
  },
  {
    name: "check_reference_list",
    description: `Audit up to ${MAX_LIMIT} references in one call. Flags references with no registry match (possibly fabricated), `
      + "retracted works, and title, author, year or venue mismatches. Pass references_text for a pasted bibliography "
      + "or references for structured items; give exactly one of the two.",
    parameters: [
      { name: "references_text", type: "string", required: false,
        description: `Pasted bibliography, one reference per line or numbered entry, at most ${MAX_REFERENCE_TEXT} characters. `
          + "DOIs, arXiv IDs, APA, IEEE and Vancouver entries are read; anything unreadable is reported under parsed.skipped." },
      { name: "references", type: "array", items: { type: "object" }, required: false,
        description: "Structured references. Each item is a DOI string or an object with doi, title, authors, year, venue "
          + "(a DOI or a title is required per item)." },
    ],
  },
  {
    name: "search_papers_structured",
    description: "Search OpenAlex, arXiv and Crossref together and return deduplicated bibliographic records with DOI, "
      + "authors, year, venue, citation count, open-access PDF link, BibTeX and APA.",
    parameters: [
      { name: "query", type: "string", required: true, description: "Search text: topic, title words or author names." },
      limit,
    ],
  },
  {
    name: "citation_graph_expand",
    description: "Expand the OpenAlex citation graph around one work: the works it references, the works citing it, "
      + "and citations per year. Give exactly one of doi or openalex_id.",
    parameters: [
      doi,
      { name: "openalex_id", type: "string", required: false, description: "OpenAlex work ID such as W2741809807." },
      limit,
    ],
  },
];

export const MANIFEST = {
  name: "citepulse",
  display_name: "CitePulse",
  version: VERSION,
  description: "Citation, DOI and retraction auditor. Checks references against Crossref, OpenAlex, DataCite and arXiv "
    + "and returns SHA-256 receipts. No API key required.",
  author: "M1Vj",
  homepage: "https://github.com/M1Vj/anna-app-citepulse",
  icon: "🔎",
  category: "education",
  license: "MIT",
  tools: tools.map((tool) => ({ ...tool, timeout: TOOL_TIMEOUT_SECONDS })),
  runtime: { type: "node", min_version: "20.3.0" },
};
