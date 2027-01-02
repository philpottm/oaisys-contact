import { expect, test } from "@playwright/test";

/**
 * Runs under playwright.profile.config.ts: the default build (no Chatwoot
 * variables, so no contact form). The banner, the GA4 snippet and the
 * footer control belong to the card itself; the full behaviour is covered by
 * tests/chat/consent.spec.ts.
 */
test("the default build asks for a cookie choice and holds GA4 back", async ({
  page,
}) => {
  const external: string[] = [];
  page.on("request", (req) => {
    if (!req.url().startsWith("http://127.0.0.1")) external.push(req.url());
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");

  await expect(
    page.getByRole("region", { name: "Cookie choice" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Accept" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reject" })).toBeVisible();
  await expect(
    page
      .locator("footer.oc-footer")
      .getByRole("button", { name: "Cookie settings" }),
  ).toBeVisible();
  expect(external).toEqual([]);
  expect(await page.context().cookies()).toEqual([]);
  expect(await page.locator('script[src*="googletagmanager"]').count()).toBe(0);
});

test("the static HTML has the GA4 defaults after the attribution script and no gtag.js tag", async ({
  request,
}) => {
  const response = await request.get("/");
  const html = await response.text();
  expect(html).not.toContain("googletagmanager.com");
  expect(html).not.toMatch(/<script[^>]+gtag/);
  const head = html.slice(html.indexOf("<head>"), html.indexOf("</head>"));
  const inline = [
    ...head.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g),
  ];
  // First inline script stays the attribution boot script; the snippet follows it.
  expect(inline[0][1]).toContain("oaisys:attribution");
  expect(inline[1][1]).toContain('gtag("consent","default"');
  expect(inline[1][1]).toContain('gtag("config","G-W480F2H2Z1")');
  expect(inline[1][1]).toContain('analytics_storage:"denied"');
  expect(inline[1][1]).toContain('ad_storage:"denied"');
  expect(inline[1][1]).toContain('ad_user_data:"denied"');
  expect(inline[1][1]).toContain('ad_personalization:"denied"');
});

test("the attribution code is stripped before anything else can read the URL: no r= reaches the page", async ({
  page,
}) => {
  await page.goto("/?r=abcdefghjkmnpqrs&utm_source=card");
  await page.waitForLoadState("networkidle");
  expect(new URL(page.url()).search).toBe("?utm_source=card");
});
