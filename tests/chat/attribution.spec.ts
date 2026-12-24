import { expect, test, type Page } from "@playwright/test";

/**
 * Invisible lead attribution (spec: GuestPilotAI/oaisys PR #3328). Chatwoot is
 * never contacted: every request to it is routed.
 */
const CHATWOOT = "https://chat-oaisys.oaisys.gr";
const INBOX = `${CHATWOOT}/public/api/v1/inboxes/test-inbox`;
const KEY = "oaisys:attribution";
const REF = "abcdefghjkmnpqrs";
const OTHER_REF = "tuvwxyz234567892";
const CONSENT_VERSION = "2027-01-contact-card-v2";
const DAY = 24 * 60 * 60 * 1000;

type Bodies = Record<string, Record<string, unknown>>;

/** Routes the three Chatwoot client-API calls and records each request body by path. */
async function captureChatwoot(page: Page): Promise<Bodies> {
  const bodies: Bodies = {};
  await page.route(`${INBOX}/**`, async (route) => {
    const url = route.request().url().replace(INBOX, "");
    bodies[url] = route.request().postDataJSON();
    let reply = {};
    if (url === "/contacts") reply = { source_id: "src-1" };
    else if (url.endsWith("/conversations")) reply = { id: 42 };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(reply),
    });
  });
  return bodies;
}

async function submitForm(page: Page) {
  const toggle = page.getByRole("button", { name: /Send us a message/ });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await page.getByLabel("Your name").fill("Maria Papadopoulou");
  await page.getByLabel("Email").fill("maria@example.com");
  await page.getByLabel("Business name").fill("Blue Door Rooms");
  await page.getByLabel("Kind of business").selectOption("Accommodation");
  await page.getByLabel("What do you need help with?").fill("We miss enquiries at night.");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Thank you.")).toBeVisible();
}

const stored = (page: Page) =>
  page.evaluate((key) => sessionStorage.getItem(key), KEY);

const CONTACT = "/contacts";
const CONVERSATION = "/contacts/src-1/conversations";
const MESSAGE = "/contacts/src-1/conversations/42/messages";

test("a ref in the query is stored, then removed from the address bar; other params and the fragment stay", async ({
  page,
}) => {
  await page.goto("/?x=1%202&y=a&r=" + REF + "#sec");
  await page.waitForLoadState("networkidle");
  const url = new URL(page.url());
  expect(url.search).toBe("?x=1%202&y=a");
  expect(url.hash).toBe("#sec");
  expect(JSON.parse((await stored(page)) ?? "null")).toMatchObject({ ref: REF });
});

test("a #r= fragment ref is stored and removed too", async ({ page }) => {
  await page.goto(`/?x=1#r=${REF}`);
  await page.waitForLoadState("networkidle");
  expect(new URL(page.url()).search).toBe("?x=1");
  expect(new URL(page.url()).hash).toBe("");
  expect(JSON.parse((await stored(page)) ?? "null")).toMatchObject({ ref: REF });
});

test("cleaning the URL replaces the entry: history.length is unchanged", async ({ page }) => {
  await page.goto("/?x=1#a");
  const baseline = await page.evaluate(() => history.length);
  await page.goto(`/?r=${REF}&x=1#a`);
  await page.waitForLoadState("networkidle");
  expect(new URL(page.url()).search + new URL(page.url()).hash).toBe("?x=1#a");
  // One more navigation than the baseline page's, never two entries for one visit.
  expect(await page.evaluate(() => history.length)).toBe(baseline + 1);
  // Back leaves the site; it does not return to the dirty URL.
  await page.goBack();
  expect(page.url()).not.toContain("r=");
});

