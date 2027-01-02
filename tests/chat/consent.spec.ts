/* oxlint-disable eslint/max-statements, eslint/complexity, unicorn/no-await-expression-member, unicorn/consistent-function-scoping -- long end-to-end scenarios, with helpers kept next to their use */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { join } from "node:path";

/**
 * Cookie choice, GA4 and generate_lead on the contact card. Nothing real is
 * ever contacted: every request to Google and to Chatwoot is routed (Google
 * gets an empty script, so gtag.js never runs and the dataLayer stays as the
 * page and consent.ts left it, in order).
 */
const CHATWOOT = "https://chat-oaisys.oaisys.gr";
const INBOX = `${CHATWOOT}/public/api/v1/inboxes/test-inbox`;
const GTAG = "https://www.googletagmanager.com/gtag/js?id=G-W480F2H2Z1";
const GA_ID = "G-W480F2H2Z1";
const KEY = "oaisys_consent";
const REF = "abcdefghjkmnpqrs";
const DAY = 24 * 60 * 60 * 1000;
const LIVE = "https://contact.oaisys.gr";
const SISTER = "https://oaisys.gr";
const GOOGLE =
  /^https?:\/\/([^/]*\.)?(google|googletagmanager|google-analytics|doubleclick|gstatic|googleapis)\.[a-z.]+\//;
const axePath = join(process.cwd(), "node_modules/axe-core/axe.min.js");

type Command = unknown[];

/** The record as the page stores it. */
const record = (choice: string, at: number, v = 1) =>
  JSON.stringify({
    v,
    choice,
    at: new Date(at).toISOString().replace(/\.\d+Z$/, "Z"),
  });

/** What Chatwoot's client API answers for each of the three calls. */
function chatwootReply(path: string, sourceId: string, conversationId: number) {
  if (path === "/contacts") return { source_id: sourceId };
  if (path.endsWith("/conversations")) return { id: conversationId };
  return {};
}

/** Routes Google (an empty script) and Chatwoot (refused), and records every request. */
async function guard(page: Page) {
  const requests: string[] = [];
  page.on("request", (req) => requests.push(req.url()));
  await page.route(GOOGLE, (route) =>
    route.fulfill({ contentType: "text/javascript", body: "/* stub */" }),
  );
  await page.route(`${CHATWOOT}/**`, (route) => route.abort());
  return {
    requests,
    /** Requests that left the page's own origin. */
    offOrigin: (origin: string) =>
      requests.filter(
        (url) => !url.startsWith(origin) && !url.startsWith("data:"),
      ),
    google: () => requests.filter((url) => GOOGLE.test(url)),
  };
}

/** Serves the local build as https://contact.oaisys.gr, and a blank https://oaisys.gr. */
async function asLive(page: Page, baseURL: string) {
  // On the context, so a second page (the sister site) is served too.
  await page.context().route(`${LIVE}/**`, async (route) => {
    const url = new URL(route.request().url());
    const response = await route.fetch({
      url: `${baseURL}${url.pathname}${url.search}`,
    });
    await route.fulfill({ response });
  });
  await page.context().route(`${SISTER}/**`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>oaisys.gr</title>",
    }),
  );
}

const layer = (page: Page): Promise<Command[]> =>
  page.evaluate(() =>
    (
      (globalThis as unknown as { dataLayer?: ArrayLike<unknown>[] })
        .dataLayer ?? []
    ).map((entry) => Array.prototype.slice.call(entry)),
  );

const leads = async (page: Page) =>
  (await layer(page)).filter(
    (c) => c[0] === "event" && c[1] === "generate_lead",
  );

const banner = (page: Page) =>
  page.getByRole("region", { name: "Cookie choice" });
const accept = (page: Page) => page.getByRole("button", { name: "Accept" });
const reject = (page: Page) => page.getByRole("button", { name: "Reject" });
const settings = (page: Page) =>
  page.getByRole("button", { name: "Cookie settings" });

const consentCookie = async (context: BrowserContext) =>
  (await context.cookies()).find((c) => c.name === KEY);

