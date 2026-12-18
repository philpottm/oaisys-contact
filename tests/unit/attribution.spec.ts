import { runInNewContext } from "node:vm";
import { afterEach, expect, test, vi } from "vitest";
import {
  ATTRIBUTION_BOOT_SCRIPT,
  ATTRIBUTION_KEY,
  ATTRIBUTION_MAX_AGE_MS,
  getAttribution,
  isValidRef,
} from "../../app/lib/attribution";

const REF = "abcdefghjkmnpqrs"; // 16 chars from the minted alphabet
const NOW = Date.parse("2027-01-11T10:00:00Z");

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Runs the boot script against stubbed browser globals and reports what it did. */
function runBoot(
  url: string,
  {
    stored,
    blockStorage = false,
  }: { stored?: string; blockStorage?: boolean } = {},
) {
  const u = new URL(url);
  const store = new Map<string, string>();
  if (stored !== undefined) store.set(ATTRIBUTION_KEY, stored);
  const replaced: unknown[][] = [];
  const pushed: unknown[][] = [];
  const state = { __NA: true };
  runInNewContext(ATTRIBUTION_BOOT_SCRIPT, {
    location: {
      search: u.search,
      hash: u.hash,
      host: u.host,
      pathname: u.pathname,
    },
    history: {
      state,
      replaceState: (...args: unknown[]) => replaced.push(args),
      pushState: (...args: unknown[]) => pushed.push(args),
    },
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (blockStorage) throw new Error("blocked");
        store.set(k, v);
      },
    },
  });
  const raw = store.get(ATTRIBUTION_KEY);
  return {
    replaced,
    pushed,
    state,
    keys: [...store.keys()],
    record: raw ? (JSON.parse(raw) as Record<string, string>) : undefined,
  };
}

test("the boot script is plain ASCII and under 2 KB", () => {
  expect(new TextEncoder().encode(ATTRIBUTION_BOOT_SCRIPT).length).toBeLessThan(
    2048,
  );
  expect(ATTRIBUTION_BOOT_SCRIPT).not.toMatch(/[^\u0020-\u007E]/);
  expect(ATTRIBUTION_BOOT_SCRIPT).not.toContain("</script");
  // No network, no cookie, no localStorage, no pushState.
  expect(ATTRIBUTION_BOOT_SCRIPT).not.toMatch(
    /fetch|XMLHttpRequest|sendBeacon|document\.cookie|localStorage|pushState/,
  );
});

test("the ref shape: 16 to 64 of [A-Za-z0-9_-], nothing else", () => {
  expect(isValidRef(REF)).toBe(true);
  expect(isValidRef("A".repeat(64))).toBe(true);
  expect(isValidRef("a".repeat(15))).toBe(false);
  expect(isValidRef("a".repeat(65))).toBe(false);
  expect(isValidRef(`${REF.slice(0, 15)}!`)).toBe(false);
  expect(isValidRef(`${REF}\n`)).toBe(false);
  expect(isValidRef(["a".repeat(16)])).toBe(false);
  expect(isValidRef(null)).toBe(false);
});

test("a valid query ref is stored in one key and stripped, other params and fragment untouched", () => {
  const run = runBoot(
    `https://contact.oaisys.gr/card/?x=1%202&r=${REF}&y=a+b&#sec`,
  );
  expect(run.keys).toEqual([ATTRIBUTION_KEY]);
  expect(run.record).toMatchObject({
    ref: REF,
    landing: "contact.oaisys.gr/card/",
  });
  expect(run.record?.first_seen_at).toMatch(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/,
  );
  expect(run.pushed).toEqual([]);
  expect(run.replaced).toEqual([[run.state, "", "/card/?x=1%202&y=a+b&#sec"]]);
});

test("a fragment ref is used when the query has none, and other fragment parts stay", () => {
  const run = runBoot(`https://contact.oaisys.gr/?x=1#a=1&r=${REF}&b=2`);
  expect(run.record?.ref).toBe(REF);
  expect(run.replaced).toEqual([[run.state, "", "/?x=1#a=1&b=2"]]);

  const only = runBoot(`https://contact.oaisys.gr/#r=${REF}`);
  expect(only.replaced).toEqual([[only.state, "", "/"]]);
});

test("the query ref wins over the fragment ref, and both are removed", () => {
  const other = "zzzzzzzzzzzzzzzz";
  const run = runBoot(`https://contact.oaisys.gr/?r=${REF}#r=${other}`);
  expect(run.record?.ref).toBe(REF);
  expect(run.replaced).toEqual([[run.state, "", "/"]]);
});

test.each([
  ["too short", "abc"],
  ["too long", "a".repeat(65)],
  ["bad charset", "abcdefghjkmnpq!!"],
  ["percent-encoded", "abcdefghjkmnp%41s"],
  ["empty", ""],
])("an invalid ref (%s) is discarded but still stripped", (_name, value) => {
  const run = runBoot(`https://contact.oaisys.gr/?r=${value}&x=1`);
  expect(run.record).toBeUndefined();
  expect(run.replaced).toEqual([[run.state, "", "/?x=1"]]);
});