test("the stored record has the contract shape, under exactly one key, with no cookie and no localStorage", async ({
  page,
}) => {
  await page.goto(`/?r=${REF}`);
  await page.waitForLoadState("networkidle");
  const state = await page.evaluate(() => ({
    sessionKeys: Object.keys(sessionStorage),
    localKeys: Object.keys(localStorage),
    cookie: document.cookie,
    host: location.host,
  }));
  expect(state.sessionKeys).toEqual([KEY]);
  expect(state.localKeys).toEqual([]);
  expect(state.cookie).toBe("");
  const record = JSON.parse((await stored(page)) ?? "null");
  expect(Object.keys(record).toSorted()).toEqual(["first_seen_at", "landing", "ref"]);
  expect(record.ref).toBe(REF);
  expect(record.first_seen_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  expect(record.landing).toBe(`${state.host}/`);
  expect(record.landing.length).toBeLessThanOrEqual(256);
  // The browser never sets a cookie for it, either.
  expect(await page.context().cookies()).toEqual([]);
});

test("capturing a ref makes no network request beyond a plain load", async ({ page }) => {
  const collect = async (url: string) => {
    const seen = new Set<string>();
    page.on("request", (req) => seen.add(new URL(req.url()).origin + new URL(req.url()).pathname));
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    page.removeAllListeners("request");
    return seen;
  };
  const plain = await collect("/");
  const withRef = await collect(`/?r=${REF}`);
  expect([...withRef].toSorted()).toEqual([...plain].toSorted());
  expect([...withRef].every((u) => u.startsWith("http://127.0.0.1"))).toBe(true);
});

for (const [name, value] of [
  ["too short", "abc"],
  ["too long", "a".repeat(65)],
  ["a bad charset", "abcdefghjkmnpq!!"],
  ["a percent-encoded character", "abcdefghjkmnp%41s"],
  ["an array-like repeat", `${REF}&r=${OTHER_REF}`],
] as const) {
  test(`an invalid ref (${name}) is discarded: nothing stored, nothing sent, still stripped`, async ({
    page,
  }) => {
    const bodies = await captureChatwoot(page);
    await page.goto(`/?r=${value}&x=1`);
    await page.waitForLoadState("networkidle");
    expect(await stored(page)).toBeNull();
    expect(new URL(page.url()).search).toBe("?x=1");
    await submitForm(page);
    expect(JSON.stringify(bodies)).not.toContain("oaisys_");
  });
}

/** Lands on `/?r=` at `start`, then sends the form with the clock `later` after that. */
async function sendAfter(page: Page, start: number, later: number): Promise<Bodies> {
  await page.clock.install({ time: start });
  const bodies = await captureChatwoot(page);
  await page.goto(`/?r=${REF}`);
  await page.waitForLoadState("networkidle");
  await page.clock.setFixedTime(start + later);
  await submitForm(page);
  return bodies;
}

const START = Date.parse("2027-01-11T10:00:00Z");

test("a ref is still honoured just inside 7 days", async ({ page }) => {
  const bodies = await sendAfter(page, START, 7 * DAY - 60_000);
  expect(JSON.parse((await stored(page)) ?? "null").first_seen_at).toBe("2027-01-11T10:00:00Z");
  expect(bodies[CONTACT]?.custom_attributes).toMatchObject({ oaisys_ref: REF });
});

test("a ref older than 7 days is ignored: nothing is sent", async ({ page }) => {
  const bodies = await sendAfter(page, START, 7 * DAY + 60_000);
  expect(JSON.stringify(bodies)).not.toContain("oaisys_");
});

test("a newer ref replaces the stored one; a URL with no ref keeps it", async ({ page }) => {
  await page.goto(`/?r=${REF}`);
  expect(JSON.parse((await stored(page)) ?? "null").ref).toBe(REF);
  await page.goto(`/?r=${OTHER_REF}`);
  expect(JSON.parse((await stored(page)) ?? "null").ref).toBe(OTHER_REF);
  await page.goto("/?x=1");
  expect(JSON.parse((await stored(page)) ?? "null").ref).toBe(OTHER_REF);
  await page.reload();
  expect(JSON.parse((await stored(page)) ?? "null").ref).toBe(OTHER_REF);
});

test("the attribution script is the first inline script in <head>, before the preset script and the body", async ({
  request,
}) => {
  const response = await request.get("/");
  const html = await response.text();
  const head = html.slice(html.indexOf("<head>"), html.indexOf("</head>"));
  // Next adds its own `async` chunk scripts (with a src) ahead of the layout's
  // head children; the first script with a body, the first that can run
  // synchronously, must be ours.
  const inline = [...head.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)];
  expect(inline.length).toBeGreaterThan(1);
  expect(inline[0][1]).toContain(KEY);
  expect(inline[0][1]).toContain("history.replaceState(history.state");
  expect(head.indexOf(KEY)).toBeLessThan(head.indexOf("linkfolio:preset"));
  expect(html.indexOf(KEY)).toBeLessThan(html.indexOf("<body"));
});

test("the form sends the attributes on the contact and the conversation, never campaign or source, never in the message", async ({
  page,
}) => {
  const bodies = await captureChatwoot(page);
  await page.goto(`/?r=${REF}`);
  await page.waitForLoadState("networkidle");
  const host = new URL(page.url()).host;
  await submitForm(page);

  const attributes = {
    oaisys_ref: REF,
    oaisys_landing: `${host}/`,
    oaisys_first_seen_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
  };
  expect(Object.keys(bodies)).toEqual([CONTACT, CONVERSATION, MESSAGE]);
  expect(bodies[CONTACT]).toMatchObject({
    name: "Maria Papadopoulou",
    email: "maria@example.com",
    custom_attributes: {
      business_name: "Blue Door Rooms",
      business_type: "Accommodation",
      consent_version: CONSENT_VERSION,
      source: "contact.oaisys.gr",
      ...attributes,
    },
  });
  expect(bodies[CONVERSATION]).toEqual({ custom_attributes: attributes });
  const sent = JSON.stringify(bodies);
  expect(sent).not.toContain("oaisys_campaign");
  expect(sent).not.toContain("oaisys_source");
  expect(String(bodies[MESSAGE].content)).not.toContain(REF);
  expect(bodies[MESSAGE]).toEqual({ content: expect.stringContaining("We miss enquiries") });
});

