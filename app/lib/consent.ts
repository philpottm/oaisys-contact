/**
 * Cookie choice and Google Analytics (GA4) for contact.oaisys.gr.
 *
 * Mirrors the oaisys.gr site (GuestPilotAI/oaisys PR #3472, src/consent.js):
 *
 * - The page carries an inline Consent Mode v2 snippet (`GA4_SNIPPET`) that
 *   queues "default: denied" for all four signals and the `config` call, and
 *   nothing else. There is NO gtag.js script tag. `grantAnalytics()` adds it
 *   only when the visitor has accepted, so before a choice and after Reject
 *   the browser makes no request to Google at all (no gtag.js, no cookie, no
 *   beacon: "basic" Consent Mode). On Accept the "consent update: granted"
 *   command is placed in the queue ahead of the already-queued `config`, so
 *   the first page view is sent with consent. Only `analytics_storage` is
 *   ever granted; the three ad signals stay denied.
 * - The choice is one record, {v, choice, at}, valid for 182 days and only for
 *   the wording version `v`. It is stored in a first-party cookie on
 *   `.oaisys.gr` so oaisys.gr and contact.oaisys.gr share it, and mirrored in
 *   localStorage on this origin as a fallback for browsers that refuse the
 *   cookie. A valid cookie always wins over localStorage.
 * - generate_lead is pushed only while analytics are accepted, never queued
 *   for later, and carries no personal data.
 */
import { getAttribution } from "./attribution";

export const GA_ID = "G-W480F2H2Z1";
export const GTAG_SRC = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;

/** The cookie name and the localStorage key. The same as on oaisys.gr. */
export const CONSENT_KEY = "oaisys_consent";
/** Raise when the banner wording changes: everyone is asked again. */
export const CHOICE_VERSION = 1;
export const CHOICE_MAX_AGE_DAYS = 182;
export const CHOICE_MAX_AGE_MS = CHOICE_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
/** Cookie lifetime in seconds (182 days). */
export const COOKIE_MAX_AGE_S = CHOICE_MAX_AGE_DAYS * 24 * 60 * 60;
/** A record claiming a time further ahead than this is not trusted. */
export const FUTURE_SKEW_MS = 5 * 60 * 1000;
/** The parent domain both sites share. */
export const SHARED_DOMAIN = ".oaisys.gr";

/** Dispatched on `document` to reopen the banner ("Cookie settings"). */
export const OPEN_EVENT = "oaisys:consent-open";
/** Dispatched on `document` by the contact form after a real successful send. */
export const LEAD_EVENT = "oaisys:lead";
export const LEAD_FORM_NAME = "contact";
export const UTM_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
] as const;
const UTM_MAX_LENGTH = 100;

export type Choice = "accepted" | "rejected";

/**
 * The inline snippet for <head>: Consent Mode v2 defaults, all denied, then
 * the config call. It only queues commands: it reads no URL, creates no
 * element and makes no request, so it is safe to run after the attribution
 * boot script (which has already stripped ?r=) and it needs no loader.
 */
export const GA4_SNIPPET =
  `window.dataLayer=window.dataLayer||[];` +
  `function gtag(){dataLayer.push(arguments)}` +
  `gtag("consent","default",{analytics_storage:"denied",ad_storage:"denied",ad_user_data:"denied",ad_personalization:"denied"});` +
  `gtag("js",new Date());` +
  `gtag("config","${GA_ID}");`;

// ---- the stored choice ----

/**
 * The choice a raw JSON record stands for, or null when it is missing, broken,
 * for another wording version, older than 182 days, or dated more than five
 * minutes in the future.
 */
export function parseChoice(
  raw: string | null | undefined,
  now: number = Date.now(),
): Choice | null {
  if (!raw) return null;
  try {
    const record: unknown = JSON.parse(raw);
    if (typeof record !== "object" || record === null) return null;
    const { v, choice, at } = record as Record<string, unknown>;
    if (v !== CHOICE_VERSION) return null;
    if (choice !== "accepted" && choice !== "rejected") return null;
    if (typeof at !== "string") return null;
    const age = now - Date.parse(at);
    if (!(age < CHOICE_MAX_AGE_MS) || !(age > -FUTURE_SKEW_MS)) return null;
    return choice;
  } catch {
    return null;
  }
}

/** The record as stored: `{"v":1,"choice":"accepted","at":"2027-01-02T08:00:00Z"}`. */
export function serializeChoice(
  choice: Choice,
  now: number = Date.now(),
): string {
  return JSON.stringify({
    v: CHOICE_VERSION,
    choice,
    at: new Date(now).toISOString().replace(/\.\d+Z$/, "Z"),
  });
}

