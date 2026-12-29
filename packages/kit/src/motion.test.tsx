// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { LazyMotion, MotionConfig, domMax, m } from "motion/react";
import { type ReactElement } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { usePageArrive } from "./motion.js";

afterEach(cleanup);

/** What the device asks for. Motion makes its query once and hears it change, so the one here stands for the whole file. */
const device = { matches: false, media: "(prefers-reduced-motion)", heard: [] as Array<() => void>, addEventListener: (_: string, f: () => void) => void device.heard.push(f), removeEventListener: () => {} };
vi.stubGlobal("matchMedia", () => device);

function Page(): ReactElement {
  return <m.div data-testid="page" {...usePageArrive()} />;
}

it.each([["never", true, false], ["always", false, false], ["user", true, false], ["user", false, true]] as const)("a page's first frame is low only where motion is wanted (reduced: %s, low: %s)", (reducedMotion, low, asksForLess) => {
  device.matches = asksForLess;
  for (const hear of device.heard) hear();
  const { getByTestId } = render(
    <LazyMotion features={domMax} strict>
      <MotionConfig reducedMotion={reducedMotion}>
        <Page />
      </MotionConfig>
    </LazyMotion>,
  );
  expect(getByTestId("page").style.transform.includes("translateY(8px)")).toBe(low);
});
