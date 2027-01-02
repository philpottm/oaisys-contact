import type { Metadata, Viewport } from "next";
import React from "react";
import { Manrope } from "next/font/google";
import "@/assets/globals.css";
import { Analytics, ThemeProvider } from "@/index";
import { buildMetadata } from "@/seo";
import { appUrl, isShowcase } from "./lib/siteMeta";
import ConsentBanner from "./lib/ConsentBanner";
import { GA4_SNIPPET } from "./lib/consent";
import { ThemePresetProvider } from "./lib/ThemePresetProvider";
import { ATTRIBUTION_BOOT_SCRIPT } from "./lib/attribution";
import { PRESET_BOOT_SCRIPT } from "./lib/themePreset";
import userConfig from "../config/user.config";

// Brand Kit 2 typeface. The contact card styles the body at 500, tags and
// buttons at 600 and headings at 700, so those are the weights fetched.
const font = Manrope({
  weight: ["500", "600", "700"],
  variable: "--font-manrope",
  subsets: ["latin"],
  display: "swap",
});

// The Pages subpath, derived from the deployment origin so it cannot drift
// from next.config.js basePath. Empty (root) when no origin is set — local
// development and the template's own deploy both serve from the root.
const basePath = appUrl ? new URL(appUrl).pathname.replace(/\/$/, "") : "";

const baseMetadata = buildMetadata(userConfig, { siteUrl: appUrl });

export const metadata: Metadata = {
  ...baseMetadata,
  manifest: `${basePath}/manifest.json`,
  other: {
    ...baseMetadata.other,
    "msapplication-TileColor": userConfig.themeColor ?? "#1868A0",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    {
      media: "(prefers-color-scheme: light)",
      color: userConfig.themeColor ?? "#1868A0",
    },
    // Mirrors --color-background-start under .dark, so the browser chrome
    // matches the page rather than sitting against it. Measured from the
    // rendered page: oklch(0.165 0.006 220). Update alongside the .dark block
    // in globals.css.
    { media: "(prefers-color-scheme: dark)", color: "#0c0f10" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang={userConfig.lang ?? "en"} suppressHydrationWarning>
      <head>
        {/* Lead attribution: must stay the FIRST script in <head>, so the
            campaign code is stored and gone from the address bar before any
            other script (or the analytics component) can read the URL. */}
        <script dangerouslySetInnerHTML={{ __html: ATTRIBUTION_BOOT_SCRIPT }} />
        {/* GA4 with Consent Mode v2 defaults all denied. It only queues
            commands: there is no gtag.js tag here, consent.ts adds it after
            Accept, so nothing reaches Google before a choice or after Reject.
            It reads no URL, and runs after the boot script above anyway.
            Not part of the showcase (Linkfolio's own site) build. */}
        {!isShowcase && (
          <script dangerouslySetInnerHTML={{ __html: GA4_SNIPPET }} />
        )}
        <meta name="format-detection" content="telephone=no" />
        <link
          rel="mask-icon"
          href={`${basePath}/safari-pinned-tab.svg`}
          color={userConfig.themeColor ?? "#1868A0"}
        />

        {/* Before the stylesheet's defaults get a chance to paint. */}
        <script dangerouslySetInnerHTML={{ __html: PRESET_BOOT_SCRIPT }} />
      </head>

      <body className={`${font.className} ${font.variable}`}>
        {/* First in <body>, so it is first in the tab and reading order. */}
        {!isShowcase && <ConsentBanner />}
        <ThemeProvider>
          <ThemePresetProvider>{children}</ThemePresetProvider>
        </ThemeProvider>
        <Analytics config={userConfig.analytics} />
      </body>
    </html>
  );
}