async function choose(page: Page, choice: "Accept" | "Reject") {
  await page.getByRole("button", { name: choice }).click();
  await expect(banner(page)).toBeHidden();
}

/** Names of the consent commands in queue order, e.g. "default", "js", "update", "config". */
const order = (commands: Command[]) =>
  commands.map((c) =>
    c[0] === "consent" ? `consent ${String(c[1])}` : String(c[0]),
  );

// ---------------------------------------------------------------------------
// Before a choice, Reject, Accept
// ---------------------------------------------------------------------------

test("before a choice: the banner asks, and nothing goes to Google, no _ga cookie, no gtag.js", async ({
  page,
  baseURL,
}) => {
  const seen = await guard(page);
  await page.goto("/");
  await page.waitForLoadState("networkidle");

  await expect(banner(page)).toBeVisible();
  expect(seen.google()).toEqual([]);
  expect(seen.offOrigin(baseURL ?? "")).toEqual([]);
  expect(await page.context().cookies()).toEqual([]);
  expect(await page.locator('script[src*="googletagmanager"]').count()).toBe(0);
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);

  // Consent Mode v2 defaults are queued, all four denied, then js and config.
  const commands = await layer(page);
  expect(order(commands)).toEqual(["consent default", "js", "config"]);
  expect(commands[0][2]).toEqual({
    analytics_storage: "denied",
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
  });
  expect(commands[2]).toEqual(["config", GA_ID]);
});

test("Reject: nothing goes to Google, now or on the next load, and the choice is remembered", async ({
  page,
  baseURL,
}) => {
  const seen = await guard(page);
  await page.goto("/");
  await choose(page, "Reject");
  await expect(page.getByRole("status")).toHaveText(
    "Your cookie choice has been saved.",
  );

  const cookies = await page.context().cookies();
  expect(cookies.map((c) => c.name)).toEqual([KEY]);
  expect(JSON.parse(decodeURIComponent(cookies[0].value)).choice).toBe(
    "rejected",
  );
  expect(await page.locator('script[src*="googletagmanager"]').count()).toBe(0);

  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(banner(page)).toBeHidden();
  expect(seen.google()).toEqual([]);
  expect(seen.offOrigin(baseURL ?? "")).toEqual([]);
  expect(
    (await layer(page)).some((c) => c[0] === "consent" && c[1] === "update"),
  ).toBe(false);
  expect((await page.context().cookies()).map((c) => c.name)).toEqual([KEY]);
});

test("Accept: gtag.js is requested only now, with only analytics_storage granted, ahead of config", async ({
  page,
  baseURL,
}) => {
  const seen = await guard(page);
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect(seen.google()).toEqual([]);

  const loaded = page.waitForRequest(GTAG);
  await choose(page, "Accept");
  await loaded;

  expect(seen.google()).toEqual([GTAG]);
  expect(seen.offOrigin(baseURL ?? "")).toEqual([GTAG]);
  const commands = await layer(page);
  expect(order(commands)).toEqual([
    "consent default",
    "js",
    "consent update",
    "config",
  ]);
  expect(commands[2][2]).toEqual({ analytics_storage: "granted" });
  const granted = JSON.stringify(commands.slice(1));
  expect(granted).not.toMatch(/ad_(storage|user_data|personalization)/);
  expect(await page.locator('script[src*="googletagmanager"]').count()).toBe(1);
});

test("a stored Accept is honoured on the next load: gtag.js is loaded and the banner stays away", async ({
  page,
}) => {
  const seen = await guard(page);
  await page.goto("/");
  const first = page.waitForRequest(GTAG);
  await choose(page, "Accept");
  await first;

  const again = page.waitForRequest(GTAG);
  await page.reload();
  await again;
  await expect(banner(page)).toBeHidden();
  const commands = await layer(page);
  expect(order(commands)).toEqual([
    "consent default",
    "js",
    "consent update",
    "config",
  ]);
  expect(commands[2][2]).toEqual({ analytics_storage: "granted" });
  expect(seen.google().length).toBeGreaterThanOrEqual(2);
});

