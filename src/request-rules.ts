// Rewrites tool arguments the Tavily API would reject into ones it accepts, and says what was changed,
// so a model's slightly wrong call still returns results instead of an error it has to retry.

export const MAX_EXTRACT_URLS = 20;

const QUOTED_PHRASE = /"[^"]+"/;
const SITE_OPERATOR = /(^|\s)(-?)site:(\S+)/gi;
const DOMAIN_PATTERN = /^(\*\.)?[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+(\/[^\s?#]*)?$/u;
const FAST_DEPTHS = new Set(["fast", "ultra-fast"]);

export interface Normalized<T> {
  args: T;
  notes: string[];
}

function cleanDomain(raw: string): string {
  return raw.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/\/+$/, "");
}

function keepDomains(name: string, value: unknown, notes: string[]): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const entry of value) {
    const domain = typeof entry === "string" ? cleanDomain(entry) : "";
    if (domain && DOMAIN_PATTERN.test(domain)) {
      if (!kept.includes(domain)) {
        kept.push(domain);
      }
    } else {
      dropped.push(String(entry));
    }
  }
  if (dropped.length > 0) {
    notes.push(`${name} entries that are not domains were ignored: ${dropped.map((d) => JSON.stringify(d)).join(", ")}. Use a domain such as 'example.com', '*.example.com' or 'example.com/blog/*'.`);
  }
  return kept;
}

function moveSiteOperators(query: string, include: string[], exclude: string[], notes: string[]): string {
  const moved: string[] = [];
  const rest = query.replace(SITE_OPERATOR, (_match, _lead, minus: string, target: string) => {
    const domain = cleanDomain(target);
    if (!DOMAIN_PATTERN.test(domain)) {
      return _match;
    }
    const list = minus ? exclude : include;
    if (!list.includes(domain)) {
      list.push(domain);
    }
    moved.push(`${minus}site:${domain}`);
    return " ";
  }).replace(/\s+/g, " ").trim();
  if (moved.length === 0) {
    return query;
  }
  notes.push(`${moved.join(", ")} in the query ${moved.length === 1 ? "was" : "were"} moved to include_domains/exclude_domains.`);
  if (rest.replace(/\b(OR|AND)\b/g, "").trim() === "") {
    const names = include.length > 0 ? include : exclude;
    notes.push("The query had only site: operators, so the domain names were used as the search terms.");
    return names.join(" ");
  }
  return rest;
}

export function normalizeSearchArgs(input: Record<string, any>): Normalized<Record<string, any>> {
  const args = { ...input };
  const notes: string[] = [];

  if (args.country && FAST_DEPTHS.has(args.search_depth)) {
    delete args.country;
    notes.push(`country was ignored: it is not supported with search_depth '${input.search_depth}'. Use 'basic' or 'advanced' to boost a country.`);
  }

  if (args.exact_match && !(typeof args.query === "string" && QUOTED_PHRASE.test(args.query))) {
    delete args.exact_match;
    notes.push('exact_match was ignored: it needs a quoted phrase in the query, for example "John Smith" CEO.');
  }

  if (typeof args.include_raw_content === "string" && !["markdown", "text"].includes(args.include_raw_content)) {
    const lowered = args.include_raw_content.toLowerCase();
    if (lowered === "true" || lowered === "false") {
      args.include_raw_content = lowered === "true";
    } else {
      delete args.include_raw_content;
      notes.push(`include_raw_content '${input.include_raw_content}' was ignored: use true, false, 'markdown' or 'text'.`);
    }
  }

  const include = keepDomains("include_domains", args.include_domains, notes);
  const exclude = keepDomains("exclude_domains", args.exclude_domains, notes);
  if (typeof args.query === "string") {
    args.query = moveSiteOperators(args.query, include, exclude, notes);
  }
  args.include_domains = include;
  args.exclude_domains = exclude;

  return { args, notes };
}

export function normalizeExtractUrls(urls: unknown): { batches: string[][]; notes: string[] } {
  const notes: string[] = [];
  const valid: string[] = [];
  const dropped: string[] = [];
  for (const entry of Array.isArray(urls) ? urls : []) {
    const text = typeof entry === "string" ? entry.trim() : "";
    let usable = false;
    try {
      const parsed = new URL(text);
      usable = parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      usable = false;
    }
    if (!usable) {
      dropped.push(String(entry));
    } else if (!valid.includes(text)) {
      valid.push(text);
    }
  }
  if (dropped.length > 0) {
    notes.push(`urls that are not http(s) links were ignored: ${dropped.map((u) => JSON.stringify(u)).join(", ")}.`);
  }
  const batches: string[][] = [];
  for (let start = 0; start < valid.length; start += MAX_EXTRACT_URLS) {
    batches.push(valid.slice(start, start + MAX_EXTRACT_URLS));
  }
  if (batches.length > 1) {
    notes.push(`${valid.length} urls were extracted in ${batches.length} requests of at most ${MAX_EXTRACT_URLS}.`);
  }
  return { batches, notes };
}

export function withNotes(text: string, notes: string[]): string {
  return notes.length === 0 ? text : `${notes.map((note) => `[Note: ${note}]`).join("\n")}\n${text}`;
}
