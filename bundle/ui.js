import { fileName, FORMATS } from "./exporters.js";
import { createHistory } from "./history.js";
import { createHost, toHostError } from "./host.js";
import { FIELD_STATES, FLAGS, notTested, SOURCES, TOOLS, VERDICT_ORDER, VERDICTS } from "./labels.js";
import { checkDigest, shortDigest } from "./receipt.js";
import { CLAIM_SAMPLES, REFERENCE_SAMPLES, SEARCH_SAMPLES } from "./samples.js";

const TABS = ["references", "verify", "search", "history"];
const TAB_OF_TOOL = {
  check_reference_list: "references",
  verify_doi_and_citation: "verify",
  search_papers_structured: "search",
  citation_graph_expand: "search",
};
const OUTPUT_OF_TOOL = {
  check_reference_list: "references-output",
  verify_doi_and_citation: "verify-output",
  search_papers_structured: "search-output",
  citation_graph_expand: "graph-output",
};
const MAX_TEXT = 60_000;
const GRAPH_LIMIT = 10;
const number = new Intl.NumberFormat("en");

/**
 * @typedef {object} AnnaBridge
 * @property {{invoke(args: {tool_id: string, method: string, args: object, timeoutMs: number}): Promise<unknown>}} tools
 * @property {{get(args: {key: string}): Promise<unknown>, set(args: {key: string, value: unknown}): Promise<unknown>, delete(args: {key: string}): Promise<unknown>}} storage
 * @property {{set_title(args: {title: string}): Promise<unknown>}} [window]
 * @property {string} [theme]
 * @property {unknown} [entryPayload]
 * @property {(name: string, listener: (payload: unknown) => void) => void} [on]
 * @property {(listener: (payload: unknown) => void) => void} [onThemeChange]
 */