test("the localStorage copy is the fallback when the cookie is gone", async ({
  page,
}) => {
  await guard(page);
  await page.goto("/");
  await choose(page, "Accept");
  await page.context().clearCookies();
  const again = page.waitForRequest(GTAG);
  await page.reload();
  await again;
  await expect(banner(page)).toBeHidden();
});

// ---------------------------------------------------------------------------
// The shared cookie
// ---------------------------------------------------------------------------

test("on contact.oaisys.gr the choice is a cookie on .oaisys.gr: name, format, flags, 182 days", async ({
  page,
  baseURL,
}) => {
  await guard(page);
  await asLive(page, baseURL ?? "");
  await page.goto(`${LIVE}/`);
  const before = Date.now();
  await choose(page, "Accept");

  const cookie = await consentCookie(page.context());
  expect(cookie).toBeDefined();
  expect(cookie).toMatchObject({
    name: "oaisys_consent",
    domain: ".oaisys.gr",
    path: "/",
    secure: true,
    sameSite: "Lax",
    httpOnly: false,
  });
  // URL-encoded JSON: the raw value holds no quote, comma, semicolon or space.
  expect(cookie?.value.startsWith("%7B")).toBe(true);
  expect(cookie?.value).not.toMatch(/["',;\s]/);
  const parsed = JSON.parse(decodeURIComponent(cookie?.value ?? ""));
  expect(Object.keys(parsed)).toEqual(["v", "choice", "at"]);
  expect(parsed).toMatchObject({ v: 1, choice: "accepted" });
  expect(parsed.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  // Max-Age is 182 days from the moment it was set.
  const lifetime = ((cookie?.expires ?? 0) * 1000 - before) / DAY;
  expect(lifetime).toBeGreaterThan(181.9);
  expect(lifetime).toBeLessThan(182.1);

  // localStorage keeps the same record on this origin.
  expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe(
    decodeURIComponent(cookie?.value ?? ""),
  );
});

test("oaisys.gr sees the same cookie, and a Reject written there wins over an older Accept here", async ({
  page,
  baseURL,
}) => {
  await guard(page);
  await asLive(page, baseURL ?? "");
  await page.goto(`${LIVE}/`);
  await choose(page, "Accept");

  // The sister site reads the same cookie.
  const sister = await page.context().newPage();
  await sister.goto(`${SISTER}/`);
  const seen = await sister.evaluate(() => document.cookie);
  expect(seen).toContain("oaisys_consent=");
  const value = decodeURIComponent(
    seen.split("oaisys_consent=")[1].split(";")[0],
  );
  expect(JSON.parse(value).choice).toBe("accepted");

  // It withdraws there (what oaisys.gr will do once it writes the cookie too).
  await sister.evaluate(
    (rejected) => {
      document.cookie = `oaisys_consent=${encodeURIComponent(rejected)}; Domain=.oaisys.gr; Path=/; Secure; SameSite=Lax; Max-Age=15724800`;
    },
    record("rejected", Date.now()),
  );

  // Back here localStorage still says "accepted", but the valid cookie wins.
  expect(
    JSON.parse(
      (await page.evaluate((k) => localStorage.getItem(k), KEY)) ?? "{}",
    ).choice,
  ).toBe("accepted");
  const loads: string[] = [];
  page.on("request", (req) => loads.push(req.url()));
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(banner(page)).toBeHidden();
  expect(loads.filter((url) => GOOGLE.test(url))).toEqual([]);
  expect(
    JSON.parse(
      (await page.evaluate((k) => localStorage.getItem(k), KEY)) ?? "{}",
    ).choice,
  ).toBe("rejected");
});

test("withdrawing on the live host rewrites the cookie to rejected (never deletes it) and clears .oaisys.gr GA cookies", async ({
  page,
  baseURL,
}) => {
  await guard(page);
  await asLive(page, baseURL ?? "");
  await page.goto(`${LIVE}/`);
  const first = page.waitForRequest(GTAG);
  await choose(page, "Accept");
  await first;
  await page.context().addCookies([
    {
      name: "_ga",
      value: "GA1.1.1.1",
      domain: ".oaisys.gr",
      path: "/",
      secure: true,
    },
    {
      name: "_ga_W480F2H2Z1",
      value: "GS2.1.x",
      domain: ".oaisys.gr",
      path: "/",
      secure: true,
    },
    {
      name: "other",
      value: "keep",
      domain: ".oaisys.gr",
      path: "/",
      secure: true,
    },
  ]);

  await settings(page).click();
  await reject(page).click();
  await expect(banner(page)).toBeHidden();

  const names = (await page.context().cookies()).map((c) => c.name).toSorted();
  expect(names).toEqual(["oaisys_consent", "other"]);
  const cookie = await consentCookie(page.context());
  expect(cookie?.domain).toBe(".oaisys.gr");
  expect(JSON.parse(decodeURIComponent(cookie?.value ?? "")).choice).toBe(
    "rejected",
  );
});

test("on localhost the cookie has no Domain and is not Secure, so local tests work", async ({
  page,
  baseURL,
}) => {
  await guard(page);
  await page.goto("/");
  await choose(page, "Reject");
  const cookie = await consentCookie(page.context());
  expect(cookie?.domain).toBe(new URL(baseURL ?? "").hostname);
  expect(cookie?.domain.startsWith(".")).toBe(false);
  expect(cookie?.secure).toBe(false);
  expect(cookie?.sameSite).toBe("Lax");
});

// ---------------------------------------------------------------------------
// Validity rules
// ---------------------------------------------------------------------------

async function seedCookie(page: Page, baseURL: string, raw: string) {
  await page
    .context()
    .addCookies([{ name: KEY, value: encodeURIComponent(raw), url: baseURL }]);
}

test("validity: honoured just under 182 days, asked again at 182 days, and for a wrong version or a future date", async ({
  page,
  baseURL,
}) => {
  const seen = await guard(page);
  const base = baseURL ?? "";
  const now = Date.now();

  // 181 days 23 hours old: still valid.
  await seedCookie(
    page,
    base,
    record("accepted", now - 182 * DAY + 60 * 60 * 1000),
  );
  const loaded = page.waitForRequest(GTAG);
  await page.goto("/");
  await loaded;
  await expect(banner(page)).toBeHidden();

  for (const [name, raw] of [
    ["182 days and a minute old", record("accepted", now - 182 * DAY - 60_000)],
    ["a future wording version", record("accepted", now, 2)],
    ["dated 10 minutes ahead", record("accepted", now + 10 * 60_000)],
    ["not JSON", "garbage"],
  ] as const) {
    await page.context().clearCookies();
    await page.evaluate(() => localStorage.clear());
    seen.requests.length = 0;
    await seedCookie(page, base, raw);
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await expect(banner(page), name).toBeVisible();
    expect(seen.google(), name).toEqual([]);
  }
});

test("validity: an expired cookie does not beat a valid localStorage record, a valid cookie beats a disagreeing one", async ({
  page,
  baseURL,
}) => {
  await guard(page);
  const base = baseURL ?? "";
  const now = Date.now();
  await page.goto("/");

  // Expired cookie (reject), valid local accept: the local record counts.
  await seedCookie(page, base, record("rejected", now - 200 * DAY));
  await page.evaluate(
    ([k, v]) => localStorage.setItem(k, v),
    [KEY, record("accepted", now - DAY)],
  );
  const loaded = page.waitForRequest(GTAG);
  await page.reload();
  await loaded;
  await expect(banner(page)).toBeHidden();

  // Valid cookie (reject) against a valid local accept: the cookie wins.
  await seedCookie(page, base, record("rejected", now - 60_000));
  await page.evaluate(
    ([k, v]) => localStorage.setItem(k, v),
    [KEY, record("accepted", now - 30 * DAY)],
  );
  const loads: string[] = [];
  page.on("request", (req) => loads.push(req.url()));
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(banner(page)).toBeHidden();
  expect(loads.filter((url) => GOOGLE.test(url))).toEqual([]);
});

// ---------------------------------------------------------------------------
// Cookie settings and withdrawal
// ---------------------------------------------------------------------------

test("Cookie settings is in the footer and reopens the banner with Close, Escape and focus return", async ({
  page,
}) => {
  await guard(page);
  await page.goto("/");
  await choose(page, "Reject");

  const control = settings(page);
  await expect(
    page
      .locator("footer.oc-footer")
      .getByRole("button", { name: "Cookie settings" }),
  ).toBeVisible();
  const box = await control.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);

  await control.click();
  await expect(banner(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Close" })).toBeVisible();
  await expect(accept(page)).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(banner(page)).toBeHidden();
  await expect(control).toBeFocused();

  await control.click();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(banner(page)).toBeHidden();
  await expect(control).toBeFocused();
  // Closing is not a choice: the stored Reject stays.
  expect(
    JSON.parse(
      decodeURIComponent((await consentCookie(page.context()))?.value ?? ""),
    ).choice,
  ).toBe("rejected");
});

test("changing to Accept from Cookie settings loads gtag.js; withdrawing again removes the GA cookies and denies storage", async ({
  page,
}) => {
  const seen = await guard(page);
  await page.goto("/");
  await choose(page, "Reject");
  expect(seen.google()).toEqual([]);

  await settings(page).click();
  const loaded = page.waitForRequest(GTAG);
  await accept(page).click();
  await loaded;
  expect(
    JSON.parse(
      decodeURIComponent((await consentCookie(page.context()))?.value ?? ""),
    ).choice,
  ).toBe("accepted");
  const base = new URL(page.url()).origin;
  await page.context().addCookies([
    { name: "_ga", value: "GA1.1.1.1", url: base },
    { name: "_ga_W480F2H2Z1", value: "GS2.1.x", url: base },
  ]);
  expect((await page.context().cookies()).map((c) => c.name)).toContain("_ga");

  await settings(page).click();
  await reject(page).click();
  await expect(banner(page)).toBeHidden();

  expect((await page.context().cookies()).map((c) => c.name)).toEqual([KEY]);
  expect(
    JSON.parse(
      decodeURIComponent((await consentCookie(page.context()))?.value ?? ""),
    ).choice,
  ).toBe("rejected");
  expect(
    await page.evaluate(
      (id) =>
        (globalThis as unknown as Record<string, unknown>)[`ga-disable-${id}`],
      GA_ID,
    ),
  ).toBe(true);
  const last = (await layer(page)).at(-1);
  expect(last).toEqual(["consent", "update", { analytics_storage: "denied" }]);
});

// ---------------------------------------------------------------------------
// The banner itself
// ---------------------------------------------------------------------------

for (const [name, size] of [
  ["phone 390", { width: 390, height: 844 }],
  ["desktop 1280", { width: 1280, height: 800 }],
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test(`banner at ${name}, ${scheme}: first in body, equal buttons, no axe violations, never covers the page`, async ({
      page,
    }) => {
      await guard(page);
      await page.setViewportSize(size);
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/");
      await expect(banner(page)).toBeVisible();

      // First element in <body>; labelled region; exact English wording.
      // (React parks an empty `<div hidden>` ahead of it; it is not rendered, read or tabbable.)
      expect(
        await page.evaluate(
          () =>
            [...document.body.children].find(
              (el) => !(el as HTMLElement).hidden && el.tagName !== "SCRIPT",
            )?.id,
        ),
      ).toBe("consent-banner");
      await expect(banner(page)).toContainText(
        "We would like to use analytics cookies (Google Analytics) to see how visitors use this site. Nothing is set unless you accept, and you can change your mind at any time with Cookie settings in the footer.",
      );
      await expect(
        banner(page).getByRole("link", { name: "Privacy policy" }),
      ).toHaveAttribute("href", "https://oaisys.gr/privacy.html");
      await expect(banner(page).getByRole("checkbox")).toHaveCount(0);

      // Accept and Reject: one class, same size, same row, 48px tall.
      const a = await accept(page).boundingBox();
      const r = await reject(page).boundingBox();
      expect(await accept(page).getAttribute("class")).toBe(
        await reject(page).getAttribute("class"),
      );
      expect(a?.width).toBeCloseTo(r?.width ?? 0, 0);
      expect(a?.height).toBeCloseTo(r?.height ?? 0, 0);
      expect(a?.height ?? 0).toBeGreaterThanOrEqual(48);
      expect(a?.y).toBeCloseTo(r?.y ?? 0, 0);
      const look = await page.evaluate(() => {
        const css = (el: Element) => {
          const s = getComputedStyle(el);
          return [s.backgroundColor, s.color, s.fontWeight, s.borderTopWidth];
        };
        const [acc, rej] = [...document.querySelectorAll(".oc-consent-btn")];
        return {
          same: css(acc).join(",") === css(rej).join(","),
          bg: getComputedStyle(
            document.querySelector("#consent-banner") ?? document.body,
          ).backgroundColor,
        };
      });
      expect(look.same).toBe(true);
      expect(look.bg).toBe("rgb(255, 255, 255)"); // a light surface in both schemes

      // The banner leaves room: at the bottom of the page the footer and the chat icon sit above it.
      await page.evaluate(() =>
        window.scrollTo(0, document.documentElement.scrollHeight),
      );
      const top = (await banner(page).boundingBox())?.y ?? 0;
      const footer = await page.locator("footer.oc-footer").boundingBox();
      const chat = await page
        .getByRole("button", { name: "Chat with Oaisys" })
        .boundingBox();
      expect((footer?.y ?? 0) + (footer?.height ?? 0)).toBeLessThanOrEqual(
        top + 1,
      );
      expect((chat?.y ?? 0) + (chat?.height ?? 0)).toBeLessThanOrEqual(top + 1);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);

      // axe: contrast, names, roles, with the banner open.
      await page.addScriptTag({ path: axePath });
      const violations = await page.evaluate(async () => {
        const axe = (
          globalThis as unknown as {
            axe: { run: () => Promise<{ violations: { id: string }[] }> };
          }
        ).axe;
        return (await axe.run()).violations.map((v) => v.id);
      });
      expect(violations).toEqual([]);
    });
  }
}

test("with the banner open the form is fully usable: every field and the send button are reachable", async ({
  page,
}) => {
  await guard(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(`${INBOX}/**`, async (route) => {
    const path = route.request().url().replace(INBOX, "");
    const reply = chatwootReply(path, "s", 1);
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(reply),
    });
  });
  await page.goto("/");
  await expect(banner(page)).toBeVisible();
  await fillAndSend(page);
  await expect(page.getByText("Thank you.")).toBeVisible();
  await expect(banner(page)).toBeVisible(); // still undecided: the banner stays until a choice
});

// ---------------------------------------------------------------------------
// generate_lead
// ---------------------------------------------------------------------------

type Mode = "ok" | "fail-contact" | "fail-message";

/** Routes the three Chatwoot client-API calls. */
async function mockChatwoot(page: Page, mode: Mode = "ok") {
  const calls: string[] = [];
  await page.route(`${INBOX}/**`, async (route) => {
    const path = route.request().url().replace(INBOX, "");
    calls.push(path);
    const failing =
      (mode === "fail-contact" && path === "/contacts") ||
      (mode === "fail-message" && path.endsWith("/messages"));
    if (failing) {
      return route.fulfill({
        status: 500,
        contentType: "application/json",
        body: "{}",
      });
    }
    let reply = {};
    if (path === "/contacts") reply = { source_id: "src-1" };
    else if (path.endsWith("/conversations")) reply = { id: 42 };
    return route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(reply),
    });
  });
  return calls;
}

