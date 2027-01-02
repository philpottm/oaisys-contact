/* oxlint-disable eslint/max-statements, eslint/complexity, unicorn/no-await-expression-member, unicorn/consistent-function-scoping -- long end-to-end scenarios, with helpers kept next to their use */
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ATTRIBUTION_KEY } from "../../app/lib/attribution";
import {
  analyticsAccepted,
  buildChoiceCookie,
  bannerSnapshot,
  CHOICE_MAX_AGE_MS,
  clearAnalyticsCookies,
  CONSENT_KEY,
  COOKIE_MAX_AGE_S,
  cookieValue,
  GA4_SNIPPET,
  GA_ID,
  grantAnalytics,
  GTAG_SRC,
  isSharedHost,
  leadParams,
  parseChoice,
  readStoredChoice,
  resetForTests,
  saveChoice,
  sendLead,
  serializeChoice,
  setBanner,
  utmValues,
  withdrawAnalytics,
} from "../../app/lib/consent";

const NOW = Date.parse("2027-01-11T10:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const REF = "abcdefghjkmnpqrs";

/** An Arguments object (what gtag queues) as a plain array. */
const toArray = (a: ArrayLike<unknown>): unknown[] =>
  Array.prototype.slice.call(a);

const record = (choice: string, at: number, v = 1) =>
  JSON.stringify({
    v,
    choice,
    at: new Date(at).toISOString().replace(/\.\d+Z$/, "Z"),
  });

/** A browser stand-in: a cookie jar that records writes, and two storages. */
function stubBrowser({
  hostname = "contact.oaisys.gr",
  protocol = "https:",
  cookie = "",
  local = {} as Record<string, string>,
  session = {} as Record<string, string>,
  blockLocal = false,
  search = "",
}: {
  hostname?: string;
  protocol?: string;
  cookie?: string;
  local?: Record<string, string>;
  session?: Record<string, string>;
  blockLocal?: boolean;
  search?: string;
} = {}) {
  const writes: string[] = [];
  const localStore = new Map(Object.entries(local));
  const sessionStore = new Map(Object.entries(session));
  const appended: { src: string; async: boolean }[] = [];
  const doc = {
    get cookie() {
      return cookie;
    },
    set cookie(value: string) {
      writes.push(value);
    },
    createElement: () => ({ src: "", async: false }),
    head: {
      append: (tag: { src: string; async: boolean }) => appended.push(tag),
    },
  };
  const storage = (store: Map<string, string>, blocked = false) => ({
    getItem: (k: string) => {
      if (blocked) throw new Error("blocked");
      return store.get(k) ?? null;
    },
    setItem: (k: string, v: string) => {
      if (blocked) throw new Error("blocked");
      store.set(k, v);
    },
    removeItem: (k: string) => {
      if (blocked) throw new Error("blocked");
      store.delete(k);
    },
  });
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("location", { hostname, protocol, search });
  vi.stubGlobal("localStorage", storage(localStore, blockLocal));
  vi.stubGlobal("sessionStorage", storage(sessionStore));
  return { writes, localStore, sessionStore, appended };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  resetForTests();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (globalThis as Record<string, unknown>).dataLayer;
  delete (globalThis as Record<string, unknown>)[`ga-disable-${GA_ID}`];
});