test("repeated r parameters (an array) are discarded", () => {
  const run = runBoot(`https://contact.oaisys.gr/?r=${REF}&r=${REF}`);
  expect(run.record).toBeUndefined();
  expect(run.replaced).toEqual([[run.state, "", "/"]]);
});

test("a URL with no ref changes nothing and never erases the stored record", () => {
  const stored = JSON.stringify({
    ref: REF,
    first_seen_at: "2027-01-10T09:00:00Z",
    landing: "contact.oaisys.gr/",
  });
  const run = runBoot("https://contact.oaisys.gr/?x=1#h", { stored });
  expect(run.replaced).toEqual([]);
  expect(run.record).toEqual(JSON.parse(stored));
});

test("a newer valid ref replaces the stored one", () => {
  const stored = JSON.stringify({
    ref: REF,
    first_seen_at: "2027-01-10T09:00:00Z",
    landing: "contact.oaisys.gr/",
  });
  const newer = "NEWER_ref-1234567";
  const run = runBoot(`https://contact.oaisys.gr/?r=${newer}`, { stored });
  expect(run.record?.ref).toBe(newer);
});

test("blocked storage means no attribution and no error, and the URL is still cleaned", () => {
  const run = runBoot(`https://contact.oaisys.gr/?r=${REF}&x=1`, {
    blockStorage: true,
  });
  expect(run.record).toBeUndefined();
  expect(run.replaced).toEqual([[run.state, "", "/?x=1"]]);
});

test("landing is host plus path, capped at 256 characters", () => {
  const run = runBoot(`https://contact.oaisys.gr/${"p".repeat(400)}?r=${REF}`);
  expect(run.record?.landing).toHaveLength(256);
  expect(run.record?.landing.startsWith("contact.oaisys.gr/ppp")).toBe(true);
});

function stubStorage(value: string | null | (() => never)) {
  vi.stubGlobal("sessionStorage", {
    getItem: () => {
      if (typeof value === "function") return value();
      return value;
    },
  });
}

const fresh = {
  ref: REF,
  first_seen_at: "2027-01-10T09:00:00Z",
  landing: "contact.oaisys.gr/",
};

test("getAttribution returns exactly the three browser attributes", () => {
  stubStorage(JSON.stringify(fresh));
  expect(getAttribution(NOW)).toEqual({
    oaisys_ref: REF,
    oaisys_landing: "contact.oaisys.gr/",
    oaisys_first_seen_at: "2027-01-10T09:00:00Z",
  });
});

test("getAttribution ignores a record older than 7 days, keeps one just inside", () => {
  const edge = (offset: number) =>
    new Date(NOW - ATTRIBUTION_MAX_AGE_MS + offset)
      .toISOString()
      .replace(/\.\d+Z$/, "Z");
  stubStorage(JSON.stringify({ ...fresh, first_seen_at: edge(60_000) }));
  expect(getAttribution(NOW)).toBeDefined();
  stubStorage(JSON.stringify({ ...fresh, first_seen_at: edge(-2_000) }));
  expect(getAttribution(NOW)).toBeUndefined();
});

test("getAttribution ignores a record claiming to be from the future", () => {
  stubStorage(
    JSON.stringify({ ...fresh, first_seen_at: "2027-01-12T10:00:00Z" }),
  );
  expect(getAttribution(NOW)).toBeUndefined();
});

test.each([
  ["nothing stored", null],
  ["not JSON", "{nope"],
  ["an array", "[]"],
  ["a bad ref", JSON.stringify({ ...fresh, ref: "short" })],
  ["a bad time", JSON.stringify({ ...fresh, first_seen_at: "yesterday" })],
  [
    "a landing with a query",
    JSON.stringify({ ...fresh, landing: "contact.oaisys.gr/?x=1" }),
  ],
  [
    "a landing with credentials",
    JSON.stringify({ ...fresh, landing: "a@contact.oaisys.gr/" }),
  ],
  [
    "an oversize landing",
    JSON.stringify({
      ...fresh,
      landing: `contact.oaisys.gr/${"p".repeat(300)}`,
    }),
  ],
  ["a non-string ref", JSON.stringify({ ...fresh, ref: ["abcdefghjkmnpqrs"] })],
])("getAttribution returns nothing for %s", (_name, value) => {
  stubStorage(value);
  expect(getAttribution(NOW)).toBeUndefined();
});

test("getAttribution returns nothing when storage throws or is absent", () => {
  stubStorage(() => {
    throw new Error("SecurityError");
  });
  expect(getAttribution(NOW)).toBeUndefined();
  vi.stubGlobal("sessionStorage", null);
  expect(getAttribution(NOW)).toBeUndefined();
});
