import { readFileSync } from "node:fs";
import { test, expect } from "vitest";
import userConfig from "../../config/user.config";
import defaultConfig from "../../src/default.config";

// Current Oaisys positioning (oaisys.gr leave-behind v11 copy, 12 Nov 2026): the retired
// "AI booking assistant for Greek tourism operators" line, "operators" and "AI" do not
// appear in the page metadata, structured data or the contact cards.
const RETIRED = [
  /booking assistant/i,
  /\boperators?\b/i,
  /\bAI\b/,
  /GuestPilot/i,
  /OaiSYS|OaiSys/,
];

/* The homepage one-liner on oaisys.gr, verbatim. It is the site link's
   structured-data subtitle, not the lockup tagline: the tagline already sits
   under the logo, so it appears only there. */
const ONE_LINER =
  "Access modern technology to solve the problems costing you time and bookings.";
/* The same line with the approved problem line (manifest 4.1, Matthew,
   18 Dec 2026): the contact card's visible "Visit oaisys.gr" row says
   "time and money". */
const SITE_LINK_LINE =
  "Access modern technology to solve the problems costing you time and money.";
const TAGLINE = "Your Business, Better.";

/* Approved by Matthew Philpott on 18 Dec 2026, 10:55 Athens (manifest 6.2):
   the contact page's title, meta description and short intro, verbatim. */
const APPROVED_TITLE = "Contact Oaisys | Your Business, Better.";
const APPROVED_META =
  "Contact Oaisys, consultancy for small businesses in Greece. Book a no-obligation consultation, email, call or message us on WhatsApp.";
const APPROVED_INTRO =
  "Tell us about your business. Book a no-obligation consultation, or email, call or message us on WhatsApp. We start with your problem and tell you honestly if we are not the right fit.";

test("metadata carries the current positioning and brand string", () => {
  expect(userConfig.metaTitle).toBe(APPROVED_TITLE);
  expect(userConfig.metaDescription).toBe(APPROVED_META);
  const text = JSON.stringify(userConfig);
  for (const pattern of RETIRED) expect(text).not.toMatch(pattern);
});

test("the oaisys.gr card describes the site with its homepage one-liner", () => {
  const website = userConfig.socialNetworks?.find(
    (link) => link.url === "https://oaisys.gr",
  );
  expect(website?.description).toBe(ONE_LINER);
});

test("the contact cards no longer use the retired line", () => {
  const page = readFileSync("app/lib/OaisysContact.tsx", "utf8");
  for (const pattern of [/booking assistant/i, /tourism operators/i]) {
    expect(page).not.toMatch(pattern);
  }
  expect(page).toContain(SITE_LINK_LINE);
  expect(page).not.toContain(ONE_LINER);
  expect(page).toContain(APPROVED_INTRO);
});

test("the tagline is not duplicated below the logo", () => {
  const page = readFileSync("app/lib/OaisysContact.tsx", "utf8");
  expect(page.split(TAGLINE)).toHaveLength(2);
});

/* 19 Dec 2026 (Matthew): every LinkedIn link points at his personal profile,
   never the company page. */
const PERSONAL_LINKEDIN = "https://www.linkedin.com/in/philpottmatthew";

test("LinkedIn links only to Matthew's personal profile", () => {
  for (const file of [
    "config/user.config.ts",
    "app/lib/OaisysContact.tsx",
    "src/default.config.ts",
  ]) {
    expect(readFileSync(file, "utf8")).not.toMatch(/linkedin\.com\/company/i);
  }
  const linkedin = defaultConfig.socialNetworks?.filter(
    (entry) => entry.title === "LinkedIn",
  );
  expect(linkedin?.length).toBeGreaterThan(0);
  for (const entry of linkedin ?? []) expect(entry.url).toBe(PERSONAL_LINKEDIN);
  // The Portfolio tile reuses the LinkedIn icon but is not a LinkedIn link.
  const portfolio = defaultConfig.socialNetworks?.find(
    (entry) => entry.title === "Portfolio",
  );
  expect(portfolio?.url).not.toMatch(/linkedin\.com/i);
});

test("the contact page's LinkedIn icon links to the personal profile, after X", () => {
  const page = readFileSync("app/lib/OaisysContact.tsx", "utf8");
  // Every LinkedIn URL on the contact page is the personal one.
  const urls = page.match(/https?:\/\/[^"'`\s]*linkedin\.com[^"'`\s]*/gi) ?? [];
  expect(urls).toEqual([PERSONAL_LINKEDIN]);
  // The row entry: LinkedIn label and icon, directly after X (chat icon stays last).
  const row = page.slice(page.indexOf("const socials"), page.indexOf("const linkProps"));
  const labels = [...row.matchAll(/label:\s*"([^"]+)"/g)].map((m) => m[1]);
  expect(labels).toEqual(["Instagram", "Facebook", "YouTube", "X", "LinkedIn"]);
  expect(row).toMatch(
    new RegExp(
      `href:\\s*"${PERSONAL_LINKEDIN.replaceAll(".", "\\.")}",\\s*icon:\\s*"linkedin",\\s*label:\\s*"LinkedIn"`,
    ),
  );
});

/* 29 Dec 2026 (mystery shop, 24 Dec): the booking buttons on oaisys.gr land
   here, so the page must offer the Digital Presence Check, keep "Book a
   meeting", and put phone and WhatsApp ahead of the social links. */
const CHECK_URL = "https://oaisys.gr/digital-presence-check/";

test("the contact page offers the Digital Presence Check beside Book a meeting", () => {
  const page = readFileSync("app/lib/OaisysContact.tsx", "utf8");
  expect(page).toContain("Ask for your Digital Presence Check");
  expect(page).toContain(`const CHECK_URL = "${CHECK_URL}"`);
  expect(page).toContain("Book a meeting");
  expect(page).toContain('href="https://book.oaisys.gr/"');
  // Book first, the Check second, both ahead of the contact tiles.
  expect(page.indexOf("Book a meeting")).toBeLessThan(
    page.indexOf("Ask for your Digital Presence Check"),
  );
  expect(page.indexOf("Ask for your Digital Presence Check")).toBeLessThan(
    page.indexOf('<div className="oc-grid">'),
  );
  const link = userConfig.socialNetworks?.find((l) => l.url === CHECK_URL);
  expect(link?.title).toBe("Ask for your Digital Presence Check");
});

test("phone and WhatsApp come first among the tiles and before the socials", () => {
  const page = readFileSync("app/lib/OaisysContact.tsx", "utf8");
  const tiles = page.slice(
    page.indexOf("const contactActions"),
    page.indexOf("const moreActions"),
  );
  const titles = [...tiles.matchAll(/title:\s*"([^"]+)"/g)].map((m) => m[1]);
  expect(titles).toEqual(["Call us", "WhatsApp", "Email us", "Find us"]);
  expect(page.indexOf("contactActions.map")).toBeLessThan(
    page.indexOf("socials.map"),
  );
});

test("new Check copy keeps the copy rules", () => {
  const page = readFileSync("app/lib/OaisysContact.tsx", "utf8");
  const block = page.slice(
    page.indexOf("const CHECK_URL"),
    page.indexOf("const MAPS_URL"),
  ) + page.slice(page.indexOf('className="oc-primary oc-check"'), page.indexOf('<div className="oc-grid">'));
  expect(block).not.toMatch(/free|€|\$|guarantee|[–—]/i);
});
