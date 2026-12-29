// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { LazyMotion, MotionConfig, domMax, m } from "motion/react";
import { type ReactElement } from "react";
import { afterEach, expect, it } from "vitest";

import { usePageArrive } from "./motion.js";

afterEach(cleanup);

function Page(): ReactElement {
  return <m.div data-testid="page" {...usePageArrive()} />;
}

it.each([["never", true], ["always", false]] as const)("a page's first frame is low only where motion is wanted (reduced: %s)", (reducedMotion, low) => {
  const { getByTestId } = render(
    <LazyMotion features={domMax} strict>
      <MotionConfig reducedMotion={reducedMotion}>
        <Page />
      </MotionConfig>
    </LazyMotion>,
  );
  expect(getByTestId("page").style.transform.includes("translateY(8px)")).toBe(low);
});
