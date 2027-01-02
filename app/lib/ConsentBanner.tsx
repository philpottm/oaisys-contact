"use client";

import React, {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import "./consent.css";
import {
  bannerServerSnapshot,
  bannerSnapshot,
  grantAnalytics,
  LEAD_EVENT,
  OPEN_EVENT,
  readStoredChoice,
  saveChoice,
  sendLead,
  setBanner,
  subscribeBanner,
  withdrawAnalytics,
  type Choice,
} from "./consent";

const PRIVACY_URL = "https://oaisys.gr/privacy.html";
const TEXT = {
  region: "Cookie choice",
  message:
    "We would like to use analytics cookies (Google Analytics) to see how visitors use this site. Nothing is set unless you accept, and you can change your mind at any time with Cookie settings in the footer.",
  privacy: "Privacy policy",
  accept: "Accept",
  reject: "Reject",
  close: "Close",
  saved: "Your cookie choice has been saved.",
};

/**
 * The cookie banner. Rendered first in <body>, hidden until the page knows
 * there is no valid stored choice (or the footer's "Cookie settings" reopens
 * it). Accept and Reject are the same button class, side by side; nothing is
 * pre-ticked and focus is never trapped. The choice is kept by lib/consent.ts
 * (a cookie shared with oaisys.gr), which also holds gtag.js back until Accept.
 *
 * It also listens for the contact form's success event, so generate_lead is
 * sent only while analytics are accepted.
 */
const ConsentBanner: React.FC = () => {
  const { open, reopened } = useSyncExternalStore(
    subscribeBanner,
    bannerSnapshot,
    bannerServerSnapshot,
  );
  const [saved, setSaved] = useState("");
  const bannerRef = useRef<HTMLElement>(null);
  const acceptRef = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const choice = readStoredChoice();
    if (choice === "accepted") grantAnalytics();
    else if (!choice) setBanner(true);

    const onOpen = () => {
      const active = document.activeElement;
      returnTo.current = active instanceof HTMLElement ? active : null;
      setBanner(true, true);
    };
    document.addEventListener(OPEN_EVENT, onOpen);
    document.addEventListener(LEAD_EVENT, sendLead);
    return () => {
      document.removeEventListener(OPEN_EVENT, onOpen);
      document.removeEventListener(LEAD_EVENT, sendLead);
    };
  }, []);

  // While open the page keeps room for the banner below the footer.
  useEffect(() => {
    if (!open) return;
    const measure = () =>
      document.documentElement.style.setProperty(
        "--consent-h",
        `${bannerRef.current?.offsetHeight ?? 0}px`,
      );
    document.body.classList.add("consent-open");
    measure();
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("resize", measure);
      document.body.classList.remove("consent-open");
      document.documentElement.style.removeProperty("--consent-h");
    };
  }, [open]);

  // Reopened: Escape closes it, and focus starts on Accept.
  useEffect(() => {
    if (!open || !reopened) return;
    acceptRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setBanner(false);
      returnTo.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, reopened]);

  const close = () => {
    setBanner(false);
    returnTo.current?.focus();
  };

  const choose = (choice: Choice) => {
    saveChoice(choice);
    if (choice === "accepted") grantAnalytics();
    else withdrawAnalytics();
    setSaved(TEXT.saved);
    close();
  };

  return (
    <>
      <section
        ref={bannerRef}
        id="consent-banner"
        className="oc-consent-banner"
        aria-label={TEXT.region}
        hidden={!open}
      >
        <p className="oc-consent-text">
          {TEXT.message}{" "}
          <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">
            {TEXT.privacy}
          </a>
        </p>
        <div className="oc-consent-actions">
          <button
            ref={acceptRef}
            type="button"
            className="oc-consent-btn"
            onClick={() => choose("accepted")}
          >
            {TEXT.accept}
          </button>
          <button
            type="button"
            className="oc-consent-btn"
            onClick={() => choose("rejected")}
          >
            {TEXT.reject}
          </button>
        </div>
        {reopened && (
          <button type="button" className="oc-consent-close" onClick={close}>
            {TEXT.close}
          </button>
        )}
      </section>
      <output className="oc-consent-status">{saved}</output>
    </>
  );
};

export default ConsentBanner;