test("a clean link with no ref still loads and submits, with no oaisys_* keys at all", async ({
  page,
}) => {
  const bodies = await captureChatwoot(page);
  await page.goto("/?x=1");
  await page.waitForLoadState("networkidle");
  expect(await stored(page)).toBeNull();
  await submitForm(page);

  expect(Object.keys(bodies)).toEqual([CONTACT, CONVERSATION, MESSAGE]);
  expect(Object.keys(bodies[CONTACT].custom_attributes as object).toSorted()).toEqual([
    "business_name",
    "business_type",
    "consent_version",
    "source",
  ]);
  expect(bodies[CONTACT].custom_attributes).toMatchObject({
    consent_version: CONSENT_VERSION,
    source: "contact.oaisys.gr",
  });
  expect(bodies[CONVERSATION]).toEqual({});
  expect(JSON.stringify(bodies)).not.toContain("oaisys_");
});

test("the consent line carries the new clause, one privacy link, and the v2 version travels", async ({
  page,
}) => {
  const bodies = await captureChatwoot(page);
  await page.goto("/");
  await page.getByRole("button", { name: /Send us a message/ }).click();
  const consent = page.locator(".oc-consent label");
  await expect(consent).toHaveText(
    "I agree that Oaisys may use these details to reply to me, and may record which Oaisys message or page brought me here, as described in the privacy notice.",
  );
  await expect(consent.getByRole("link")).toHaveCount(1);
  await expect(consent.getByRole("link", { name: "privacy notice" })).toHaveAttribute(
    "href",
    "https://oaisys.gr/privacy.html",
  );
  await submitForm(page);
  expect(
    (bodies[CONTACT].custom_attributes as Record<string, unknown>).consent_version,
  ).toBe("2027-01-contact-card-v2");
});

/** Stubs the SDK, recording every call the page makes on `$chatwoot`, in order. */
async function stubSdk(page: Page) {
  await page.route(`${CHATWOOT}/packs/js/sdk.js`, (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `window.chatwootCalls = [];
        window.chatwootSDK = { run() {
          window.$chatwoot = {
            toggle(state) { window.chatwootCalls.push(["toggle", state || "toggle"]); },
            setCustomAttributes(a) { window.chatwootCalls.push(["setCustomAttributes", a]); },
            setConversationCustomAttributes(a) { window.chatwootCalls.push(["setConversationCustomAttributes", a]); },
          };
          window.dispatchEvent(new Event("chatwoot:ready"));
        } };`,
    }),
  );
}

const calls = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as { chatwootCalls: unknown[] }).chatwootCalls);

test("the widget gets the attributes on contact and conversation before it opens", async ({
  page,
}) => {
  await stubSdk(page);
  await page.goto(`/?r=${REF}`);
  await page.waitForLoadState("networkidle");
  const host = new URL(page.url()).host;
  await page.getByRole("button", { name: "Chat with Oaisys" }).click();
  await expect.poll(() => calls(page).catch(() => [])).toHaveLength(3);

  const attributes = {
    oaisys_ref: REF,
    oaisys_landing: `${host}/`,
    oaisys_first_seen_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
  };
  expect(await calls(page)).toEqual([
    ["setCustomAttributes", attributes],
    ["setConversationCustomAttributes", attributes],
    ["toggle", "open"],
  ]);
});

test("with no ref the widget just opens: no attributes are set", async ({ page }) => {
  await stubSdk(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Chat with Oaisys" }).click();
  await expect.poll(() => calls(page).catch(() => [])).toHaveLength(1);
  expect(await calls(page)).toEqual([["toggle", "open"]]);
});

test("an SDK that throws on the setters, or has none, never stops the chat opening", async ({
  page,
}) => {
  await page.route(`${CHATWOOT}/packs/js/sdk.js`, (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `window.opened = false;
        window.chatwootSDK = { run() {
          window.$chatwoot = {
            toggle(state) { window.opened = state; },
            setCustomAttributes() { throw new Error("nope"); },
          };
          window.dispatchEvent(new Event("chatwoot:ready"));
        } };`,
    }),
  );
  await page.goto(`/?r=${REF}`);
  await page.getByRole("button", { name: "Chat with Oaisys" }).click();
  await expect
    .poll(() => page.evaluate(() => (globalThis as unknown as { opened: unknown }).opened))
    .toBe("open");
});
