# CitePulse for Anna

CitePulse audits bibliographies and single citations. Paste up to 25 references or check one DOI or title. It compares metadata from Crossref, OpenAlex and DataCite, and checks retraction evidence from Crossref and OpenAlex. Literature search also uses arXiv. The Executa needs no API keys.

| Executa tool | What it does |
| --- | --- |
| `check_reference_list` | Audit pasted APA, IEEE or Vancouver references, bare DOIs, or structured citation claims. |
| `verify_doi_and_citation` | Resolve one DOI or title and compare claimed authors, year, title and venue. |
| `search_papers_structured` | Find and deduplicate papers across OpenAlex, arXiv and Crossref. |
| `citation_graph_expand` | Explore incoming and outgoing OpenAlex citation links and annual citation counts. |

Open the workbench in Anna or use `#citepulse` in chat. The workbench keeps audit history in Anna Persistent Storage and exports JSON, Markdown and BibTeX. The JSON receipt includes a SHA-256 digest of its canonical fields, excluding `receipt_sha256` itself. Check the receipt for source coverage and untested claims. A missing record can reflect a typo, an indexing gap or a fabricated citation. Assessing whether a paper supports a claim requires reading the paper.

## Local development

Use Node.js 22.22.2 or newer in the Node 22 line and pnpm 12.21.0. The local Anna harness also needs [uv](https://docs.astral.sh/uv/getting-started/installation/).

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test:live
pnpm dev
```

`pnpm check` builds the Executa, typechecks, validates the Anna manifest and runs the offline suites. The live test checks one DOI over stdio. In the local harness, select **All five** and then **Audit references** to try the sample bibliography.

`pnpm build` regenerates the plugin in `executas/citepulse-node/dist/` and the portable archive at `executas/citepulse-node/release/citepulse-1.0.0.tar.gz`. Git tracks the lockfile, generated protocol manifest and third-party notices. The archive includes the bundled Node.js entry point and launchers for Anna's shared Node 22 runtime on macOS, Linux and Windows.

## Stage an Anna release

Use a release checkout. Start by checking that the tool and skill IDs agree across the project, then sign in to Anna.

```sh
pnpm set-tool-id status
npx anna-app login
```

For the first release, publish the tool and skill entries to mint their catalogue IDs. Save the `tool_id` printed by each command.

```sh
pnpm build
npx anna-app executa publish --cwd executas/citepulse-node
npx anna-app executa publish --cwd executas/citepulse-skill
```

Replace `TOOL_ID` and `SKILL_ID` with those IDs, then stage the app bundle and cut its version.

```sh
pnpm set-tool-id apply TOOL_ID --skill SKILL_ID
pnpm check
npx anna-app apps publish
```

Install the candidate from the [Anna Developer Console](https://anna.partners/developer) and run a sample audit. Check that **Saved audits** can reopen the receipt, then submit the version for review. After approval, publish the approved version from the console.
