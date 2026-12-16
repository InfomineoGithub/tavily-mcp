import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeExtractUrls, normalizeSearchArgs, withNotes } from "./request-rules.js";

test("country is dropped for fast and ultra-fast depths and kept otherwise", () => {
  for (const depth of ["fast", "ultra-fast"]) {
    const { args, notes } = normalizeSearchArgs({ query: "q", search_depth: depth, country: "Japan" });
    assert.equal(args.country, undefined);
    assert.match(notes[0], /country was ignored/);
  }
  assert.equal(normalizeSearchArgs({ query: "q", search_depth: "advanced", country: "Japan" }).args.country, "Japan");
  assert.equal(normalizeSearchArgs({ query: "q", country: "Japan" }).args.country, "Japan");
});

test("exact_match needs a quoted phrase", () => {
  const without = normalizeSearchArgs({ query: "John Smith CEO", exact_match: true });
  assert.equal(without.args.exact_match, undefined);
  assert.match(without.notes[0], /quoted phrase/);
  const withQuotes = normalizeSearchArgs({ query: '"John Smith" CEO', exact_match: true });
  assert.equal(withQuotes.args.exact_match, true);
  assert.deepEqual(withQuotes.notes, []);
});

test("site operators move to the domain lists and the remaining terms stay", () => {
  const { args, notes } = normalizeSearchArgs({ query: "annual report site:acme.com -site:spam.org" });
  assert.equal(args.query, "annual report");
  assert.deepEqual(args.include_domains, ["acme.com"]);
  assert.deepEqual(args.exclude_domains, ["spam.org"]);
  assert.equal(notes.length, 1);
});

test("a query of only site operators searches the domain names", () => {
  const { args, notes } = normalizeSearchArgs({ query: "site:acme.com OR site:acme.org" });
  assert.equal(args.query, "acme.com acme.org");
  assert.deepEqual(args.include_domains, ["acme.com", "acme.org"]);
  assert.ok(notes.some((n) => /only site: operators/.test(n)));
});

test("entries that are not domains are removed from the domain lists", () => {
  const { args, notes } = normalizeSearchArgs({
    query: "q",
    include_domains: ["https://www.example.com/", "*.example.org", "example.net/blog/*", "example.com"],
    exclude_domains: ["Al-Tameer Al-Motakadima.com", "a.com?x=1", "ok.io"],
  });
  assert.deepEqual(args.include_domains, ["www.example.com", "*.example.org", "example.net/blog/*", "example.com"]);
  assert.deepEqual(args.exclude_domains, ["ok.io"]);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /exclude_domains/);
});

test("a non-domain site operator is left in the query", () => {
  assert.equal(normalizeSearchArgs({ query: "site:notadomain things" }).args.query, "site:notadomain things");
});

test("include_raw_content strings are coerced or dropped", () => {
  assert.equal(normalizeSearchArgs({ query: "q", include_raw_content: "true" }).args.include_raw_content, true);
  assert.equal(normalizeSearchArgs({ query: "q", include_raw_content: "markdown" }).args.include_raw_content, "markdown");
  const bad = normalizeSearchArgs({ query: "q", include_raw_content: "html" });
  assert.equal(bad.args.include_raw_content, undefined);
  assert.equal(bad.notes.length, 1);
});

test("a call that needs no change returns no notes", () => {
  const { args, notes } = normalizeSearchArgs({ query: "plain query", search_depth: "basic" });
  assert.equal(args.query, "plain query");
  assert.deepEqual(notes, []);
});

test("extract urls are split into requests of at most 20", () => {
  const urls = Array.from({ length: 45 }, (_, i) => `https://site.test/p${i}`);
  const { batches, notes } = normalizeExtractUrls(urls);
  assert.deepEqual(batches.map((b) => b.length), [20, 20, 5]);
  assert.equal(notes.length, 1);
});

test("extract drops duplicates and links that are not http(s)", () => {
  const { batches, notes } = normalizeExtractUrls(["https://a.test/x", "https://a.test/x", "/mnt/skills/x/SKILL.md", "ftp://a.test/f", " https://b.test "]);
  assert.deepEqual(batches, [["https://a.test/x", "https://b.test"]]);
  assert.match(notes[0], /mnt\/skills/);
});

test("extract with nothing usable has no batches", () => {
  assert.deepEqual(normalizeExtractUrls(["/mnt/x"]).batches, []);
  assert.deepEqual(normalizeExtractUrls(undefined).batches, []);
});

test("notes are put before the text", () => {
  assert.equal(withNotes("body", ["a", "b"]), "[Note: a]\n[Note: b]\nbody");
  assert.equal(withNotes("body", []), "body");
});