/** True on oaisys.gr and any subdomain of it. */
export function isSharedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "oaisys.gr" || host.endsWith(SHARED_DOMAIN);
}

/**
 * The Set-Cookie string for the choice. The value is the record,
 * URL-encoded (encodeURIComponent), because the JSON holds characters that
 * are not valid in a cookie value (`"` and `,`). On oaisys.gr hosts the cookie
 * is on `Domain=.oaisys.gr`; anywhere else (localhost, a preview host) no
 * Domain attribute is set, so it stays host-only and local tests work. It is
 * `Secure` on https pages (browsers refuse it on plain http).
 */
export function buildChoiceCookie(
  record: string,
  where: { hostname: string; protocol: string },
): string {
  const parts = [
    `${CONSENT_KEY}=${encodeURIComponent(record)}`,
    "Path=/",
    `Max-Age=${COOKIE_MAX_AGE_S}`,
    "SameSite=Lax",
  ];
  if (isSharedHost(where.hostname)) parts.push(`Domain=${SHARED_DOMAIN}`);
  if (where.protocol === "https:") parts.push("Secure");
  return parts.join("; ");
}

/** The decoded cookie value for `name`, or undefined. */
export function cookieValue(
  cookies: string,
  name: string = CONSENT_KEY,
): string | undefined {
  for (const pair of cookies.split(";")) {
    const at = pair.indexOf("=");
    if (at < 0) continue;
    if (pair.slice(0, at).trim() !== name) continue;
    try {
      return decodeURIComponent(pair.slice(at + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function readLocal(): string | null {
  try {
    return globalThis.localStorage?.getItem(CONSENT_KEY) ?? null;
  } catch {
    return null; // storage blocked: cookie only
  }
}

function writeLocal(value: string | null): void {
  try {
    if (value === null) globalThis.localStorage?.removeItem(CONSENT_KEY);
    else globalThis.localStorage?.setItem(CONSENT_KEY, value);
  } catch {
    /* private mode or blocked storage */
  }
}

function readCookie(): string | undefined {
  try {
    return cookieValue(globalThis.document?.cookie ?? "");
  } catch {
    return undefined; // cookies blocked
  }
}

/**
 * The current choice, or null to ask. The cookie wins when it holds a valid
 * record (the other site may have written a newer one, and a "rejected"
 * withdrawal must beat an older accept kept in this origin's storage). Only
 * when the cookie is missing or invalid does a valid localStorage record
 * count. A winning cookie is copied into localStorage so the two agree; an
 * invalid localStorage record is removed.
 */
export function readStoredChoice(now: number = Date.now()): Choice | null {
  const local = readLocal();
  const cookie = readCookie();
  const fromCookie = parseChoice(cookie, now);
  if (fromCookie && cookie !== undefined) {
    if (local !== cookie) writeLocal(cookie);
    return fromCookie;
  }
  const fromLocal = parseChoice(local, now);
  if (!fromLocal && local !== null) writeLocal(null);
  return fromLocal;
}

/** Stores the choice in the cookie and in localStorage; never throws. */
export function saveChoice(choice: Choice, now: number = Date.now()): void {
  const record = serializeChoice(choice, now);
  try {
    const { hostname, protocol } = globalThis.location;
    globalThis.document.cookie = buildChoiceCookie(record, {
      hostname,
      protocol,
    });
  } catch {
    /* cookies blocked: the banner asks again next time */
  }
  writeLocal(record);
}

// ---- Google Analytics on and off ----

type ConsentWindow = Window & {
  dataLayer?: unknown[];
  [disableKey: `ga-disable-${string}`]: boolean | undefined;
};

let analytics = false; // true only while the visitor has accepted
let loaded = false; // gtag.js has been requested on this page

/** Whether analytics are accepted on this page right now. */
export function analyticsAccepted(): boolean {
  return analytics;
}

/** A gtag command. gtag.js only runs `Arguments` objects, as gtag() pushes. */
function command(..._args: unknown[]): IArguments {
  // oxlint-disable-next-line prefer-rest-params
  return arguments;
}
function push(...args: unknown[]): void {
  const w = globalThis as unknown as ConsentWindow;
  const queue = w.dataLayer ?? [];
  w.dataLayer = queue;
  queue.push(command(...args));
}

/** Queues the grant just ahead of `config`, so the first page view has it. */
function queueGrantBeforeConfig(w: ConsentWindow): void {
  const queue = w.dataLayer ?? [];
  w.dataLayer = queue;
  let at = queue.findIndex(
    (entry) => (entry as ArrayLike<unknown> | undefined)?.[0] === "config",
  );
  if (at < 0) at = queue.length;
  queue.splice(
    at,
    0,
    command("consent", "update", { analytics_storage: "granted" }),
  );
}

/**
 * Accept: grants analytics_storage only, ahead of the queued `config`, then
 * adds gtag.js. Later calls on the same page only repeat the grant.
 */
export function grantAnalytics(): void {
  const w = globalThis as unknown as ConsentWindow;
  analytics = true;
  w[`ga-disable-${GA_ID}`] = false;
  if (loaded) {
    push("consent", "update", { analytics_storage: "granted" });
    return;
  }
  loaded = true;
  queueGrantBeforeConfig(w);
  const tag = document.createElement("script");
  tag.async = true;
  tag.src = GTAG_SRC;
  document.head.append(tag);
}

function analyticsCookieNames(): string[] {
  const names = new Set<string>();
  for (const pair of String(globalThis.document?.cookie ?? "").split(";")) {
    const name = pair.split("=")[0].trim();
    if (/^_ga(_.+)?$/.test(name)) names.add(name);
  }
  return [...names];
}

/** "" (host-only), then each parent domain with and without the leading dot. */
function cookieDomainAttributes(hostname: string): string[] {
  const labels = hostname.split(".");
  const domains = [""];
  for (let i = 0; i + 1 < labels.length; i++) {
    const d = labels.slice(i).join(".");
    domains.push(`; domain=${d}`, `; domain=.${d}`);
  }
  return domains;
}

/**
 * Expire `_ga` and `_ga_*` for this host and each parent domain (GA writes
 * them on the registrable domain). Other cookies are left alone. Returns the
 * cookie strings it wrote, so tests can assert on them.
 */
export function clearAnalyticsCookies(): string[] {
  const domains = cookieDomainAttributes(
    String(globalThis.location?.hostname ?? ""),
  );
  const written: string[] = [];
  for (const name of analyticsCookieNames()) {
    for (const domain of domains) {
      const cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domain}; SameSite=Lax`;
      written.push(cookie);
      globalThis.document.cookie = cookie;
    }
  }
  return written;
}

/**
 * Reject or withdraw: analytics_storage back to denied, GA switched off for
 * the rest of this page, and the GA cookies removed.
 */
export function withdrawAnalytics(): void {
  const w = globalThis as unknown as ConsentWindow;
  analytics = false;
  if (loaded) {
    w[`ga-disable-${GA_ID}`] = true;
    push("consent", "update", { analytics_storage: "denied" });
  }
  clearAnalyticsCookies();
}

// ---- the banner's open state (an external store, read by ConsentBanner) ----

export type BannerState = { open: boolean; reopened: boolean };
const CLOSED: BannerState = { open: false, reopened: false };
let bannerState = CLOSED;
const bannerListeners = new Set<() => void>();

export function subscribeBanner(listener: () => void): () => void {
  bannerListeners.add(listener);
  return () => bannerListeners.delete(listener);
}
export function bannerSnapshot(): BannerState {
  return bannerState;
}
/** What the server (and the first client render) shows: closed. */
export function bannerServerSnapshot(): BannerState {
  return CLOSED;
}
export function setBanner(open: boolean, reopened = false): void {
  bannerState = open ? { open, reopened } : CLOSED;
  for (const listener of bannerListeners) listener();
}

// ---- generate_lead ----

/** `utm_*` values in the address, trimmed and cut to 100 characters. */
export function utmValues(search: string): Record<string, string> {
  const found: Record<string, string> = {};
  const query = new URLSearchParams(search);
  for (const name of UTM_PARAMS) {
    const value = (query.get(name) ?? "").trim().slice(0, UTM_MAX_LENGTH);
    if (value) found[name] = value;
  }
  return found;
}

/**
 * The generate_lead parameters: the form name, the campaign code (only when a
 * valid, unexpired one is stored for this tab) and any UTM values in the
 * address. Nothing the visitor typed, ever.
 */
export function leadParams(
  search: string = globalThis.location?.search ?? "",
): Record<string, string> {
  const params: Record<string, string> = { form_name: LEAD_FORM_NAME };
  const attribution = getAttribution();
  if (attribution) params.campaign_code = attribution.oaisys_ref;
  return { ...params, ...utmValues(search) };
}

/**
 * Sends generate_lead when analytics are accepted; otherwise nothing is sent
 * and nothing is queued for later.
 */
export function sendLead(): boolean {
  if (!analytics) return false;
  push("event", "generate_lead", leadParams());
  return true;
}

/** The form calls this once, after a real successful send. */
export function announceLead(): void {
  document.dispatchEvent(new CustomEvent(LEAD_EVENT));
}

/** Test hook: forget the page state so each unit test starts clean. */
export function resetForTests(): void {
  analytics = false;
  loaded = false;
  setBanner(false);
}