async function fillAndSend(page: Page) {
  const toggle = page.getByRole("button", { name: /Send us a message/ });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") {
    await toggle.click();
  }
  await page.getByLabel("Your name").fill("Maria Papadopoulou");
  await page.getByLabel("Email").fill("maria@example.com");
  await page.getByLabel("Business name").fill("Blue Door Rooms");
  await page.getByLabel("Kind of business").selectOption("Accommodation");
  await page
    .getByLabel("What do you need help with?")
    .fill("We miss enquiries at night.");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Send message" }).click();
}

const LONG = "c".repeat(150);
const FULL_URL = `/?r=${REF}&utm_source=newsletter&utm_medium=email&utm_campaign=spring&utm_content=${LONG}&utm_term=hotels&x=1`;

async function acceptAndLoad(page: Page, url: string) {
  await page.goto(url);
  await page.waitForLoadState("networkidle");
  const loaded = page.waitForRequest(GTAG);
  await choose(page, "Accept");
  await loaded;
}

test("generate_lead fires once after a real send, with form_name, campaign_code and UTMs, and no personal data", async ({
  page,
}) => {
  await guard(page);
  const calls = await mockChatwoot(page);
  await acceptAndLoad(page, FULL_URL);
  expect(await leads(page)).toEqual([]);

  await fillAndSend(page);
  await expect(page.getByText("Thank you.")).toBeVisible();
  expect(calls).toEqual([
    "/contacts",
    "/contacts/src-1/conversations",
    "/contacts/src-1/conversations/42/messages",
  ]);
  await page.waitForTimeout(300);

  const sent = await leads(page);
  expect(sent).toHaveLength(1);
  expect(sent[0][2]).toEqual({
    form_name: "contact",
    campaign_code: REF,
    utm_source: "newsletter",
    utm_medium: "email",
    utm_campaign: "spring",
    utm_content: "c".repeat(100),
    utm_term: "hotels",
  });
  // An Arguments object, which is what gtag.js runs.
  expect(
    await page.evaluate(() =>
      Object.prototype.toString.call(
        (globalThis as unknown as { dataLayer: unknown[] }).dataLayer.at(-1),
      ),
    ),
  ).toBe("[object Arguments]");
  // Nothing the visitor typed, and not the attribution record either.
  const everything = JSON.stringify(await layer(page));
  for (const secret of [
    "Maria",
    "Papadopoulou",
    "maria@example.com",
    "example.com",
    "Blue Door",
    "enquiries at night",
    "Accommodation",
    "src-1",
  ]) {
    expect(everything).not.toContain(secret);
  }
  expect(Object.keys(sent[0][2] as object).toSorted()).toEqual([
    "campaign_code",
    "form_name",
    "utm_campaign",
    "utm_content",
    "utm_medium",
    "utm_source",
    "utm_term",
  ]);
});

