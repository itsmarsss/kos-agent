// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { HISTORY_GUARD, RTC_GUARD } from "@kos/shared";
import { afterEach, describe, expect, it } from "vitest";

import { CustomHtml } from "./CustomHtml.js";

afterEach(cleanup);

describe("a widget's markup frame", () => {
  it("keeps the markup's history to itself, before the markup's own code", () => {
    const html = "<script>history.pushState(1, ''); history.pushState(2, '')</script>";
    const { container } = render(<CustomHtml widget={{ type: "custom_html", html }} rows={[]} />);
    const doc = container.querySelector("iframe")!.getAttribute("srcdoc")!;
    expect(doc.indexOf(RTC_GUARD)).toBeGreaterThan(0);
    expect(doc.indexOf(HISTORY_GUARD)).toBeGreaterThan(doc.indexOf(RTC_GUARD));
    expect(doc.indexOf(HISTORY_GUARD)).toBeLessThan(doc.indexOf("history.pushState(1"));
  });

  it("is a frame of its own for other markup, which sent on would be an entry in the browser's history", () => {
    const widget = (html: string) => <CustomHtml widget={{ type: "custom_html", html }} rows={[]} />;
    const { container, rerender } = render(widget("one"));
    const first = container.querySelector("iframe");
    rerender(widget("one"));
    expect(container.querySelector("iframe")).toBe(first);
    rerender(widget("two"));
    expect(container.querySelector("iframe")).not.toBe(first);
  });
});