describe("the choice record", () => {
  test("a fresh accept and reject are honoured", () => {
    expect(parseChoice(record("accepted", NOW), NOW)).toBe("accepted");
    expect(parseChoice(record("rejected", NOW), NOW)).toBe("rejected");
  });

  test("the format is exactly {v, choice, at} with at as ISO seconds, Z", () => {
    const raw = serializeChoice("accepted", NOW);
    expect(raw).toBe('{"v":1,"choice":"accepted","at":"2027-01-11T10:00:00Z"}');
    expect(Object.keys(JSON.parse(raw))).toEqual(["v", "choice", "at"]);
  });

  test("valid for under 182 days, not for 182 days or more", () => {
    expect(CHOICE_MAX_AGE_MS).toBe(182 * DAY);
    const at = NOW - 182 * DAY + 60_000;
    expect(parseChoice(record("accepted", at), NOW)).toBe("accepted");
    expect(parseChoice(record("accepted", NOW - 182 * DAY), NOW)).toBeNull();
    expect(parseChoice(record("accepted", NOW - 183 * DAY), NOW)).toBeNull();
  });

  test("a date more than 5 minutes ahead is not trusted; 4 minutes is", () => {
    expect(parseChoice(record("accepted", NOW + 4 * 60_000), NOW)).toBe(
      "accepted",
    );
    expect(parseChoice(record("accepted", NOW + 6 * 60_000), NOW)).toBeNull();
  });

  test("a wrong version, choice, type or broken JSON is ignored", () => {
    expect(parseChoice(record("accepted", NOW, 2), NOW)).toBeNull();
    expect(parseChoice(record("maybe", NOW), NOW)).toBeNull();
    expect(parseChoice('{"v":1,"choice":"accepted"}', NOW)).toBeNull();
    expect(parseChoice('{"v":1,"choice":"accepted","at":5}', NOW)).toBeNull();
    expect(parseChoice("not json", NOW)).toBeNull();
    expect(parseChoice("null", NOW)).toBeNull();
    expect(parseChoice("", NOW)).toBeNull();
    expect(parseChoice(undefined, NOW)).toBeNull();
  });
});