test("a visit with no campaign code and no UTMs sends form_name only", async ({
  page,
}) => {
  await guard(page);
  await mockChatwoot(page);
  await acceptAndLoad(page, "/");
  await fillAndSend(page);
  await expect(page.getByText("Thank you.")).toBeVisible();
  await page.waitForTimeout(200);
  const sent = await leads(page);
  expect(sent).toHaveLength(1);
  expect(sent[0][2]).toEqual({ form_name: "contact" });
});

test("no generate_lead for the honeypot: the thank-you shows, nothing is sent", async ({
  page,
}) => {
  await guard(page);
  const calls = await mockChatwoot(page);
  await acceptAndLoad(page, FULL_URL);
  await page.getByRole("button", { name: /Send us a message/ }).click();
  await page
    .locator('input[name="website"]')
    .fill("https://spam.example", { force: true });
  await page.getByLabel("Your name").fill("Bot");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Thank you.")).toBeVisible();
  await page.waitForTimeout(300);
  expect(calls).toEqual([]);
  expect(await leads(page)).toEqual([]);
});

for (const mode of ["fail-contact", "fail-message"] as const) {
  test(`no generate_lead when the send fails (${mode})`, async ({ page }) => {
    await guard(page);
    await mockChatwoot(page, mode);
    await acceptAndLoad(page, FULL_URL);
    await fillAndSend(page);
    await expect(
      page.getByText(/We could not send your message/),
    ).toBeVisible();
    await page.waitForTimeout(300);
    expect(await leads(page)).toEqual([]);
  });
}

