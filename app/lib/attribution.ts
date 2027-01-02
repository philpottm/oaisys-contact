/**
 * Customer-invisible lead attribution (spec: GuestPilotAI/oaisys PR #3328,
 * docs/specs/invisible-lead-attribution-2026-12-17.md, sections 3.2 and 5).
 *
 * A link from an Oaisys message can carry a short opaque campaign code,
 * `?r=<code>` (or `#r=<code>`). The boot script below is the first script in
 * <head>: it keeps the code for the life of the browser tab and removes it
 * from the address bar at once. Nothing else is stored or sent by this code:
 * no cookie, no localStorage, no network request (the cookie choice in
 * consent.ts is a separate, later feature). When the visitor sends a message or opens
 * the chat, `getAttribution()` supplies the three browser-written `oaisys_*`
 * Chatwoot attributes. The campaign and source are resolved server-side from
 * the code; the browser never writes them, and with no valid code it sends
 * nothing at all (absence means unknown, never a default).
 */

/** The shared contract shape; minted codes are 16 chars of a smaller alphabet. */
export const REF_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/** The one sessionStorage key (tab-scoped). */
export const ATTRIBUTION_KEY = "oaisys:attribution";

/** A stored record older than this is ignored on read. */
export const ATTRIBUTION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** `landing` is host plus path, capped. */
export const LANDING_MAX_LENGTH = 256;

/** `YYYY-MM-DDTHH:MM:SSZ`, what the boot script writes. */
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
/** Host, optional port, then a path: no scheme, query, fragment, credentials or whitespace. */
const LANDING_PATTERN = /^[A-Za-z0-9.-]+(?::\d{1,5})?\/[^\s?#@\\]*$/;
/** The receiver rejects a claimed time more than 5 minutes ahead of its clock. */
const FUTURE_SKEW_MS = 5 * 60 * 1000;

/** The three attributes the browser writes into Chatwoot (shared contract v1). */
export type OaisysAttributes = {
  oaisys_ref: string;
  oaisys_landing: string;
  oaisys_first_seen_at: string;
};

export function isValidRef(value: unknown): value is string {
  return typeof value === "string" && REF_PATTERN.test(value);
}

/**
 * Runs synchronously, with no dependencies, as the first <head> script.
 *
 * 1. Read `r` from the query, else `#r=` from the fragment. Every `r`
 *    parameter is removed; a value is accepted only when exactly one was
 *    present and it matches the shared shape (anything else is discarded).
 * 2. Replace the URL (never push) with every other parameter and fragment
 *    byte-for-byte as it was, keeping `history.state` and `history.length`.
 * 3. Store `{ref, first_seen_at, landing}` under the single key. A newer
 *    valid ref replaces the stored one; a URL with no ref never erases it.
 *
 * Everything is wrapped in try/catch: blocked storage means no attribution
 * and no error. Kept under 2 KB (asserted in tests/unit/attribution.spec.ts).
 */
export const ATTRIBUTION_BOOT_SCRIPT = `(function(){try{var l=location;function s(t){var o=[],a=[];t.split("&").forEach(function(p){p==="r"||p.indexOf("r=")===0?a.push(p.slice(2)):o.push(p)});return{o:o.join("&"),a:a}}var Q=s(l.search.slice(1)),H=s(l.hash.slice(1)),a=Q.a.length?Q.a:H.a;if(!a.length)return;if(a.length===1&&/${REF_PATTERN.source}/.test(a[0])){try{sessionStorage.setItem(${JSON.stringify(
  ATTRIBUTION_KEY,
)},JSON.stringify({ref:a[0],first_seen_at:new Date().toISOString().replace(/\\.\\d+Z$/,"Z"),landing:(l.host+l.pathname).slice(0,${LANDING_MAX_LENGTH})}))}catch(e){}}history.replaceState(history.state,"",l.pathname+(Q.o?"?"+Q.o:"")+(H.o?"#"+H.o:""))}catch(e){}})();`;

/**
 * The validated `oaisys_*` map for this tab, or undefined when there is no
 * usable record (no ref, expired, malformed, or storage blocked). Callers
 * send nothing in that case.
 */
export function getAttribution(
  now: number = Date.now(),
): OaisysAttributes | undefined {
  try {
    const raw = globalThis.sessionStorage?.getItem(ATTRIBUTION_KEY);
    if (!raw) return undefined;
    const record: unknown = JSON.parse(raw);
    if (typeof record !== "object" || record === null) return undefined;
    const { ref, first_seen_at, landing } = record as Record<string, unknown>;
    if (
      !isValidRef(ref) ||
      typeof first_seen_at !== "string" ||
      !TIMESTAMP_PATTERN.test(first_seen_at) ||
      typeof landing !== "string" ||
      landing.length > LANDING_MAX_LENGTH ||
      !LANDING_PATTERN.test(landing)
    ) {
      return undefined;
    }
    const age = now - Date.parse(first_seen_at);
    if (!(age <= ATTRIBUTION_MAX_AGE_MS) || age < -FUTURE_SKEW_MS) {
      return undefined;
    }
    return {
      oaisys_ref: ref,
      oaisys_landing: landing,
      oaisys_first_seen_at: first_seen_at,
    };
  } catch {
    return undefined;
  }
}
