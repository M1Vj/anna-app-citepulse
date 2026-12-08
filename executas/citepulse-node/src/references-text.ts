import { claimInput, InvalidInputError, MAX_LIMIT, type Claim } from "./core/index.ts";

export const MAX_REFERENCE_TEXT = 60_000;
const MAX_ENTRY = 1500;
const RAW_PREVIEW = 600;

export type ParsedBy = "doi" | "arxiv" | "quoted_title" | "author_year" | "vancouver";

export interface ParsedEntry {
  index: number;
  raw: string;
  parsed_by: ParsedBy;
}

export interface SkippedEntry {
  position: number;
  raw: string;
  reason: string;
}

export interface ParsedReferences {
  claims: Claim[];
  entries: ParsedEntry[];
  skipped: SkippedEntry[];
}

interface Fields {
  title?: string;
  authors: string[];
  by: ParsedBy;
}

const MARKER = /^\s*(?:\[\d{1,3}\]|\(\d{1,3}\)|\d{1,3}[.)]|[•·▪◦*-])\s+/u;
const INDENT = /^\s{2,}/;
const HEADING = /^(?:references?|bibliography|works cited|literature cited|reference list)\s*:?$/i;
const DOI = /(?:https?:\/\/(?:dx\.)?doi\.org\/|\bdoi:\s*)?(?<![\d.])10\.\d{4,9}\/[^\s"<>“”]+/i;
const ARXIV = /\barxiv(?:\.org\/(?:abs|pdf)\/|:\s*)(\d{4}\.\d{4,5})(?:v\d+)?/i;
const YEAR_VALUE = "(?:1[5-9]\\d{2}|20\\d{2})";
const DATED = new RegExp(`(?:\\(${YEAR_VALUE}[a-z]?(?:,[^)]{0,30})?\\)\\.?|,\\s${YEAR_VALUE}[a-z]?\\.)\\s*`);
const NAME = "\\p{Lu}[\\p{L}'’\\-]+";
const INITIALS = "(?:\\p{Lu}\\.\\s?-?){1,4}";
const APA_NAME = new RegExp(`(${NAME}(?:\\s${NAME}){0,2}),\\s*(${INITIALS})`, "gu");
const IEEE_NAME = new RegExp(`^(${INITIALS})\\s*(${NAME}(?:\\s${NAME})?)$`, "u");
const VANCOUVER_NAME = new RegExp(`^(${NAME}(?:[\\s-]${NAME}){0,2})\\s(\\p{Lu}{1,3})$`, "u");
const ABBREVIATION = /(?:^|[\s(.])(?:\p{Lu}|vs|etc|al|St|Dr|No|Vol|Fig|cf|e\.g|i\.e)$/u;
const MAX_AUTHORS = 12;

function segment(text: string): string[] {
  const clean = text.replace(/\r\n?/g, "\n").replace(/\t/g, "  ").replace(/[^\S\n]|[\p{Cc}\p{Cs}](?<!\n)/gu, " ");
  const lines = clean.split("\n").filter((line) => line.trim());
  const entries: string[] = [];
  const start = (line: string) => entries.push(line.replace(MARKER, "").trim());
  const append = (line: string) => {
    const previous = entries.at(-1)!;
    const next = line.trim();
    // A lowercase word split by a line-end hyphen is rejoined; everything else keeps a space.
    entries[entries.length - 1] = /\p{Ll}-$/u.test(previous) && /^\p{Ll}/u.test(next)
      ? previous.slice(0, -1) + next
      : `${previous} ${next}`;
  };

  if (lines.filter((line) => MARKER.test(line)).length >= 2) {
    for (const line of lines) (MARKER.test(line) || !entries.length ? start : append)(line);
    return entries;
  }

  const blocks = clean.split(/\n\s*\n/).filter((block) => block.trim());
  if (blocks.length >= 2 && blocks.some((block) => block.trim().includes("\n"))) {
    for (const block of blocks) {
      block.split("\n").filter((line) => line.trim()).forEach((line, index) => (index ? append : start)(line));
    }
    return entries;
  }

  const hanging = lines.some((line) => INDENT.test(line)) && lines.some((line) => /^\S/.test(line));
  for (const line of lines) (hanging && entries.length && INDENT.test(line) ? append : start)(line);
  return entries;
}

function trimLocator(value: string): string {
  let locator = value.replace(/[.,;:'’]+$/, "");
  for (const [open, close] of [["(", ")"], ["[", "]"], ["{", "}"]] as const) {
    while (locator.endsWith(close) && locator.split(close).length > locator.split(open).length) {
      locator = locator.slice(0, -1).replace(/[.,;:'’]+$/, "");
    }
  }
  return locator;
}

function withoutLocators(raw: string): string {
  return raw.replace(/https?:\/\/[^\s<>"“”]+/gi, " ").replace(/\bdoi:\s*10\.\S+/gi, " ")
    .replace(/(?<![\d.])10\.\d{4,9}\/\S+/g, " ").replace(/\barxiv:\s*\S+/gi, " ").replace(/\s+/g, " ").trim();
}

function claimedYear(text: string): number | undefined {
  const bracketed = new RegExp(`\\((${YEAR_VALUE})[a-z]?(?:,[^)]{0,30})?\\)`).exec(text);
  if (bracketed) return Number(bracketed[1]);
  const distinct = [...new Set([...text.matchAll(new RegExp(`(?<!\\d)${YEAR_VALUE}(?!\\d)`, "g"))].map((match) => match[0]))];
  return distinct.length === 1 ? Number(distinct[0]) : undefined;
}

function cleanTitle(text: string): string | undefined {
  const value = text.replace(/\s*\([^)]*\b(?:eds?|edition|vol|rev)\b\.?[^)]*\)\s*$/i, "")
    .replace(/^[\s"“.,;:]+|[\s"”.,;:]+$/g, "").replace(/\s+/g, " ");
  return value.length >= 10 && value.length <= 500 && value.includes(" ") ? value : undefined;
}

function firstSentence(text: string): string | undefined {
  const end = /[.?!](?=\s+[\p{Lu}\d“"(]|\s*$)/gu;
  for (let match = end.exec(text); match; match = end.exec(text)) {
    const piece = text.slice(0, match.index);
    if (match[0] === "." && ABBREVIATION.test(piece)) continue;
    return cleanTitle(match[0] === "." ? piece : piece + match[0]);
  }
  return cleanTitle(text);
}

function listedNames(units: string[], pattern: RegExp, format: (match: RegExpExecArray) => string): string[] {
  const found: string[] = [];
  for (const unit of units) {
    const text = unit.trim().replace(/^(?:and|&)\s+/i, "");
    if (!text || /^et\s+al\.?$/i.test(text) || /^(?:…|\.\.\.)$/.test(text)) continue;
    const match = pattern.exec(text);
    if (!match || found.length === MAX_AUTHORS) break;
    found.push(format(match));
  }
  return found;
}

function apaNames(before: string): string[] {
  const found: string[] = [];
  let expected = 0;
  for (const match of before.matchAll(APA_NAME)) {
    const gap = before.slice(expected, match.index).replace(/\band\b/gi, "");
    if (/[^\s,;&.…]/u.test(gap) || found.length === MAX_AUTHORS) break;
    found.push(`${match[1]}, ${match[2]!.trim()}`);
    expected = match.index + match[0].length;
  }
  return found;
}

function quotedFields(rest: string): Fields | undefined {
  const quoted = /[“"]([^”"]{12,400})[”"]/.exec(rest);
  const title = quoted && cleanTitle(quoted[1]!);
  if (!quoted || !title) return undefined;
  const authors = listedNames(rest.slice(0, quoted.index).split(/,\s*|\s+and\s+/), IEEE_NAME,
    (match) => `${match[1]!.trim()} ${match[2]}`);
  return { title, authors, by: "quoted_title" };
}

function datedFields(rest: string): Fields | undefined {
  const dated = DATED.exec(rest);
  const title = dated && firstSentence(rest.slice(dated.index + dated[0].length));
  return dated && title ? { title, authors: apaNames(rest.slice(0, dated.index)), by: "author_year" } : undefined;
}

function vancouverFields(rest: string): Fields | undefined {
  const parts = rest.split(/\.\s+/);
  if (parts.length < 3) return undefined;
  const authors = listedNames(parts[0]!.split(/,\s*/), VANCOUVER_NAME, (match) => `${match[1]} ${match[2]}`);
  const title = authors.length ? cleanTitle(parts[1]!) : undefined;
  return title ? { title, authors, by: "vancouver" } : undefined;
}

function describe(raw: string): { claim: Record<string, unknown>; parsed_by: ParsedBy } | { reason: string } {
  const doi = DOI.exec(raw);
  const arxiv = doi ? null : ARXIV.exec(raw);
  const rest = withoutLocators(raw);
  const fields = quotedFields(rest) ?? datedFields(rest) ?? vancouverFields(rest);
  const claim: Record<string, unknown> = {};
  if (doi) claim.doi = trimLocator(doi[0]);
  else if (arxiv) claim.doi = `10.48550/arxiv.${arxiv[1]}`;
  if (fields?.title) claim.title = fields.title;
  if (fields?.authors.length) claim.authors = fields.authors;
  const year = claimedYear(rest);
  if (year !== undefined) claim.year = year;
  if (!claim.doi && !claim.title) {
    return { reason: "No DOI, arXiv ID or recognisable title. Add a DOI or use the structured fields." };
  }
  return { claim, parsed_by: doi ? "doi" : arxiv ? "arxiv" : fields!.by };
}

/** Turn a pasted bibliography into validated claims. Anything not read with confidence is reported, never guessed. */
export function parseReferenceText(text: unknown): ParsedReferences {
  if (typeof text !== "string" || !text.trim()) throw new InvalidInputError("references_text must be non-empty text.");
  if (text.length > MAX_REFERENCE_TEXT) {
    throw new InvalidInputError(`references_text must be at most ${MAX_REFERENCE_TEXT} characters.`);
  }
  const result: ParsedReferences = { claims: [], entries: [], skipped: [] };
  segment(text).forEach((raw, position) => {
    if (!raw || HEADING.test(raw)) return;
    const preview = raw.slice(0, RAW_PREVIEW);
    if (raw.length > MAX_ENTRY) {
      result.skipped.push({ position, raw: preview, reason: `Entry is longer than ${MAX_ENTRY} characters.` });
      return;
    }
    const described = describe(raw);
    if ("reason" in described) {
      result.skipped.push({ position, raw: preview, reason: described.reason });
      return;
    }
    try {
      result.claims.push(claimInput(described.claim));
      result.entries.push({ index: result.claims.length - 1, raw: preview, parsed_by: described.parsed_by });
    } catch (error) {
      if (!(error instanceof InvalidInputError)) throw error;
      result.skipped.push({ position, raw: preview, reason: error.message });
    }
  });
  if (!result.claims.length) {
    throw new InvalidInputError("No references could be read from references_text. Paste one reference per line, ideally with DOIs.");
  }
  if (result.claims.length > MAX_LIMIT) {
    throw new InvalidInputError(
      `Found ${result.claims.length} references; one audit covers at most ${MAX_LIMIT}. Split the list and run it in parts.`);
  }
  return result;
}
