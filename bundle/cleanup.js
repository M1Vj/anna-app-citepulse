// Offline editorial pass. Never resolve identifiers or infer missing metadata.
export const MAX_TEXT = 60_000;
const MAX_ENTRIES = 250;
const MARKER = /^(?:\[\d{1,3}\]|\(\d{1,3}\)|\d{1,3}[.)])\s+(?=\S)/;
const DOI = /^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)?(10\.\d{4,9}\/[-._;()/:a-z0-9]+)$/i;

function splitEntries(text, layout) {
  const entries = [];
  let current;
  for (const [index, raw] of text.split(/\r\n?|\n/).entries()) {
    const line = raw.trim();
    if (!line) {
      if (layout === "blocks") current = undefined;
      continue;
    }
    if (layout === "numbered" && !current && !MARKER.test(line)) {
      return { error: "Start the list with a number like [1] or 1. followed by a space, or choose one entry per line." };
    }
    if (!current || layout === "lines" || (layout === "numbered" && MARKER.test(line))) {
      if (entries.length === MAX_ENTRIES) return { error: "Split this list into batches of up to 250 entries. Nothing was trimmed." };
      current = { line: index + 1, parts: [line.replace(MARKER, "")] };
      entries.push(current);
    } else current.parts.push(line);
  }
  return { entries };
}

function identifier(text) {
  // Restrict matching to common whole tokens. Leave complex suffixes and multiple
  // candidates in the bibliography for manual review instead of guessing a key.
  const tokens = text.match(/(?:^|\s)(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/|10\.\d+\/)\S*/gi) ?? [];
  if (!tokens.length) return { note: "No DOI detected" };
  if (tokens.length !== 1) return { note: "Multiple DOI candidates" };
  const token = tokens[0].trim();
  const match = DOI.exec(token.replace(/[.,;]$/, ""));
  if (!match) return { note: "Review DOI syntax" };
  const suffix = match[1].slice(match[1].indexOf("/") + 1);
  if (!/[a-z0-9]/i.test(suffix) || /10\.\d+\//.test(suffix) || /[.,;]$/.test(suffix)) return { note: "Review DOI syntax" };
  let depth = 0;
  for (const char of suffix) {
    if (char === "(") depth++;
    if (char === ")" && --depth < 0) return { note: "Review DOI syntax" };
  }
  if (depth) return { note: "Review DOI syntax" };
  const doi = match[1].toLowerCase();
  return { doi, bare: token === text && !/[.,;]$/.test(token) };
}

export function cleanReferences(text, layout = "lines") {
  if (text.length > MAX_TEXT) return { error: "Split this list into batches of up to 60,000 characters." };
  if (!text.trim()) return { error: "Paste at least one reference, or try the cleanup sample." };
  const { entries, error } = splitEntries(text, layout);
  if (error) return { error };
  const seen = new Map();
  const byDoi = new Map();
  const rows = entries.map(({ line, parts }) => {
    const cleaned = parts.join(" ").replace(/\s+/g, " ");
    const { doi, bare, note } = identifier(cleaned);
    const key = bare ? "doi:" + doi : "text:" + cleaned;
    const duplicate = seen.get(key);
    if (!duplicate) seen.set(key, line);
    /** @type {{line: number, text: string, doi?: string, note?: string, duplicate?: number, sharedWith?: number, keep: boolean}} */
    const row = { line, text: cleaned, doi, note, duplicate, keep: !duplicate };
    if (doi && !duplicate) {
      const first = byDoi.get(doi);
      if (first) {
        first.sharedWith ??= line;
        row.sharedWith = first.line;
      } else byDoi.set(doi, row);
    }
    return row;
  });
  return { rows };
}

export function exportCleanup(rows, format) {
  const kept = rows.filter((row) => row.keep);
  if (format === "dois") return [...new Set(kept.map((row) => row.doi).filter(Boolean))].join("\n");
  if (format === "review") return JSON.stringify({ scope: "Local cleanup only. No registry checks.", rows }, null, 2);
  return kept.map(({ text }, index) => format === "numbered" ? "[" + (index + 1) + "] " + text : text).join("\n");
}
