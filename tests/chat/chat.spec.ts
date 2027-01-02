import { expect, test, type Locator, type Page } from "@playwright/test";

const CHATWOOT = "https://chat-oaisys.oaisys.gr";
const INBOX = `${CHATWOOT}/public/api/v1/inboxes/test-inbox`;

/** The element's box, failing the test (not the types) when it is not on the page. */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("element has no layout box");
  return box;
}

/** Fills the form with valid values and ticks consent. */
async function fillForm(page: Page) {
  await page.getByRole("button", { name: /Send us a message/ }).click();
  await page.getByLabel("Your name").fill("Maria Papadopoulou");
  await page.getByLabel("Email").fill("maria@example.com");
  await page.getByLabel("Business name").fill("Blue Door Rooms");
  await page.getByLabel("Kind of business").selectOption("Accommodation");
  await page.getByLabel("What do you need help with?").fill("We miss enquiries at night.");
  await page.getByRole("checkbox").check();
}

test("the chat icon is a social icon: same size, last in the row, right of X", async ({
  page,
}) => {
  await page.goto("/");
  const labels = await page
    .locator(".oc-socials > *")
    .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  expect(labels).toEqual([
    "Instagram",
    "Facebook",
    "YouTube",
    "X",
    "LinkedIn",
    "Chat with Oaisys",
  ]);

  const x = await boxOf(page.getByRole("link", { name: "X", exact: true }));
  const linkedin = await boxOf(page.getByRole("link", { name: "LinkedIn", exact: true }));
  const chat = await boxOf(page.getByRole("button", { name: "Chat with Oaisys" }));
  for (const icon of [x, linkedin]) {
    expect(chat.width).toBeCloseTo(icon.width, 0);
    expect(chat.height).toBeCloseTo(icon.height, 0);
    expect(chat.y).toBeCloseTo(icon.y, 0);
    expect(chat.x).toBeGreaterThan(icon.x);
  }
  // LinkedIn sits after X, so the chat icon stays last, right of both.
  expect(linkedin.x).toBeGreaterThan(x.x);
});

test("the chat icon has a visible label that gives phone and WhatsApp for when we are away", async ({
  page,
}) => {
  await page.goto("/");
  const note = page.locator("#oc-chat-note");
  await expect(note).toBeVisible();
  await expect(note).toContainText("Live chat: use the speech bubble icon above.");
  await expect(note).toContainText("If we are away");
  await expect(note.getByRole("link", { name: "+30 694 1620276" })).toHaveAttribute(
    "href",
    "tel:+306941620276",
  );
  const whatsapp = note.getByRole("link", { name: "message us on WhatsApp" });
  await expect(whatsapp).toHaveAttribute("href", "https://wa.me/306941620276");
  await expect(whatsapp).toHaveAttribute("rel", "noopener noreferrer");
});

test("the chat note belongs to the icon and sits under the social row, inside the screen", async ({
  page,
}) => {
  await page.goto("/");
  const note = page.locator("#oc-chat-note");
  // The button points at the note, and its name is unchanged.
  const chat = page.getByRole("button", { name: "Chat with Oaisys" });
  await expect(chat).toHaveAttribute("aria-describedby", "oc-chat-note");
  const row = await boxOf(page.locator(".oc-socials"));
  const text = await boxOf(note);
  expect(text.y).toBeGreaterThanOrEqual(row.y + row.height);
  const viewport = page.viewportSize();
  if (viewport) expect(text.x + text.width).toBeLessThanOrEqual(viewport.width);
});

test("the LinkedIn icon opens Matthew's personal profile like the other social links", async ({
  page,
}) => {
  await page.goto("/");
  const link = page.getByRole("link", { name: "LinkedIn", exact: true });
  await expect(link).toHaveAttribute(
    "href",
    "https://www.linkedin.com/in/philpottmatthew",
  );
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await expect(link).toHaveClass(/oc-social/);
});

/* 360 and 390 are the required phone widths; 350, 373 and 374 sit on and around
   the gap breakpoint (374px), where the circles used to shrink into ovals. */