/** @param {{anna?: AnnaBridge | null, document?: Document, window?: Window & typeof globalThis}} [options] */
export function startApp({ anna = null, document: doc = globalThis.document, window: win = globalThis.window } = {}) {
  const host = createHost(anna);
  const history = createHistory(host);
  const $ = (id) => doc.getElementById(id);
  const runs = {};
  let toastTimer;

  function h(tag, props, ...children) {
    const node = doc.createElement(tag);
    for (const [key, value] of Object.entries(props ?? {})) {
      if (value === undefined || value === null || value === false) continue;
      if (key === "class") node.className = value;
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? "" : String(value));
    }
    node.append(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false && child !== ""));
    return node;
  }
  const button = (label, onclick, props) => h("button", { type: "button", class: "button button--quiet", onclick, ...props }, label);

  function toast(message) {
    const node = $("toast");
    node.textContent = message;
    node.hidden = false;
    win.clearTimeout(toastTimer);
    toastTimer = win.setTimeout(() => { node.hidden = true; }, 4200);
  }

  async function copy(text, what) {
    let done = false;
    try {
      await win.navigator.clipboard.writeText(text);
      done = true;
    } catch {
      try {
        const area = h("textarea", { class: "offscreen", readonly: true, "aria-hidden": "true" });
        area.value = text;
        doc.body.append(area);
        area.select();
        done = doc.execCommand("copy");
        area.remove();
      } catch {
        done = false;
      }
    }
    toast(done ? `${what} copied.` : "Copying is blocked in this window. Open Export and select the text instead.");
    return done;
  }

  function showTab(name, { focus = false } = {}) {
    const tab = TABS.includes(name) ? name : "references";
    for (const id of TABS) {
      const selected = id === tab;
      const control = $(`tab-${id}`);
      control.setAttribute("aria-selected", String(selected));
      control.tabIndex = selected ? 0 : -1;
      $(`panel-${id}`).hidden = !selected;
      if (selected && focus) control.focus();
    }
    if (tab === "history") void renderHistory();
    return tab;
  }

  /** Runs one request per slot at a time and drops answers that a newer request has overtaken. */
  async function run(slot, { trigger, output, pending, work, retry }) {
    const turn = (runs[slot] = (runs[slot] ?? 0) + 1);
    const current = () => runs[slot] === turn;
    const started = Date.now();
    const note = h("p", { class: "pending", role: "status" }, pending);
    output.replaceChildren(note);
    if (trigger) {
      trigger.disabled = true;
      trigger.setAttribute("aria-busy", "true");
    }
    const clock = win.setInterval(() => {
      note.textContent = `${pending} ${Math.round((Date.now() - started) / 1000)} s`;
    }, 1000);
    try {
      const value = await work();
      return current() ? value : undefined;
    } catch (failure) {
      if (current()) output.replaceChildren(problem(toHostError(failure), retry));
      return undefined;
    } finally {
      win.clearInterval(clock);
      if (current() && trigger) {
        trigger.disabled = false;
        trigger.removeAttribute("aria-busy");
      }
    }
  }

  function problem(error, retry) {
    const input = error.code === "INVALID_INPUT";
    return h("div", { class: "notice notice--error", role: "alert", "data-code": error.code },
      h("p", { class: "notice__title" }, input ? "Check the input" : "The audit did not run"),
      h("p", null, error.message),
      error.retryable && retry ? button("Try again", retry, { class: "button" }) : null);
  }

  // ── Papers and verdicts ────────────────────────────────────────────────────

  const doiUrl = (doi) => `https://doi.org/${doi.split("/").map(encodeURIComponent).join("/")}`;
  const safeLink = (url) => {
    try {
      return new URL(url).protocol === "https:" ? url : null;
    } catch {
      return null;
    }
  };
  const external = (href, label, props) => h("a", { href, target: "_blank", rel: "noopener noreferrer", ...props }, label);

  function people(authors, max = 4) {
    if (!authors?.length) return "";
    return authors.length > max ? `${authors.slice(0, max).join(", ")}, and ${authors.length - max} more` : authors.join(", ");
  }

  function byline(paper) {
    return [people(paper.authors), paper.year, paper.venue].filter(Boolean).join(" · ");
  }

  function identifiers(paper) {
    const pdf = paper.open_access_pdf_url && safeLink(paper.open_access_pdf_url);
    const items = [
      paper.doi && external(doiUrl(paper.doi), paper.doi, { class: "mono" }),
      !paper.doi && paper.arxiv_id && external(`https://arxiv.org/abs/${encodeURIComponent(paper.arxiv_id)}`, `arXiv:${paper.arxiv_id}`, { class: "mono" }),
      Number.isFinite(paper.citation_count) && h("span", null, `${number.format(paper.citation_count)} citations`),
      pdf && external(pdf, "Open-access PDF"),
    ].filter(Boolean);
    return items.length ? h("p", { class: "ids" }, items) : null;
  }

  function graphArgs(paper) {
    if (paper.openalex_id) return { openalex_id: paper.openalex_id };
    if (paper.doi) return { doi: paper.doi };
    if (paper.arxiv_id) return { doi: `10.48550/arxiv.${paper.arxiv_id}` };
    return null;
  }

  function paperTools(paper, { graph = true, verify = true } = {}) {
    const args = graphArgs(paper);
    return h("div", { class: "tools" },
      graph && args && button("Citation graph", () => void expandGraph(paper, args)),
      verify && paper.doi && button("Verify", () => fillClaim({ doi: paper.doi }, { run: true })),
      paper.bibtex && button("Copy BibTeX", () => void copy(paper.bibtex, "BibTeX")),
      paper.apa && button("Copy APA", () => void copy(paper.apa, "APA citation")));
  }

  function stamp(verdict) {
    const known = VERDICTS[verdict] ?? { label: verdict, tone: "idle", note: "" };
    return h("span", { class: `stamp stamp--${known.tone}`, title: known.note }, known.label);
  }

  function differences(result, claim) {
    const registry = result.canonical;
    const state = result.field_status ?? {};
    if (!registry || !claim) return [];
    return [
      state.year === "mismatch" && claim.year && registry.year && `Cited as ${claim.year}. The registry says ${registry.year}.`,
      state.authors === "mismatch" && claim.authors?.length && `Cited authors: ${people(claim.authors)}. Registry: ${people(registry.authors)}.`,
      state.title === "mismatch" && claim.title && `Cited title: “${claim.title}”.`,
      state.venue === "mismatch" && claim.venue && registry.venue && `Cited venue: ${claim.venue}. The registry says ${registry.venue}.`,
    ].filter(Boolean);
  }

  function entry(result, { claim, position, raw } = {}) {
    const known = VERDICTS[result.verdict] ?? { tone: "idle", note: "" };
    const paper = result.canonical;
    const title = paper?.title || claim?.title || claim?.doi || "Unidentified reference";
    const checks = Object.entries(result.field_status ?? {}).filter(([, state]) => state !== "not_claimed");
    const flags = (result.flags ?? []).filter((flag) => !/_mismatch$/.test(flag)).map((flag) => FLAGS[flag] ?? flag.replaceAll("_", " "));
    const lookups = (result.source_results ?? []).map((source) => {
      const found = source.candidates === null ? "no answer" : source.candidates === 0 ? "nothing" : `${source.candidates} found`;
      return `${SOURCES[source.source] ?? source.source}: ${found}`;
    });
    return h("article", { class: `entry entry--${known.tone}`, "data-verdict": result.verdict },
      h("header", { class: "entry__head" },
        position !== undefined && h("span", { class: "entry__no", "aria-hidden": "true" }, String(position).padStart(2, "0")),
        stamp(result.verdict),
        h("h3", { class: "entry__title" }, title)),
      h("p", { class: "entry__note" }, known.note),
      paper ? h("p", { class: "entry__by" }, byline(paper)) : claim?.doi && h("p", { class: "ids" }, h("span", { class: "mono" }, claim.doi)),
      paper && identifiers(paper),
      checks.length > 0 && h("ul", { class: "checks", "aria-label": "Claimed fields" }, checks.map(([field, state]) =>
        h("li", { class: `check check--${state}` },
          h("span", { class: "check__mark", "aria-hidden": "true" }, FIELD_STATES[state]?.mark ?? "?"),
          `${field[0].toUpperCase()}${field.slice(1)} ${FIELD_STATES[state]?.word ?? state}`))),
      differences(result, claim).map((text) => h("p", { class: "entry__diff" }, text)),
      flags.length > 0 && h("ul", { class: "flags" }, flags.map((text) => h("li", null, text))),
      lookups.length > 0 && h("p", { class: "entry__sources" }, lookups.join(" · ")),
      raw && h("details", { class: "entry__raw" }, h("summary", null, "As pasted"), h("p", null, raw)),
      paper && paperTools(paper, { verify: false }));
  }

  function paperRow(paper, options) {
    return h("li", { class: "paper" },
      h("h3", { class: "paper__title" }, paper.title || "Untitled work"),
      byline(paper) && h("p", { class: "entry__by" }, byline(paper)),
      identifiers(paper),
      paperTools(paper, options));
  }

  // ── Receipt and export ─────────────────────────────────────────────────────

  function exportPanel(record) {
    const area = h("textarea", { class: "export__text mono", readonly: true, rows: 10, spellcheck: "false", "aria-label": "Export preview" });
    const panel = h("div", { class: "export", hidden: true });
    let format = "markdown";
    const tabs = Object.entries(FORMATS).map(([id, spec]) => button(spec.label, () => select(id), { "data-format": id, "aria-pressed": "false" }));
    function select(id) {
      format = id;
      area.value = FORMATS[id].render(record);
      for (const tab of tabs) tab.setAttribute("aria-pressed", String(tab.dataset.format === id));
    }
    function download() {
      try {
        const url = win.URL.createObjectURL(new win.Blob([area.value], { type: FORMATS[format].mime }));
        const link = h("a", { href: url, download: fileName(record, format), class: "offscreen" });
        doc.body.append(link);
        link.click();
        link.remove();
        win.setTimeout(() => win.URL.revokeObjectURL(url), 1000);
      } catch {
        toast("Downloads are blocked in this window. Copy the text instead.");
      }
    }
    panel.append(
      h("div", { class: "export__bar", role: "group", "aria-label": "Export format" }, tabs),
      area,
      h("div", { class: "tools" },
        button("Copy", () => void copy(area.value, FORMATS[format].label), { class: "button" }),
        button("Download file", download, { class: "button" })));
    return {
      panel,
      open(id) {
        const same = !panel.hidden && format === id;
        panel.hidden = same;
        if (!same) {
          select(id);
          area.focus();
          area.select();
        }
      },
    };
  }

  function receiptPanel(record, { autosave }) {
    const { receipt } = record;
    const digestState = h("span", { class: "receipt__check", "data-state": "pending" }, "Recomputing the digest in this window…");
    const saveState = h("span", { class: "receipt__saved" });
    const exporter = exportPanel(record);
    const checked = checkDigest(receipt, win.crypto?.subtle);
    const save = async () => {
      saveState.textContent = "Saving…";
      const outcome = await checked === "mismatch"
        ? { saved: false, reason: "This receipt cannot be saved because its digest does not match." }
        : await history.add(record);
      saveState.dataset.state = outcome.saved ? "saved" : "unsaved";
      saveState.replaceChildren(outcome.saved ? (outcome.duplicate ? "Already in saved audits." : "Saved to history.") : outcome.reason);
    };
    if (autosave === "now") void save();
    else if (autosave === "manual") saveState.append(button("Save to history", () => void save()));
    else if (autosave) saveState.textContent = autosave;

    void checked.then((state) => {
      digestState.dataset.state = state;
      digestState.textContent = state === "match" ? "Digest recomputed in this window: it matches."
        : state === "mismatch" ? "The digest does not match this receipt. Treat it as altered."
          : "Digest not recomputed: this window has no Web Crypto.";
    });

    return h("section", { class: "receipt", "aria-label": "Receipt" },
      h("h3", { class: "receipt__title" }, "Receipt"),
      h("dl", { class: "receipt__grid" },
        h("dt", null, "SHA-256"),
        h("dd", null,
          h("code", { class: "mono receipt__digest", title: receipt.receipt_sha256 }, receipt.receipt_sha256),
          button("Copy", () => void copy(receipt.receipt_sha256, "Digest"))),
        h("dt", null, "Schema"), h("dd", null, h("code", { class: "mono" }, receipt.schema_version)),
        h("dt", null, "Sources"), h("dd", null, receipt.sources.map((source) => SOURCES[source] ?? source).join(", ")),
        h("dt", null, "Check"), h("dd", null, digestState),
        h("dt", null, "History"), h("dd", null, saveState)),
      h("details", { class: "receipt__limits" },
        h("summary", null, `What this did not test (${receipt.not_tested.length})`),
        h("ul", null, receipt.not_tested.map((item) => h("li", null, notTested(item))))),
      h("div", { class: "tools", role: "group", "aria-label": "Export this receipt" },
        h("span", { class: "tools__lead" }, "Export"),
        Object.entries(FORMATS).map(([id, spec]) => button(spec.label, () => exporter.open(id), { class: "button", "data-export": id }))),
      exporter.panel);
  }

  // ── Result bodies ──────────────────────────────────────────────────────────

  function referenceBody(record) {
    const { result } = record.receipt;
    const raws = new Map((record.parsed?.entries ?? []).map((item) => [item.index, item.raw]));
    const ordered = [...result.references].sort((left, right) =>
      VERDICT_ORDER.indexOf(left.verdict) - VERDICT_ORDER.indexOf(right.verdict) || left.index - right.index);
    const skipped = record.parsed?.skipped ?? [];
    return [
      h("div", { class: "tally", role: "group", "aria-label": "Verdict counts" },
        h("p", { class: "tally__total" }, h("strong", null, String(result.total)), result.total === 1 ? " reference checked" : " references checked"),
        VERDICT_ORDER.filter((verdict) => result.summary[verdict] > 0).map((verdict) =>
          h("p", { class: `tally__cell tally__cell--${VERDICTS[verdict].tone}` }, h("strong", null, String(result.summary[verdict])), ` ${VERDICTS[verdict].label.toLowerCase()}`))),
      result.status === "partial" && h("p", { class: "notice" }, "Some registries did not answer for every entry. The receipt lists what was left untested."),
      h("div", { class: "entries" }, ordered.map((reference) =>
        entry(reference, { claim: reference.claim, position: reference.index + 1, raw: raws.get(reference.index) }))),
      skipped.length > 0 && h("section", { class: "skipped" },
        h("h3", null, `Not checked (${skipped.length})`),
        h("ul", null, skipped.map((item) => h("li", null, h("span", { class: "skipped__raw" }, item.raw), h("span", { class: "skipped__why" }, item.reason))))),
    ];
  }

  function searchBody(record) {
    const { result, input } = record.receipt;
    const silent = Object.entries(result.counts_by_source ?? {}).filter(([, count]) => count === null).map(([source]) => SOURCES[source] ?? source);
    return [
      h("h2", { class: "output__title" }, `${result.papers.length} ${result.papers.length === 1 ? "paper" : "papers"} for “${input.query}”`),
      silent.length > 0 && h("p", { class: "notice" }, `${silent.join(" and ")} did not answer, so these results are incomplete.`),
      result.papers.length ? h("ol", { class: "papers" }, result.papers.map((paper) => paperRow(paper)))
        : h("p", { class: "empty" }, "No registry returned a match. Try fewer or different words."),
    ];
  }

  function graphBody(record) {
    const { result } = record.receipt;
    if (!result.work) return [h("p", { class: "empty" }, "OpenAlex has no record of this work, so there is no citation graph to show.")];
    const velocity = result.citation_velocity;
    const trend = velocity?.latest_year_citations != null
      ? `${number.format(velocity.latest_year_citations)} citations in ${velocity.latest_reported_year}`
        + (velocity.year_over_year_delta != null ? ` (${velocity.year_over_year_delta >= 0 ? "+" : "−"}${number.format(Math.abs(velocity.year_over_year_delta))} on the year before)` : "")
      : null;
    const column = (title, note, papers, empty) => h("section", { class: "graph__col" },
      h("h3", null, title, h("small", null, note)),
      papers.length ? h("ol", { class: "papers" }, papers.map((paper) => paperRow(paper))) : h("p", { class: "empty" }, empty));
    return [
      h("article", { class: "focal" },
        h("p", { class: "focal__lead" }, "Citation graph for"),
        h("h2", { class: "output__title" }, result.work.title || "Untitled work"),
        h("p", { class: "entry__by" }, byline(result.work)),
        identifiers(result.work),
        trend && h("p", { class: "focal__trend" }, trend),
        paperTools(result.work, { graph: false })),
      h("div", { class: "graph" },
        column("Cited by", ` ${result.citing_works.length} most cited`, result.citing_works, "OpenAlex lists no citing works."),
        column("References", ` ${result.referenced_works.length} of ${result.referenced_count ?? "?"}`, result.referenced_works, "OpenAlex lists no references for this work.")),
    ];
  }

  const BODIES = {
    check_reference_list: referenceBody,
    verify_doi_and_citation: (record) => [entry(record.receipt.result, { claim: record.receipt.input })],
    search_papers_structured: searchBody,
    citation_graph_expand: graphBody,
  };

  function show(record, { autosave, banner, before } = {}) {
    const output = $(OUTPUT_OF_TOOL[record.tool]);
    output.replaceChildren(h("div", { class: "result", "data-tool": record.tool, "data-digest": record.receipt.receipt_sha256 },
      banner && h("p", { class: "notice" }, banner),
      before,
      BODIES[record.tool](record),
      receiptPanel(record, { autosave })));
    void host.setTitle(`CitePulse · ${record.headline}`);
    return output;
  }

  // ── Actions ────────────────────────────────────────────────────────────────

  function describeText() {
    const value = $("references-text").value;
    const lines = value.split("\n").filter((line) => line.trim()).length;
    const count = $("references-count");
    count.dataset.state = value.length > MAX_TEXT ? "over" : "";
    count.textContent = !value.trim() ? "Nothing pasted yet."
      : value.length > MAX_TEXT ? `${number.format(value.length)} characters. The limit is ${number.format(MAX_TEXT)}; split the list.`
        : `${lines} ${lines === 1 ? "line" : "lines"} · ${number.format(value.length)} characters`;
  }

  async function auditReferences() {
    const output = $("references-output");
    const text = $("references-text").value;
    if (!text.trim()) {
      output.replaceChildren(problem({ code: "INVALID_INPUT", message: "Paste at least one reference, or add a sample." }));
      $("references-text").focus();
      return;
    }
    const record = await run("references", {
      trigger: $("references-run"), output, retry: () => void auditReferences(),
      pending: "Checking each reference against Crossref, OpenAlex and DataCite…",
      work: () => host.invoke("check_reference_list", { references_text: text }),
    });
    if (record) show(record, { autosave: "now" });
  }

  function readClaim() {
    const value = (id) => $(id).value.trim();
    const authors = value("verify-authors").split(/\s*;\s*|\n+/).map((name) => name.trim()).filter(Boolean);
    const year = value("verify-year");
    return {
      ...(value("verify-doi") && { doi: value("verify-doi") }),
      ...(value("verify-claimed-title") && { title: value("verify-claimed-title") }),
      ...(authors.length && { authors }),
      ...(year && { year: /^\d{4}$/.test(year) ? Number(year) : year }),
      ...(value("verify-venue") && { venue: value("verify-venue") }),
    };
  }

  async function verifyClaim() {
    const output = $("verify-output");
    const claim = readClaim();
    if (!claim.doi && !claim.title) {
      output.replaceChildren(problem({ code: "INVALID_INPUT", message: "Enter a DOI or a title to identify the citation." }));
      $("verify-doi").focus();
      return;
    }
    if (claim.year !== undefined && typeof claim.year !== "number") {
      output.replaceChildren(problem({ code: "INVALID_INPUT", message: "The year must be four digits, such as 2015." }));
      $("verify-year").focus();
      return;
    }
    const record = await run("verify", {
      trigger: $("verify-run"), output, retry: () => void verifyClaim(),
      pending: "Looking the citation up in Crossref, OpenAlex and DataCite…",
      work: () => host.invoke("verify_doi_and_citation", claim),
    });
    if (record) show(record, { autosave: "now" });
  }

  function fillClaim(claim, { run: runNow = false } = {}) {
    const set = (id, value) => { $(id).value = value === undefined || value === null ? "" : String(value); };
    set("verify-doi", claim.doi);
    set("verify-claimed-title", claim.title);
    set("verify-authors", Array.isArray(claim.authors) ? claim.authors.join("; ") : claim.authors);
    set("verify-year", claim.year);
    set("verify-venue", claim.venue);
    $("verify-output").replaceChildren();
    showTab("verify");
    if (runNow) void verifyClaim();
    else $("verify-doi").focus();
  }

  async function search() {
    const output = $("search-output");
    const query = $("search-query").value.trim();
    if (!query) {
      output.replaceChildren(problem({ code: "INVALID_INPUT", message: "Type a few words to search for." }));
      $("search-query").focus();
      return;
    }
    $("graph-output").replaceChildren();
    const record = await run("search", {
      trigger: $("search-run"), output, retry: () => void search(),
      pending: "Searching OpenAlex, arXiv and Crossref. arXiv is slow by design…",
      work: () => host.invoke("search_papers_structured", { query, limit: Number($("search-limit").value) }),
    });
    if (record) show(record, { autosave: "manual" });
  }

  const trail = [];
  function trailNav() {
    if (trail.length < 2) return null;
    return h("nav", { class: "trail", "aria-label": "Citation trail" }, trail.map((step, index) =>
      index === trail.length - 1 ? h("span", { "aria-current": "page" }, step.label)
        : [button(step.label, () => { trail.length = index; void expandGraph(step.paper, step.args); }), h("span", { "aria-hidden": "true" }, "›")]));
  }

  async function expandGraph(paper, args) {
    const output = $("graph-output");
    showTab("search");
    const label = (paper.title || paper.doi || "Untitled work").slice(0, 60);
    if (trail.at(-1)?.label !== label) trail.push({ label, paper, args });
    output.scrollIntoView?.({ block: "start", behavior: "smooth" });
    const record = await run("graph", {
      output, retry: () => void expandGraph(paper, args),
      pending: `Reading the citation graph for “${label}” from OpenAlex…`,
      work: () => host.invoke("citation_graph_expand", { ...args, limit: GRAPH_LIMIT }),
    });
    if (record) {
      show(record, {
        autosave: "manual",
        before: h("div", { class: "graph__bar" }, trailNav(), button("Close graph", () => { trail.length = 0; output.replaceChildren(); })),
      });
    } else if (trail.at(-1)?.label === label && output.querySelector(".notice--error")) trail.pop();
  }

  // ── History ────────────────────────────────────────────────────────────────

  const when = (at) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

  async function renderHistory() {
    const output = $("history-output");
    const clear = $("history-clear");
    if (!host.connected) {
      clear.hidden = true;
      output.replaceChildren(h("p", { class: "empty" }, "History is kept in Anna storage. Open CitePulse from your Anna dashboard to see saved audits."));
      return;
    }
    let items;
    try {
      items = await history.list();
    } catch {
      clear.hidden = true;
      output.replaceChildren(h("div", { class: "notice notice--error", role: "alert" },
        h("p", { class: "notice__title" }, "Saved audits could not be loaded"),
        h("p", null, "Anna storage did not answer."),
        button("Try again", () => void renderHistory(), { class: "button" })));
      return;
    }
    clear.hidden = items.length === 0;
    if (!items.length) {
      output.replaceChildren(h("p", { class: "empty" }, "No saved audits yet. Run an audit and its receipt is kept here."));
      return;
    }
    output.replaceChildren(h("ol", { class: "ledger" }, items.map((item) =>
      h("li", { class: "ledger__row", "data-id": item.id },
        h("div", { class: "ledger__main" },
          h("p", { class: "ledger__kind" }, `${TOOLS[item.tool] ?? item.tool} · ${when(item.at)}`),
          h("p", { class: "ledger__headline" }, item.headline),
          h("p", { class: "ledger__digest mono", title: item.digest }, `sha256 ${shortDigest(item.digest)}`)),
        h("div", { class: "tools" },
          button("Open", () => void openSaved(item.id), { class: "button" }),
          button("Delete", async () => {
            try {
              await history.remove(item.id);
            } catch {
              toast("Anna storage refused the delete. Try again.");
            }
            void renderHistory();
          }, { "aria-label": `Delete audit ${item.headline}` }))))));
  }

  async function openSaved(id) {
    let stored = null;
    try {
      stored = await history.open(id);
    } catch {
      toast("Anna storage did not answer. Try again.");
      return;
    }
    if (!stored || !BODIES[stored.tool] || stored.receipt.tool !== stored.tool) {
      toast("That saved audit is no longer in storage.");
      void renderHistory();
      return;
    }
    if (stored.tool === "citation_graph_expand") trail.length = 0;
    showTab(TAB_OF_TOOL[stored.tool]);
    show({ tool: stored.tool, headline: stored.headline, receipt: stored.receipt, parsed: stored.parsed ?? undefined },
      { autosave: `Saved ${when(stored.at)}.`, banner: `Saved audit from ${when(stored.at)}. Run it again to check the registries as they are now.` });
  }

  // ── Wiring ─────────────────────────────────────────────────────────────────

  function applyPayload(payload) {
    if (!payload || typeof payload !== "object") return;
    const string = (key) => (typeof payload[key] === "string" && payload[key].trim() ? payload[key].slice(0, MAX_TEXT) : undefined);
    const auto = payload.auto_run === true;
    if (string("references_text")) {
      $("references-text").value = string("references_text");
      describeText();
      showTab("references");
      if (auto) void auditReferences();
    } else if (string("doi") || string("title")) {
      fillClaim({
        doi: string("doi"), title: string("title"), venue: string("venue"),
        authors: Array.isArray(payload.authors) ? payload.authors.filter((name) => typeof name === "string") : string("authors"),
        year: typeof payload.year === "number" || typeof payload.year === "string" ? payload.year : undefined,
      }, { run: auto });
    } else if (string("query")) {
      $("search-query").value = string("query").slice(0, 500);
      showTab("search");
      if (auto) void search();
    } else if (TABS.includes(payload.tab)) showTab(payload.tab);
  }

  function applyTheme(theme) {
    const dark = theme === "dark" || (theme !== "light" && win.matchMedia?.("(prefers-color-scheme: dark)").matches);
    doc.documentElement.dataset.theme = dark ? "dark" : "light";
  }

  const sample = (label, hint, onclick) => button(label, onclick, { class: "chip", title: hint });
  $("references-samples").append(
    REFERENCE_SAMPLES.map((item) => sample(item.label, item.hint, () => {
      const area = $("references-text");
      if (!area.value.includes(item.text)) area.value = `${area.value.trimEnd()}${area.value.trim() ? "\n" : ""}${item.text}\n`;
      describeText();
    })),
    sample("All five", "Load every sample at once.", () => {
      $("references-text").value = `${REFERENCE_SAMPLES.map((item, index) => `[${index + 1}] ${item.text}`).join("\n")}\n`;
      describeText();
    }));
  $("verify-samples").append(CLAIM_SAMPLES.map((item) => sample(item.label, "Fill the form with this citation.", () => fillClaim(item.claim))));
  $("search-samples").append(SEARCH_SAMPLES.map((query) => sample(query, "Run this search.", () => {
    $("search-query").value = query;
    void search();
  })));

  const submit = (id, action) => $(id).addEventListener("submit", (event) => {
    event.preventDefault();
    void action();
  });
  submit("references-form", auditReferences);
  submit("verify-form", verifyClaim);
  submit("search-form", search);
  $("references-text").addEventListener("input", describeText);
  $("references-text").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void auditReferences();
    }
  });
  $("references-clear").addEventListener("click", () => {
    $("references-text").value = "";
    $("references-output").replaceChildren();
    describeText();
    $("references-text").focus();
  });
  $("verify-form").addEventListener("reset", () => $("verify-output").replaceChildren());
  $("history-clear").addEventListener("click", async (event) => {
    const control = event.currentTarget;
    if (control.dataset.armed !== "true") {
      control.dataset.armed = "true";
      control.textContent = "Confirm: delete all";
      win.setTimeout(() => {
        control.dataset.armed = "";
        control.textContent = "Delete all";
      }, 4000);
      return;
    }
    control.dataset.armed = "";
    control.textContent = "Delete all";
    try {
      await history.clear();
    } catch {
      toast("Anna storage refused the delete. Try again.");
    }
    void renderHistory();
  });

  for (const id of TABS) {
    const control = $(`tab-${id}`);
    control.addEventListener("click", () => showTab(id));
    control.addEventListener("keydown", (event) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      const target = event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1
        : step ? (TABS.indexOf(id) + step + TABS.length) % TABS.length : -1;
      if (target < 0) return;
      event.preventDefault();
      showTab(TABS[target], { focus: true });
    });
  }

  const status = $("status");
  status.dataset.state = host.connected ? "online" : "offline";
  status.textContent = host.connected ? "Connected to Anna" : "Preview: not connected to Anna";
  applyTheme(anna?.theme);
  try {
    anna?.onThemeChange?.((change) => applyTheme(change?.theme ?? change));
    anna?.on?.("entry_payload", applyPayload);
  } catch {
    // Older SDK builds lack these hooks; the app works without live theme or payload updates.
  }
  describeText();
  applyPayload(anna?.entryPayload);

  return { host, history, showTab, applyPayload };
}
