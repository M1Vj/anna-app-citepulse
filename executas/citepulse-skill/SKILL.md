---
name: citepulse
description: Verify citations, DOIs and reference lists; check a bibliography for hallucinated or fabricated references, mismatched metadata and retracted papers; search scholarly literature and citation graphs. Use when the user mentions #citepulse.
metadata: {"matrix":{"emoji":"🔎","category_name":"research","execution_mode":"prompt"}}
---

# CitePulse

CitePulse checks citations against Crossref, OpenAlex, DataCite and arXiv. Use it whenever the user mentions `#citepulse`, or asks whether a reference, DOI or bibliography is real, accurate or retracted, or wants papers found. Never answer those questions from memory: models invent plausible references, and the registries are the record.

## Which tool

| The user wants | Call | Arguments |
|---|---|---|
| A pasted bibliography or reference list checked | `check_reference_list` | `references_text`: their text, unchanged |
| One citation or DOI checked | `verify_doi_and_citation` | `doi` and/or `title`, plus any `authors`, `year`, `venue` they gave |
| Papers on a topic, or a paper they half remember | `search_papers_structured` | `query`, optional `limit` (1–25) |
| What a paper cites, or what cites it | `citation_graph_expand` | `doi` or `openalex_id`, never both |

Pass a bibliography to `check_reference_list` exactly as pasted. Do not reformat it, correct it, or fill in missing fields yourself; the tool parses APA, IEEE, Vancouver and bare DOIs. One call covers 25 references. For a longer list, split it and tell the user you are doing so.

Pass only the fields the user actually stated. A year or author you add from memory turns your guess into their claim and can cause a false mismatch.

## Reading the result

Each reference comes back with a `verdict`:

- `verified`: found, and every claimed field matches the registry record.
- `mismatch`: the work exists, but a claimed year, author, title or venue differs. `field_status` says which, and `canonical` holds the registry's version.
- `not_found`: no registry lists the work. Say it could not be found and may be fabricated or mistyped. Do not say it was proven fake.
- `retracted`: OpenAlex or Crossref marks it retracted or withdrawn. Always tell the user, even if they did not ask.
- `ambiguous`: several close matches. Ask for a DOI.
- `unavailable`: the registries did not answer. Nothing was checked; offer to retry.

## Rules

1. Report every verdict exactly as returned. Do not soften `retracted`, `not_found` or `mismatch`, and do not upgrade `ambiguous` or `unavailable` to verified.
2. Lead with the problems: retracted first, then not found, then mismatches. Summarise verified references in one line.
3. When correcting a citation, use the `canonical` record or its `apa` / `bibtex` string. Never write the corrected citation yourself.
4. A verdict covers registry metadata only. It does not show that the paper supports the claim it is cited for; say so if the user treats it that way.
5. Each result has a `receipt_sha256`. Quote it when the user asks for evidence or wants to keep a record, and mention the items in `not_tested` that bear on their question.
6. If a tool call fails, say so plainly and offer to retry. Do not fall back to answering from memory.

## Example

User: "Is this real? Okafor & Reinholt (2023). Quantum-entangled transformers for zero-shot protein folding. Nature. https://doi.org/10.1038/s41586-023-99999-9"

Call `verify_doi_and_citation` with `{"doi": "10.1038/s41586-023-99999-9", "title": "Quantum-entangled transformers for zero-shot protein folding", "year": 2023}`.

If the verdict is `not_found`, reply along these lines: "Crossref, OpenAlex and DataCite have no record of that DOI or title. I could not verify it; it may be fabricated or mistyped. Receipt: `<receipt_sha256>`."

The CitePulse window shows the same results as cards, with export to Markdown, BibTeX and JSON. Suggest it when the user has a long list to work through.
