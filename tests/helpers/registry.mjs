// Offline stand-ins for Crossref, OpenAlex, DataCite and arXiv. Any other host throws,
// so a test that reaches for the real network fails instead of passing by accident.

export const GOOD_DOI = "10.1234/fixture";
export const RETRACTED_DOI = "10.1234/retracted";
export const MISSING_DOI = "10.1234/never-registered";
export const DOWN_DOI = "10.1234/down";
export const GOOD_TITLE = "Café citations & reproducible science";
export const RETRACTED_TITLE = "Miracle outcomes from a twelve-patient cohort";
export const WORK_ID = "W123456";

const TITLE_ONLY_DOI = "10.1038/171737a0";
const WORKS = {
  [GOOD_DOI]: { id: WORK_ID, title: GOOD_TITLE, year: 2022, venue: "Journal of Citations", retracted: false,
    authors: [["Ana-Maria", "García"], ["Kai", "Tan"]] },
  [RETRACTED_DOI]: { id: "W654321", title: RETRACTED_TITLE, year: 2011, venue: "Annals of Small Samples", retracted: true,
    authors: [["Rowan", "Ashby"]] },
  "10.1038/nature14539": { id: "W3", title: "Deep learning", year: 2015, venue: "Nature", retracted: false,
    authors: [["Yann", "LeCun"], ["Yoshua", "Bengio"], ["Geoffrey", "Hinton"]] },
  "10.1016/s0140-6736(97)11096-0": { id: "W4", year: 1998, venue: "The Lancet", retracted: true,
    title: "Ileal-lymphoid-nodular hyperplasia, non-specific colitis, and pervasive developmental disorder in children",
    authors: [["Andrew", "Wakefield"], ["Simon", "Murch"], ["Anthony", "Anthony"]] },
  "10.48550/arxiv.1706.03762": { id: "W5", title: "Attention Is All You Need", year: 2017, venue: "arXiv", retracted: false,
    authors: [["Ashish", "Vaswani"], ["Noam", "Shazeer"], ["Illia", "Polosukhin"]] },
  [TITLE_ONLY_DOI]: { id: "W6", title: "Molecular structure of nucleic acids: A structure for deoxyribose nucleic acid",
    year: 1953, venue: "Nature", retracted: false, authors: [["James", "Watson"], ["Francis", "Crick"]] },
};

const crossref = (doi, work) => ({
  DOI: doi, title: [work.title.replace("&", "&amp;")], author: work.authors.map(([given, family]) => ({ given, family })),
  issued: { "date-parts": [[work.year, 5, 1]] }, "container-title": [work.venue], publisher: "Example Press",
  type: "journal-article", volume: "3", issue: "2", page: "100-108", "is-referenced-by-count": 16,
});

const openalex = (doi, work) => ({
  id: `https://openalex.org/${work.id}`, doi: `https://doi.org/${doi}`, title: work.title,
  authorships: work.authors.map((name) => ({ author: { display_name: name.join(" ") } })),
  publication_year: work.year, type: "article", is_retracted: work.retracted, cited_by_count: 18,
  primary_location: { source: { display_name: work.venue } },
  best_oa_location: { pdf_url: "https://papers.example/fixture.pdf", is_oa: true },
  referenced_works_count: 2, counts_by_year: [{ year: 2024, cited_by_count: 4 }, { year: 2025, cited_by_count: 6 }],
});

const datacite = (doi, work) => ({
  id: doi,
  attributes: {
    doi, titles: [{ title: work.title }], creators: work.authors.map(([givenName, familyName]) => ({ givenName, familyName })),
    publicationYear: work.year, publisher: "Example Archive", types: { resourceTypeGeneral: "Dataset" },
  },
});

const arxivFeed = (entries) => `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom" xmlns:openSearch="http://a9.com/-/spec/opensearch/1.1/">
<openSearch:totalResults>${entries ? 1 : 0}</openSearch:totalResults>${entries}</feed>`;

const ARXIV_ENTRY = `<entry>
  <id>http://arxiv.org/abs/2210.01234v3</id><title>Café citations &amp; reproducible science</title>
  <published>2022-10-01T08:01:02Z</published><author><name>Ana-Maria García</name></author>
  <arxiv:doi>${GOOD_DOI}</arxiv:doi><link title="pdf" href="http://arxiv.org/pdf/2210.01234v3" type="application/pdf"/>
</entry>`;

const json = (body) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const missing = () => new Response(null, { status: 404 });
const mentionsFixture = (text) => /citations|reproducible/i.test(text);
const searchMatches = (text) => {
  if (/deoxyribose nucleic acid/i.test(text)) return [TITLE_ONLY_DOI];
  return mentionsFixture(text) ? [GOOD_DOI] : [];
};

export const calls = [];

export async function offlineFetch(input) {
  const url = new URL(input instanceof Request ? input.url : input);
  calls.push(url);
  const path = decodeURIComponent(url.pathname);
  if (path.includes(DOWN_DOI)) return new Response("upstream failure", { status: 500 });

  switch (url.hostname) {
    case "api.crossref.org": {
      if (path.startsWith("/works/")) {
        const doi = path.slice("/works/".length);
        return WORKS[doi] ? json({ message: crossref(doi, WORKS[doi]) }) : missing();
      }
      if (path !== "/works") return missing();
      if (url.searchParams.has("filter")) return json({ message: { items: [] } });
      const text = url.searchParams.get("query.bibliographic") ?? url.searchParams.get("query") ?? "";
      return json({ message: { items: searchMatches(text).map((doi) => crossref(doi, WORKS[doi])) } });
    }
    case "api.openalex.org": {
      if (path.startsWith("/works/")) {
        const key = path.slice("/works/".length);
        const doi = key.startsWith("doi:") ? key.slice(4) : Object.keys(WORKS).find((candidate) => WORKS[candidate].id === key);
        return doi && WORKS[doi] ? json(openalex(doi, WORKS[doi])) : missing();
      }
      if (path !== "/works") return missing();
      const filter = url.searchParams.get("filter");
      if (filter?.startsWith("doi:")) {
        return json({ results: filter.slice(4).split("|").filter((doi) => WORKS[doi]).map((doi) => openalex(doi, WORKS[doi])) });
      }
      const text = url.searchParams.get("search") ?? "";
      return json({ results: (filter ? [GOOD_DOI] : searchMatches(text)).map((doi) => openalex(doi, WORKS[doi])) });
    }
    case "api.datacite.org": {
      if (path.startsWith("/dois/")) {
        const doi = path.slice("/dois/".length);
        return WORKS[doi] ? json({ data: datacite(doi, WORKS[doi]) }) : missing();
      }
      return json({ data: searchMatches(url.searchParams.get("query") ?? "").map((doi) => datacite(doi, WORKS[doi])) });
    }
    case "export.arxiv.org":
      return new Response(arxivFeed(mentionsFixture(url.searchParams.get("search_query") ?? "") ? ARXIV_ENTRY : ""));
    default:
      throw new Error(`Offline fixtures refuse to contact ${url.hostname}.`);
  }
}
