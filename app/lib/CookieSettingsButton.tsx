"use client";

import React from "react";
import { OPEN_EVENT } from "./consent";

/** The footer control that reopens the cookie banner. */
const CookieSettingsButton: React.FC = () => (
  <button
    type="button"
    className="oc-cookie-settings"
    onClick={() => document.dispatchEvent(new CustomEvent(OPEN_EVENT))}
  >
    Cookie settings
  </button>
);

export default CookieSettingsButton;
