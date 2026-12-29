import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { domMax, LazyMotion, MotionConfig } from "motion/react";

import { startTopStrip } from "@kos/kit";

import { App } from "./App.js";
import { AudienceWindow } from "./AudienceWindow.js";
import { audienceRoute } from "./presentlink.js";
import { clearBoot, TokenGate } from "./TokenGate.js";
import { applyDensity, applyTheme, followOtherTabs, readDensity, readTheme } from "./theme.js";
import { keepOneEntry, startHistory, watchStepKeys } from "./navhistory.js";
import { keepScroll } from "./scrollmemory.js";
import { takeEdges, watchKeyboard, watchZoom } from "./touch.js";
import { isIosApp, startServiceWorker, watchInstallPrompt } from "./pwa.js";
import { startScreenRecorderQuietly } from "./settings/screenrecorder.js";
// The kit's pieces first, so the dashboard's own sheet says where a piece differs in its place; KaTeX's for typeset maths.
import "@kos/kit/kit.css";
import "@kos/kit/scrollbars.css";
import "katex/dist/katex.min.css";
import "./styles.css";
import "./touch.css";

// Before the first paint, so a light-theme owner never sees a dark flash.
applyTheme(readTheme());
applyDensity(readDensity());
followOtherTabs();
// A phone's status bar in the colour of whatever covers the window's top.
startTopStrip();
// A field typed into on a phone stays above the keyboard on screen.
watchKeyboard();
watchZoom();
// On an iPhone's Home Screen a swipe from either edge has nowhere to slide the page to: one history entry, KOS's own beside it. The left edge is taken only while the browser holds another all the same.
if (isIosApp()) takeEdges(keepOneEntry().more);
// What the screen measures, and what last changed of it on which page, for Settings, System, Screen: a hidden probe and a few listeners, no scroll heard, and never in the way of the app starting.
startScreenRecorderQuietly();
// Each entry stamped with its place, so Back and Forward are told from a link; then the keys and buttons that step.
startHistory();
watchStepKeys();
// Back to a page lands where you were on it, though it reads its data again.
keepScroll();
// Installable on a phone: the service worker, and Chrome's install prompt held for Settings (docs/pwa.md).
startServiceWorker();
watchInstallPrompt();

// A deck's audience window is the dashboard's own page, drawn alone: no shell, no nav, the slide.
const audience = audienceRoute(window.location.hash);
// Framed by another page, the dashboard draws nothing to press: the server's frame-ancestors is the guard, this the fallback.
const framed = window.top !== window.self;
const root = document.getElementById("root");
if (framed && root) {
  // No gate mounts here to take the loading bars away: they would lie over this line for good.
  clearBoot();
  root.textContent = "KOS does not open inside another page.";
}
else if (root) {
  createRoot(root).render(
    <StrictMode>
      {/*
        LazyMotion + domMax loads the DOM animation AND layout features, so
        shared-layout moves (layoutId) animate: the active-chat bar glides from
        one row to the next instead of snapping. `strict` makes an accidental
        `motion.*` import fail loudly instead of silently pulling the rest in.

        reducedMotion="user" honours the OS setting everywhere at once: motion
        keeps opacity changes and drops transforms, so nothing lurches for
        someone who asked for less movement.
      */}
      <LazyMotion features={domMax} strict>
        <MotionConfig reducedMotion="user">
          <TokenGate>{audience ? <AudienceWindow {...audience} /> : <App />}</TokenGate>
        </MotionConfig>
      </LazyMotion>
    </StrictMode>,
  );
}
