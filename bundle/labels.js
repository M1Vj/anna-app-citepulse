export const VERDICTS = {
  verified: { label: "Verified", tone: "pass", note: "Found in the registries and every claimed field matches." },
  mismatch: { label: "Mismatch", tone: "warn", note: "The work exists, but a claimed field differs from the registry record." },
  ambiguous: { label: "Ambiguous", tone: "warn", note: "Several close matches; the citation does not pin down one work." },
  not_found: { label: "Not found", tone: "fail", note: "No registry lists this work. It may be fabricated or mistyped." },
  retracted: { label: "Retracted", tone: "retracted", note: "The registries mark this work as retracted or withdrawn." },
  unavailable: { label: "Unavailable", tone: "idle", note: "The registries did not answer, so this entry was not checked." },
};
export const VERDICT_ORDER = ["retracted", "not_found", "mismatch", "ambiguous", "unavailable", "verified"];

export const FLAGS = {
  potentially_fabricated_reference: "No registry match. Possibly fabricated.",
  upstream_unavailable: "Registries unavailable for this entry.",
  ambiguous_reference: "Several close matches.",
  year_mismatch: "Year differs from the registry.",
  author_mismatch: "Authors differ from the registry.",
  title_mismatch: "Title differs from the registry.",
  venue_mismatch: "Venue differs from the registry.",
  retracted_reference: "Marked retracted or withdrawn.",
  indexed_metadata_missing: "The registry record is incomplete.",
};

export const FIELD_STATES = {
  match: { mark: "✓", word: "matches" },
  mismatch: { mark: "✕", word: "differs" },
  unavailable: { mark: "?", word: "not in registry" },
  not_claimed: { mark: "–", word: "not claimed" },
};

export const SOURCES = { crossref: "Crossref", openalex: "OpenAlex", datacite: "DataCite", arxiv: "arXiv" };

export const TOOLS = {
  check_reference_list: "Reference list",
  verify_doi_and_citation: "Single citation",
  search_papers_structured: "Literature search",
  citation_graph_expand: "Citation graph",
};

const NOT_TESTED = {
  full_text_or_claim_grounding: "Whether the paper supports the claim it is cited for",
  retractions_outside_openalex_and_crossref: "Retractions recorded only outside OpenAlex and Crossref",
  proof_of_fabrication_or_intent: "Whether a missing reference was invented on purpose",
  crossref_retraction_notice: "Crossref retraction notices for some entries",
  retraction_status_for_selected_work: "Retraction status where no record was found",
  claimed_fields_without_indexed_metadata: "Claimed fields the registries hold no data for",
  matches_outside_first_eight_results_per_registry: "Title matches beyond the first eight results per registry",
  citation_formatting_without_indexed_title: "Formatted citations for records without a title",
  results_beyond_requested_upstream_pages: "Results beyond the requested page",
  pdf_url_reachability: "Whether the PDF links still open",
  retraction_screening: "Retraction status of the search results",
  citation_links_outside_openalex: "Citation links recorded outside OpenAlex",
  citation_relevance_or_quality: "Relevance or quality of the citing works",
  calendar_year_completeness: "Citation counts for the unfinished current year",
};

/** Plain-language form of a `not_tested` code; unknown codes are shown as written rather than hidden. */
export function notTested(code) {
  if (NOT_TESTED[code]) return NOT_TESTED[code];
  const source = /^(crossref|openalex|datacite|arxiv)(?:_(timeout|metadata_for_selected_work))?$/.exec(code);
  if (!source) return code.replaceAll("_", " ");
  const name = SOURCES[source[1]];
  if (source[2] === "timeout") return `${name} timed out`;
  if (source[2]) return `${name} holds no record for some entries`;
  return `${name} did not answer`;
}

export function countsLine(summary) {
  return VERDICT_ORDER.filter((verdict) => summary[verdict] > 0)
    .map((verdict) => `${summary[verdict]} ${VERDICTS[verdict].label.toLowerCase()}`).join(" · ");
}
