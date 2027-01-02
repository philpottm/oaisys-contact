import { expect, test } from "@playwright/test";

/**
 * The showcase build is Linkfolio's own marketing site, not the Oaisys card:
 * it carries no cookie banner, no GA4 snippet and no Oaisys measurement ID.
 */
test("the showcase build has no cookie banner and no GA4", async ({
  page,
  request,
}) => {
  const response = await request.get("/");
  const html = await response.text();
  expect(html).not.toContain("G-W480F2H2Z1");
  expect(html).not.toContain("consent-banner");
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Cookie choice" })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("button", { name: "Cookie settings" }),
  ).toHaveCount(0);
});
