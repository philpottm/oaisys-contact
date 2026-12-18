# Oaisys — contact page

Link-in-bio page for Oaisys, handed out on business cards. Built on
[Linkfolio](https://github.com/heristop/linkfolio) (MIT), statically exported
and served from GitHub Pages at https://contact.oaisys.gr (public/CNAME).

## Pages

- `/` — Oaisys profile: book a meeting, website, email, phone, Instagram,
  Facebook, YouTube, X, Google Maps and a downloadable vCard.
- `/oaisys.vcf` — the vCard the "Save contact" card links to.
- `/catalogues.html` — unlinked, noindexed working copy of the HELEXPO fair
  catalogues (own use at the fair; not part of the public page).

## Deploy

Push to `main` — the `deploy.yml` workflow builds the static export and
publishes it to GitHub Pages. The site URL lives in two places that must stay
in sync: `NEXT_APP_URL` in `.github/workflows/deploy.yml` and `siteUrl` in
`config/user.config.ts` (also the vCard link in the same file).

## Upstream template (Linkfolio)

Everything below describes [Linkfolio](https://github.com/heristop/linkfolio),
the MIT template this page is built from — not the Oaisys contact page. The
blocks are generated from `app/lib/projectContent.ts` by `pnpm gen:readme`;
`tests/unit/readme-sync.spec.ts` fails if they drift.

### Why self-host instead of using Linktree?

<!-- generated:comparison -->

|                       | Linkfolio                | Linktree                                      | LinkStack                               | Bio.link                               |
| --------------------- | ------------------------ | --------------------------------------------- | --------------------------------------- | -------------------------------------- |
| Cost                  | Free, MIT licensed       | Free tier; paid from €4.50/mo billed annually | Free and open source; hosted from $1/mo | One plan at $7.49/mo, 7-day free trial |
| Account required      | None                     | Yes, a Linktree account                       | Yes, an account on the instance         | Yes, a Bio Link account                |
| Open source           | Yes, MIT                 | —                                             | Yes, AGPL-3.0                           | —                                      |
| Your own domain       | Yes, you deploy it       | No, pages live at linktr.ee/username          | Yes, self-hosted or on the $5/mo plan   | Yes, on the paid plan                  |
| Where your data lives | Your infrastructure      | —                                             | Your own web server when self-hosted    | —                                      |
| Built with            | Next.js and Tailwind CSS | —                                             | PHP and Laravel                         | —                                      |

<!-- /generated:comparison -->

<!-- generated:sources -->

"—" means the vendor does not publish that information. Competitor details checked 2026-08-17.

- Linktree: https://linktr.ee/s/pricing
- Linktree: https://linktr.ee/help/en/articles/6571689-can-i-change-the-linktree-url-to-a-custom-domain
- LinkStack: https://linkstack.org/
- LinkStack: https://github.com/LinkStackOrg/LinkStack
- Bio.link: https://bio.link/

<!-- /generated:sources -->

### Frequently asked questions

<!-- generated:faq -->

### Is Linkfolio free?

Yes. Linkfolio is open source under the MIT licence. You host it yourself, so there is no subscription and no usage limit.

### How is it different from Linktree?

Linkfolio runs on your own domain and infrastructure. You have full access to the source, can inject your own React components, and no third party sits between you and your visitors.

### Do I need to know Next.js to use it?

No. You can deploy the template to Vercel in one click and personalise it by editing a single configuration file. Knowing Next.js helps if you want to customise components.

### Can I add it to an existing Next.js project?

Yes. Install the linkfolio package and render the LinkFolio component with your own config object.

### Can I use Google Analytics with Linkfolio?

Yes, and it is not the only option. Set analytics: { provider: "ga", id: "G-…" } in your config and Linkfolio loads the tag and reports which link each visitor clicked. Google Tag Manager, Plausible and Umami ship as built-in providers too, you can register your own, and every link card emits a linkfolio:analytics DOM event you can listen to without configuring any provider at all.

<!-- /generated:faq -->

## Live chat and contact form (contact.oaisys.gr)

The Oaisys card has two optional pieces that land in the house Chatwoot
(`chat-oaisys.oaisys.gr`): a round chat icon at the end of the social row
(right of X, same size and style, no floating bubble; the Chatwoot SDK loads
only on the first click) and a "Send us a message" row that opens a short form
(name, email, business name, kind of business, message, a consent box linking
the privacy notice, a hidden honeypot and a 30 second rate limit). A failed
send shows a clickable `info@oaisys.gr` link.

Both are off unless the build has these repository **Actions variables**
(Settings, Secrets and variables, Actions, Variables). They are public
identifiers, not secrets, and nothing is hard-coded:

| Variable | Value | Turns on |
| --- | --- | --- |
| `CHATWOOT_WEBSITE_TOKEN` | Website inbox token (Chatwoot, Website inbox, Settings, Script) | the chat icon |
| `CHATWOOT_INBOX_IDENTIFIER` | API inbox identifier (Chatwoot, API inbox, Configuration) | the contact form |
| `CHATWOOT_BASE_URL` | optional, defaults to `https://chat-oaisys.oaisys.gr` | |

In Chatwoot, add `https://contact.oaisys.gr` to the Website inbox's Allowed
Domains, and make sure the API inbox has agents. Tests: `npm run test:chat`
(a build with placeholder values; Chatwoot is never contacted) and the
default-build check in `tests/profile/profile.spec.ts`.

### Invisible lead attribution

A link in an Oaisys message can carry a short opaque campaign code,
`https://contact.oaisys.gr/?r=<code>` (or `#r=<code>`). It is not a UTM
parameter and not personal data. Spec:
[GuestPilotAI/oaisys PR #3328](https://github.com/GuestPilotAI/oaisys/pull/3328),
`docs/specs/invisible-lead-attribution-2026-12-17.md`.

- **Capture.** `app/lib/attribution.ts` holds a small boot script (about 600
  bytes, synchronous, no dependencies) injected by `app/layout.tsx` as the first
  inline `<script>` in `<head>` (Next adds its own `async` chunk scripts ahead
  of it; none of them reads the URL). It reads `r` from the query, else `#r=`
  from the fragment, accepts only `^[A-Za-z0-9_-]{16,64}$` and discards
  anything else (wrong shape, oversize, repeated `r`). It then removes `r` and
  `#r=` from the address bar with `history.replaceState` (never `pushState`,
  so Back is not trapped), leaving every other parameter and the fragment as
  they were.
- **Storage.** `{ref, first_seen_at, landing}` under one `sessionStorage` key,
  `oaisys:attribution`: scoped to the tab, gone when it closes. No cookie, no
  `localStorage`, no network request. A newer valid code replaces the stored
  one; a URL with no code never erases it; a record older than 7 days is
  ignored on read. Blocked storage means no attribution and no error.
- **Chatwoot.** The browser writes only `oaisys_ref`, `oaisys_landing` (host
  plus path, at most 256 characters) and `oaisys_first_seen_at`
  (`YYYY-MM-DDTHH:MM:SSZ`): on the contact and, with the form, on the
  conversation too (`custom_attributes` on conversation create). In the chat
  widget they are set with `$chatwoot.setCustomAttributes` and
  `setConversationCustomAttributes` before it opens (best effort: the form is
  the reliable path, and a missing attribute never blocks a message). The code
  is never put in the visible message text. `oaisys_campaign` and
  `oaisys_source` are **never** sent from the browser; the CRM receiver writes
  them from its server-side registry. With no valid code nothing is sent at
  all: no attribute means "unknown", never a default such as "website".
- **Consent.** The form's consent line reads "I agree that Oaisys may use
  these details to reply to me, and may record which Oaisys message or page
  brought me here, as described in the privacy notice." and
  `consent_version` is `2027-01-contact-card-v2`. Bump it whenever that
  wording changes.
- **In Chatwoot (attended).** Define the five `oaisys_*` contact and
  conversation custom attributes, and confirm on a staging inbox that
  attributes set through the widget land on the conversation (spec E1).

Tests: `tests/unit/attribution.spec.ts` (vitest: the script, the validator and
the 7-day expiry) and `tests/chat/attribution.spec.ts` (Playwright, via
`npm run test:chat`).