test("no generate_lead when the 30 second rate limit stops the send", async ({
  page,
}) => {
  await guard(page);
  const calls = await mockChatwoot(page);
  await acceptAndLoad(page, FULL_URL);
  await page.evaluate(() =>
    localStorage.setItem("oaisys-contact-last-sent", String(Date.now())),
  );
  await fillAndSend(page);
  await expect(page.getByText(/You just sent a message/)).toBeVisible();
  await page.waitForTimeout(300);
  expect(calls).toEqual([]);
  expect(await leads(page)).toEqual([]);
});

test("no generate_lead on a validation error", async ({ page }) => {
  await guard(page);
  const calls = await mockChatwoot(page);
  await acceptAndLoad(page, FULL_URL);
  await page.getByRole("button", { name: /Send us a message/ }).click();
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Please enter your name.")).toBeVisible();
  expect(calls).toEqual([]);
  expect(await leads(page)).toEqual([]);
});

test("no generate_lead for a visitor who has not chosen, or who rejected; nothing reaches Google, nothing is queued", async ({
  page,
  baseURL,
}) => {
  const seen = await guard(page);
  await mockChatwoot(page);

  // No choice yet.
  await page.goto(FULL_URL);
  await page.waitForLoadState("networkidle");
  await fillAndSend(page);
  await expect(page.getByText("Thank you.")).toBeVisible();
  expect(await leads(page)).toEqual([]);
  expect(seen.google()).toEqual([]);

  // Accepting afterwards does not replay it: it was never queued.
  const loaded = page.waitForRequest(GTAG);
  await choose(page, "Accept");
  await loaded;
  await page.waitForTimeout(200);
  expect(await leads(page)).toEqual([]);

  // Rejected.
  await page.evaluate(() =>
    localStorage.removeItem("oaisys-contact-last-sent"),
  );
  await page.context().clearCookies();
  await page.evaluate(() => localStorage.clear());
  seen.requests.length = 0;
  await page.goto(FULL_URL);
  await page.waitForLoadState("networkidle");
  await choose(page, "Reject");
  await fillAndSend(page);
  await expect(page.getByText("Thank you.")).toBeVisible();
  expect(await leads(page)).toEqual([]);
  expect(seen.google()).toEqual([]);
  expect(seen.offOrigin(baseURL ?? "")).toEqual([
    `${INBOX}/contacts`,
    `${INBOX}/contacts/src-1/conversations`,
    `${INBOX}/contacts/src-1/conversations/42/messages`,
  ]);
});