describe("the cookie", () => {
  const where = { hostname: "contact.oaisys.gr", protocol: "https:" };

  test("on contact.oaisys.gr: name, Domain=.oaisys.gr, Path=/, SameSite=Lax, Secure, 182 days", () => {
    const raw = serializeChoice("accepted", NOW);
    const cookie = buildChoiceCookie(raw, where);
    expect(COOKIE_MAX_AGE_S).toBe(15_724_800);
    expect(cookie.split("; ")).toEqual([
      `oaisys_consent=${encodeURIComponent(raw)}`,
      "Path=/",
      "Max-Age=15724800",
      "SameSite=Lax",
      "Domain=.oaisys.gr",
      "Secure",
    ]);
  });

  test("the value is URL-encoded JSON, with no character a cookie value may not hold", () => {
    const cookie = buildChoiceCookie(serializeChoice("rejected", NOW), where);
    const value = cookie.split("; ")[0].slice("oaisys_consent=".length);
    expect(value).toMatch(/^[A-Za-z0-9%._~-]+$/);
    expect(value).not.toMatch(/["',;\\\s]/);
    expect(JSON.parse(decodeURIComponent(value))).toEqual({
      v: 1,
      choice: "rejected",
      at: "2027-01-11T10:00:00Z",
    });
  });

  test("oaisys.gr itself gets the same Domain; other hosts stay host-only", () => {
    const raw = serializeChoice("accepted", NOW);
    expect(
      buildChoiceCookie(raw, { hostname: "oaisys.gr", protocol: "https:" }),
    ).toContain("Domain=.oaisys.gr");
    for (const hostname of [
      "localhost",
      "127.0.0.1",
      "oaisys.gr.evil.example",
      "notoaisys.gr",
      "contact-oaisys.gr",
    ]) {
      expect(
        buildChoiceCookie(raw, { hostname, protocol: "http:" }),
      ).not.toContain("Domain");
    }
    expect(isSharedHost("Contact.Oaisys.GR")).toBe(true);
    expect(isSharedHost("notoaisys.gr")).toBe(false);
  });

  test("Secure only on https (browsers refuse it on plain http)", () => {
    const raw = serializeChoice("accepted", NOW);
    expect(
      buildChoiceCookie(raw, { hostname: "localhost", protocol: "http:" }),
    ).not.toContain("Secure");
    expect(
      buildChoiceCookie(raw, { hostname: "localhost", protocol: "https:" }),
    ).toContain("Secure");
  });

  test("cookieValue finds and decodes it among other cookies", () => {
    const raw = serializeChoice("accepted", NOW);
    const jar = `a=1; _ga=GA1.1.2; oaisys_consent=${encodeURIComponent(raw)}; b=2`;
    expect(cookieValue(jar)).toBe(raw);
    expect(cookieValue("a=1; b=2")).toBeUndefined();
    expect(cookieValue("oaisys_consent=%E0%A4%A")).toBeUndefined();
    expect(cookieValue("xoaisys_consent=1")).toBeUndefined();
  });

  test("saveChoice writes the cookie and localStorage with the same record", () => {
    const { writes, localStore } = stubBrowser();
    saveChoice("accepted", NOW);
    const raw = serializeChoice("accepted", NOW);
    expect(writes).toEqual([buildChoiceCookie(raw, where)]);
    expect(localStore.get(CONSENT_KEY)).toBe(raw);
  });

  test("saveChoice on localhost sets the cookie without a Domain", () => {
    const { writes } = stubBrowser({
      hostname: "localhost",
      protocol: "http:",
    });
    saveChoice("rejected", NOW);
    expect(writes).toHaveLength(1);
    expect(writes[0]).not.toContain("Domain");
    expect(writes[0]).not.toContain("Secure");
  });

  test("blocked storage is silent: the cookie is still written, nothing throws", () => {
    const { writes } = stubBrowser({ blockLocal: true });
    expect(() => saveChoice("accepted", NOW)).not.toThrow();
    expect(writes).toHaveLength(1);
    expect(readStoredChoice(NOW)).toBeNull(); // the fake jar never fills: ask
  });
});

describe("reading the choice: the cookie wins when valid", () => {
  const cookieOf = (raw: string) => `oaisys_consent=${encodeURIComponent(raw)}`;

  test("nothing stored means ask", () => {
    stubBrowser();
    expect(readStoredChoice(NOW)).toBeNull();
  });

  test("a valid cookie is honoured with no localStorage, and copied into it", () => {
    const raw = record("accepted", NOW - DAY);
    const { localStore } = stubBrowser({ cookie: cookieOf(raw) });
    expect(readStoredChoice(NOW)).toBe("accepted");
    expect(localStore.get(CONSENT_KEY)).toBe(raw);
  });

  test("a valid cookie beats a disagreeing localStorage (the other site withdrew)", () => {
    const { localStore } = stubBrowser({
      cookie: cookieOf(record("rejected", NOW - 60_000)),
      local: { [CONSENT_KEY]: record("accepted", NOW - 30 * DAY) },
    });
    expect(readStoredChoice(NOW)).toBe("rejected");
    expect(JSON.parse(localStore.get(CONSENT_KEY) ?? "{}").choice).toBe(
      "rejected",
    );
  });

  test("an expired cookie does not win: a valid localStorage record is used", () => {
    stubBrowser({
      cookie: cookieOf(record("rejected", NOW - 200 * DAY)),
      local: { [CONSENT_KEY]: record("accepted", NOW - DAY) },
    });
    expect(readStoredChoice(NOW)).toBe("accepted");
  });

  test("a wrong-version or broken cookie does not win either", () => {
    for (const cookie of [
      cookieOf(record("rejected", NOW, 2)),
      "oaisys_consent=garbage",
    ]) {
      stubBrowser({
        cookie,
        local: { [CONSENT_KEY]: record("accepted", NOW - DAY) },
      });
      expect(readStoredChoice(NOW)).toBe("accepted");
    }
  });

  test("with no cookie, a valid localStorage record is the fallback", () => {
    stubBrowser({ local: { [CONSENT_KEY]: record("rejected", NOW - DAY) } });
    expect(readStoredChoice(NOW)).toBe("rejected");
  });

  test("an invalid localStorage record is removed and the visitor is asked", () => {
    const { localStore } = stubBrowser({
      local: { [CONSENT_KEY]: record("accepted", NOW - 200 * DAY) },
    });
    expect(readStoredChoice(NOW)).toBeNull();
    expect(localStore.has(CONSENT_KEY)).toBe(false);
  });

  test("expiry after 182 days, cookie or storage: asked again", () => {
    const old = record("accepted", NOW - 182 * DAY);
    stubBrowser({ cookie: cookieOf(old), local: { [CONSENT_KEY]: old } });
    expect(readStoredChoice(NOW)).toBeNull();
  });

  test("blocked localStorage still reads the cookie", () => {
    stubBrowser({
      blockLocal: true,
      cookie: cookieOf(record("accepted", NOW)),
    });
    expect(readStoredChoice(NOW)).toBe("accepted");
  });
});

describe("the GA4 snippet", () => {
  function run(snippet: string) {
    const sandbox: Record<string, unknown> = {
      Date,
      get window() {
        return sandbox;
      },
      // Any of these would mean the snippet reads the URL or makes a request.
      get location() {
        throw new Error("the snippet must not read the URL");
      },
      get document() {
        throw new Error("the snippet must not touch the document");
      },
    };
    runInNewContext(snippet, sandbox);
    return sandbox as { dataLayer: ArrayLike<unknown>[] };
  }

  test("queues Consent Mode v2 defaults, all four denied, then js and config", () => {
    const { dataLayer } = run(GA4_SNIPPET);
    const commands = dataLayer.map((entry) => toArray(entry));
    expect(commands).toHaveLength(3);
    expect(commands[0]).toEqual([
      "consent",
      "default",
      {
        analytics_storage: "denied",
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
      },
    ]);
    expect(commands[1][0]).toBe("js");
    expect(commands[2]).toEqual(["config", GA_ID]);
  });

  test("queues Arguments objects (what gtag.js runs), not plain arrays", () => {
    const { dataLayer } = run(GA4_SNIPPET);
    for (const entry of dataLayer) {
      expect(Object.prototype.toString.call(entry)).toBe("[object Arguments]");
    }
  });

  test("has no script tag, no URL and no request in it", () => {
    expect(GA4_SNIPPET).not.toMatch(
      /location|document|createElement|fetch|XMLHttpRequest|sendBeacon|googletagmanager|gtag\/js|https?:/,
    );
  });

  test("the layout renders the attribution script first, then this snippet", () => {
    const layout = readFileSync(
      new URL("../../app/layout.tsx", import.meta.url),
      "utf8",
    );
    const boot = layout.indexOf("ATTRIBUTION_BOOT_SCRIPT }}");
    const ga = layout.indexOf("GA4_SNIPPET }}");
    const preset = layout.indexOf("PRESET_BOOT_SCRIPT }}");
    expect(boot).toBeGreaterThan(0);
    expect(ga).toBeGreaterThan(boot);
    expect(preset).toBeGreaterThan(ga);
    // No gtag.js tag is ever in the markup.
    expect(layout).not.toContain("googletagmanager");
  });
});

describe("Accept and Reject", () => {
  /** Runs the inline snippet in its own context, as the browser does, and hands its queue to the page. */
  function queueSnippet() {
    const sandbox: Record<string, unknown> = { Date };
    sandbox.window = sandbox;
    runInNewContext(GA4_SNIPPET, sandbox);
    (globalThis as Record<string, unknown>).dataLayer = sandbox.dataLayer;
  }

  test("before a choice nothing is requested: no script, analytics off", () => {
    const { appended } = stubBrowser();
    queueSnippet();
    expect(appended).toEqual([]);
    expect(analyticsAccepted()).toBe(false);
  });

  test("Accept puts analytics_storage granted ahead of config, then adds gtag.js once", () => {
    const { appended } = stubBrowser();
    queueSnippet();
    grantAnalytics();
    const layer = (globalThis as unknown as { dataLayer: ArrayLike<unknown>[] })
      .dataLayer;
    const commands = layer.map((entry) => toArray(entry));
    expect(
      commands.map((c) => (c[0] === "consent" ? `consent ${c[1]}` : c[0])),
    ).toEqual(["consent default", "js", "consent update", "config"]);
    expect(commands[3]).toEqual(["config", GA_ID]);
    expect(commands[2][2]).toEqual({ analytics_storage: "granted" });
    expect(Object.prototype.toString.call(layer[2])).toBe("[object Arguments]");
    expect(appended).toEqual([{ src: GTAG_SRC, async: true }]);
    expect(GTAG_SRC).toBe(
      "https://www.googletagmanager.com/gtag/js?id=G-W480F2H2Z1",
    );
    expect(analyticsAccepted()).toBe(true);

    // Only analytics_storage is ever granted.
    const granted = JSON.stringify(commands);
    for (const signal of ["ad_storage", "ad_user_data", "ad_personalization"]) {
      expect(granted).not.toMatch(new RegExp(`"${signal}":"granted"`));
    }

    // A second call repeats the grant but never loads gtag.js again.
    grantAnalytics();
    expect(appended).toHaveLength(1);
  });

  test("Reject loads nothing and switches GA off", () => {
    const { appended } = stubBrowser();
    queueSnippet();
    withdrawAnalytics();
    expect(appended).toEqual([]);
    expect(analyticsAccepted()).toBe(false);
    expect(
      (globalThis as unknown as { dataLayer: unknown[] }).dataLayer,
    ).toHaveLength(3); // unchanged: no update is queued for a library that never loaded
  });

  test("withdrawing after Accept denies analytics_storage and sets ga-disable", () => {
    stubBrowser();
    queueSnippet();
    grantAnalytics();
    withdrawAnalytics();
    const w = globalThis as unknown as Record<string, unknown> & {
      dataLayer: ArrayLike<unknown>[];
    };
    expect(w[`ga-disable-${GA_ID}`]).toBe(true);
    expect(toArray(w.dataLayer.at(-1) as ArrayLike<unknown>)).toEqual([
      "consent",
      "update",
      { analytics_storage: "denied" },
    ]);
    expect(analyticsAccepted()).toBe(false);
    grantAnalytics(); // accepting again on the same page switches GA back on
    expect(w[`ga-disable-${GA_ID}`]).toBe(false);
  });

  test("withdrawing expires _ga and _ga_* for the host and parent domains, and nothing else", () => {
    const { writes } = stubBrowser({
      cookie: `_ga=GA1.1.1; _ga_W480F2H2Z1=GS2.1.x; other=1; oaisys_consent=%7B%7D`,
    });
    const cleared = clearAnalyticsCookies();
    expect(cleared).toEqual(writes);
    const names = new Set(writes.map((c) => c.split("=")[0]));
    expect(names).toEqual(new Set(["_ga", "_ga_W480F2H2Z1"]));
    for (const domain of [
      "",
      "; domain=contact.oaisys.gr",
      "; domain=.contact.oaisys.gr",
      "; domain=oaisys.gr",
      "; domain=.oaisys.gr",
    ]) {
      expect(writes).toContain(
        `_ga=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domain}; SameSite=Lax`,
      );
    }
    expect(writes.join("\n")).not.toContain("other=");
    expect(writes.join("\n")).not.toContain("oaisys_consent");
  });
});

describe("generate_lead", () => {
  const ATTRIBUTION = JSON.stringify({
    ref: REF,
    first_seen_at: "2027-01-11T09:00:00Z",
    landing: "contact.oaisys.gr/",
  });

  test("UTM values: only the five, trimmed, cut to 100 characters", () => {
    expect(
      utmValues(
        `?utm_source=news%20letter&utm_medium=+email+&utm_campaign=${"x".repeat(150)}&utm_content=&utm_term=t&utm_id=9&other=1`,
      ),
    ).toEqual({
      utm_source: "news letter",
      utm_medium: "email",
      utm_campaign: "x".repeat(100),
      utm_term: "t",
    });
    expect(utmValues("")).toEqual({});
    // A malformed escape is tolerated, never thrown on.
    expect(() => utmValues("?utm_source=%E0%A4%A")).not.toThrow();
  });

  test("parameters: form_name, campaign_code and UTMs, nothing else", () => {
    stubBrowser({
      session: { [ATTRIBUTION_KEY]: ATTRIBUTION },
      search:
        "?utm_source=a&utm_medium=b&utm_campaign=c&utm_content=d&utm_term=e&name=Maria&email=m@x.gr",
    });
    expect(leadParams()).toEqual({
      form_name: "contact",
      campaign_code: REF,
      utm_source: "a",
      utm_medium: "b",
      utm_campaign: "c",
      utm_content: "d",
      utm_term: "e",
    });
  });

  test("no campaign_code without a valid, unexpired stored code", () => {
    stubBrowser({ search: "" });
    expect(leadParams()).toEqual({ form_name: "contact" });
    stubBrowser({ session: { [ATTRIBUTION_KEY]: "{}" } });
    expect(leadParams()).toEqual({ form_name: "contact" });
    stubBrowser({
      session: {
        [ATTRIBUTION_KEY]: JSON.stringify({
          ref: REF,
          first_seen_at: "2027-01-01T09:00:00Z", // 10 days old: past 7
          landing: "contact.oaisys.gr/",
        }),
      },
    });
    expect(leadParams()).toEqual({ form_name: "contact" });
    stubBrowser({
      session: {
        [ATTRIBUTION_KEY]: JSON.stringify({
          ref: "short",
          first_seen_at: "2027-01-11T09:00:00Z",
          landing: "contact.oaisys.gr/",
        }),
      },
    });
    expect(leadParams()).toEqual({ form_name: "contact" });
  });

  test("sent once while accepted, as an Arguments event", () => {
    stubBrowser({ session: { [ATTRIBUTION_KEY]: ATTRIBUTION } });
    grantAnalytics();
    const layer = () =>
      (globalThis as unknown as { dataLayer: ArrayLike<unknown>[] }).dataLayer;
    const before = layer().length;
    expect(sendLead()).toBe(true);
    const sent = layer().slice(before);
    expect(sent).toHaveLength(1);
    expect(Object.prototype.toString.call(sent[0])).toBe("[object Arguments]");
    expect(toArray(sent[0])).toEqual([
      "event",
      "generate_lead",
      { form_name: "contact", campaign_code: REF },
    ]);
  });

  test("not sent and not queued without consent, or after withdrawing", () => {
    stubBrowser({ session: { [ATTRIBUTION_KEY]: ATTRIBUTION } });
    expect(sendLead()).toBe(false);
    expect(
      (globalThis as unknown as { dataLayer?: unknown[] }).dataLayer,
    ).toBeUndefined();

    grantAnalytics();
    withdrawAnalytics();
    const layer = (globalThis as unknown as { dataLayer: unknown[] }).dataLayer;
    const length = layer.length;
    expect(sendLead()).toBe(false);
    expect(layer).toHaveLength(length);
    // Accepting later does not replay the lead that was refused earlier.
    grantAnalytics();
    expect(
      JSON.stringify(layer.map((e) => toArray(e as ArrayLike<unknown>))),
    ).not.toContain("generate_lead");
  });

  test("the event carries no personal data even if the address holds some", () => {
    stubBrowser({
      session: { [ATTRIBUTION_KEY]: ATTRIBUTION },
      search:
        "?name=Maria&email=maria%40example.com&message=hello&utm_source=s",
    });
    grantAnalytics();
    sendLead();
    const layer = (globalThis as unknown as { dataLayer: ArrayLike<unknown>[] })
      .dataLayer;
    const lead = JSON.stringify(toArray(layer.at(-1) as ArrayLike<unknown>));
    for (const secret of [
      "Maria",
      "maria",
      "example.com",
      "hello",
      "Blue Door",
    ]) {
      expect(lead).not.toContain(secret);
    }
  });
});

describe("the banner store", () => {
  test("open, reopened and closed states; the server snapshot is closed", () => {
    expect(bannerSnapshot()).toEqual({ open: false, reopened: false });
    setBanner(true);
    expect(bannerSnapshot()).toEqual({ open: true, reopened: false });
    setBanner(true, true);
    expect(bannerSnapshot()).toEqual({ open: true, reopened: true });
    setBanner(false);
    expect(bannerSnapshot()).toEqual({ open: false, reopened: false });
  });
});