for (const width of [350, 360, 373, 374, 390]) {
  test(`the six-icon social row is round, on one line and in bounds at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    const icons = page.locator(".oc-socials > *");
    await expect(icons).toHaveCount(6);
    // Every circle keeps its 42x42 size: width equals height (round, not oval).
    const sizes = await icons.evaluateAll((els) =>
      els.map((el) => {
        const b = el.getBoundingClientRect();
        return [b.width, b.height];
      }),
    );
    for (const [w, h] of sizes) {
      expect(w).toBeCloseTo(h, 1);
      expect(w).toBeCloseTo(42, 1);
    }
    const tops = await icons.evaluateAll((els) =>
      els.map((el) => Math.round(el.getBoundingClientRect().top)),
    );
    expect(new Set(tops).size).toBe(1);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    const last = await boxOf(icons.last());
    expect(last.x + last.width).toBeLessThanOrEqual(width);
  });
}

test("nothing is fetched from Chatwoot until the icon is clicked, then the SDK runs with no floating bubble", async ({
  page,
}) => {
  const requested: string[] = [];
  await page.route(`${CHATWOOT}/**`, async (route) => {
    requested.push(route.request().url());
    await route.fulfill({
      contentType: "application/javascript",
      body: `window.chatwootSDK = { run(options) {
        window.chatwootRunOptions = options;
        window.$chatwoot = { toggle(state) { window.chatwootToggleCall = state || "toggle"; } };
        window.dispatchEvent(new Event("chatwoot:ready"));
      } };`,
    });
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect(requested).toEqual([]);

  await page.getByRole("button", { name: "Chat with Oaisys" }).click();
  await expect.poll(() => requested).toEqual([`${CHATWOOT}/packs/js/sdk.js`]);
  await expect
    .poll(() => page.evaluate(() => (globalThis as { chatwootToggleCall?: string }).chatwootToggleCall))
    .toBe("open");
  const state = await page.evaluate(() => ({
    run: (globalThis as { chatwootRunOptions?: unknown }).chatwootRunOptions,
    settings: (globalThis as { chatwootSettings?: { hideMessageBubble?: boolean } }).chatwootSettings,
  }));
  expect(state.run).toEqual({ websiteToken: "test-token", baseUrl: CHATWOOT });
  expect(state.settings?.hideMessageBubble).toBe(true);
});

test("the form has its fields, a privacy-linked consent box and a hidden honeypot", async ({
  page,
}) => {
  await page.goto("/");
  const toggle = page.getByRole("button", { name: /Send us a message/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");

  for (const label of [
    "Your name",
    "Email",
    "Business name",
    "Kind of business",
    "What do you need help with?",
  ]) {
    await expect(page.getByLabel(label)).toBeVisible();
  }
  await expect(page.getByRole("link", { name: "privacy notice" })).toHaveAttribute(
    "href",
    "https://oaisys.gr/privacy.html",
  );
  const honeypot = page.locator('input[name="website"]');
  await expect(honeypot).toHaveCount(1);
  await expect(honeypot).toHaveAttribute("tabindex", "-1");
  expect(await honeypot.evaluate((el) => el.closest(".oc-hp")?.getAttribute("aria-hidden"))).toBe("true");
});

test("an empty submit shows errors and sends nothing", async ({ page }) => {
  let posts = 0;
  await page.route(`${INBOX}/**`, (route) => {
    posts += 1;
    return route.abort();
  });
  await page.goto("/");
  await page.getByRole("button", { name: /Send us a message/ }).click();
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Please enter your name.")).toBeVisible();
  await expect(page.getByText("Please tick the box to agree to be contacted.")).toBeVisible();
  expect(posts).toBe(0);
});

test("a valid submit creates the contact, conversation and first message", async ({
  page,
}) => {
  const bodies: Record<string, unknown> = {};
  await page.route(`${INBOX}/**`, async (route) => {
    const url = route.request().url().replace(INBOX, "");
    bodies[url] = route.request().postDataJSON();
    let reply = {};
    if (url === "/contacts") reply = { source_id: "src-1" };
    else if (url.endsWith("/conversations")) reply = { id: 42 };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(reply) });
  });
  await page.goto("/");
  await fillForm(page);
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Thank you.")).toBeVisible();

  expect(Object.keys(bodies)).toEqual([
    "/contacts",
    "/contacts/src-1/conversations",
    "/contacts/src-1/conversations/42/messages",
  ]);
  expect(bodies["/contacts"]).toMatchObject({
    name: "Maria Papadopoulou",
    email: "maria@example.com",
    custom_attributes: { business_name: "Blue Door Rooms", business_type: "Accommodation" },
  });
  expect(
    (bodies["/contacts/src-1/conversations/42/messages"] as { content: string }).content,
  ).toContain("We miss enquiries at night.");
});

test("a failed send says so and offers a clickable email link", async ({ page }) => {
  await page.route(`${INBOX}/**`, (route) => route.fulfill({ status: 500, body: "{}" }));
  await page.goto("/");
  await fillForm(page);
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("We could not send your message.")).toBeVisible();
  await expect(
    page.locator(".oc-status").getByRole("link", { name: "info@oaisys.gr" }),
  ).toHaveAttribute("href", /^mailto:info@oaisys\.gr/);
});

test("a filled honeypot looks like success but sends nothing", async ({ page }) => {
  let posts = 0;
  await page.route(`${INBOX}/**`, (route) => {
    posts += 1;
    return route.abort();
  });
  await page.goto("/");
  await fillForm(page);
  await page.locator('input[name="website"]').evaluate((el: HTMLInputElement) => {
    el.value = "https://spam.example";
  });
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Thank you.")).toBeVisible();
  expect(posts).toBe(0);
});