test("after withdrawing, a send no longer reports a lead", async ({ page }) => {
  await guard(page);
  await mockChatwoot(page);
  await acceptAndLoad(page, FULL_URL);
  await settings(page).click();
  await reject(page).click();
  await fillAndSend(page);
  await expect(page.getByText("Thank you.")).toBeVisible();
  await page.waitForTimeout(200);
  expect(await leads(page)).toEqual([]);
});

test("the form still delivers exactly as before: same three calls, consent_version unchanged", async ({
  page,
}) => {
  await guard(page);
  const bodies: Record<string, Record<string, unknown>> = {};
  await page.route(`${INBOX}/**`, async (route) => {
    const path = route.request().url().replace(INBOX, "");
    bodies[path] = route.request().postDataJSON();
    const reply = chatwootReply(path, "src-1", 42);
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(reply),
    });
  });
  await acceptAndLoad(page, "/");
  await fillAndSend(page);
  await expect(page.getByText("Thank you.")).toBeVisible();
  expect(Object.keys(bodies)).toEqual([
    "/contacts",
    "/contacts/src-1/conversations",
    "/contacts/src-1/conversations/42/messages",
  ]);
  expect(bodies["/contacts"].custom_attributes).toMatchObject({
    consent_version: "2027-01-contact-card-v2",
    source: "contact.oaisys.gr",
  });
  expect(JSON.stringify(bodies)).not.toContain("generate_lead");
});
