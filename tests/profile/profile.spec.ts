import { test, expect } from "@playwright/test";

/**
 * Runs under playwright.profile.config.ts against a build made WITHOUT
 * LINKFOLIO_SHOWCASE — the deployment a fork gets by default. Everything
 * asserted here is the mirror image of tests/landing.spec.ts.
 */

/* Approved by Matthew Philpott on 18 Dec 2026, 10:55 Athens (manifest 6.2):
   the contact page's title, meta description and short intro, verbatim. */
const APPROVED_TITLE = "Contact Oaisys | Your Business, Better.";
const APPROVED_META =
  "Contact Oaisys, consultancy for small businesses in Greece. Book a no-obligation consultation, email, call or message us on WhatsApp.";
const APPROVED_INTRO =
  "Tell us about your business. Book a no-obligation consultation, or email, call or message us on WhatsApp. We start with your problem and tell you honestly if we are not the right fit.";

test("the root is the Oaisys contact card, not the landing page", async ({
  page,
}) => {
  await page.goto("/");

  // The approved metadata reaches the document head and the social tags.
  await expect(page).toHaveTitle(APPROVED_TITLE);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    APPROVED_META,
  );
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    "content",
    APPROVED_TITLE,
  );
  await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
    "content",
    APPROVED_META,
  );

  await expect(page.locator(".oc-tagline")).toHaveText(
    "Your Business, Better.",
  );
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.locator(".oc-intro")).toHaveText(APPROVED_INTRO);

  // The lockup tagline appears once, under the logo; the website row says in
  // plain words what a visitor finds on oaisys.gr, and the retired
  // "Access modern technology" line is gone from the page.
  await expect(page.getByText("Your Business, Better.")).toHaveCount(1);
  await expect(
    page.getByText("See how we help small businesses in Greece."),
  ).toHaveCount(1);
  await expect(page.getByText("Access modern technology")).toHaveCount(0);

  // The template's own card never renders on this deployment.
  await expect(page.locator(".lf-card")).toHaveCount(0);
  await expect(page.locator(".lf-links")).toHaveCount(0);
});

test("the marketing routes render the 404 page", async ({ page }) => {
  for (const path of ["/docs", "/demo"]) {
    await page.goto(path);

    // Statically prerendered pages that threw notFound() stream a 200 with
    // the not-found content — a soft 404. Per Next's not-found docs, the
    // `noindex` robots meta is what keeps these out of search results, so
    // that (not the status code) is the contract asserted here.
    await expect(
      page.getByText("This page does not exist"),
      path,
    ).toBeVisible();
    await expect(
      page.locator('meta[name="robots"][content*="noindex"]').first(),
      path,
    ).toHaveCount(1);
    // The route's own marketing metadata must not sneak an index directive
    // in beside the not-found boundary's noindex.
    await expect(
      page.locator('meta[name="robots"][content*="index, follow"]'),
      path,
    ).toHaveCount(0);
  }
});

test("the sitemap lists only the root", async ({ request }) => {
  const response = await request.get("/sitemap.xml");
  const xml = await response.text();

  expect(response.ok()).toBe(true);
  expect(xml.match(/<loc>/g)).toHaveLength(1);
});

test("the project llms documents are not published", async ({ request }) => {
  for (const path of ["/llms.txt", "/llms-full.txt"]) {
    const response = await request.get(path);

    // The route handlers answer 404 when LINKFOLIO_SHOWCASE is unset, but a
    // static export still writes a file for each route and the host serves it
    // as a 200 — the same soft-404 shape as /docs above. The contract that
    // survives that is the content: the Linkfolio corpus is not there.
    const body = await response.text();

    expect(response.status(), path).toBe(200);
    expect(body.trim(), path).toBe("");
  }
});

test("the 404 page stops advertising the documentation", async ({ page }) => {
  await page.goto("/no-such-page");

  await expect(
    page.getByRole("link", { name: "Read the documentation" }),
  ).toHaveCount(0);
  // The way home survives.
  await expect(
    page.getByRole("link", { name: "Back to the home page" }),
  ).toBeVisible();
});

test("without Chatwoot build variables the card has no chat icon and no form", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Chat with Oaisys" })).toHaveCount(0);
  await expect(page.locator("#oc-chat-note")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Send us a message/ })).toHaveCount(0);
  await expect(page.locator('script[src*="packs/js/sdk.js"]')).toHaveCount(0);
  await expect(page.locator(".oc-socials > *")).toHaveCount(5);
  const labels = await page
    .locator(".oc-socials > a")
    .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  expect(labels).toEqual(["Instagram", "Facebook", "YouTube", "X", "LinkedIn"]);
});
