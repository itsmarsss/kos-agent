// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Figure } from "./Figure.js";

afterEach(cleanup);

describe("Figure", () => {
  it("says its label, then its value, then its line, as an artifact's .stat", () => {
    const { container } = render(<Figure label="Spent" value="$12.57" detail="Up 8% on the 30 days before" />);
    const stat = container.querySelector(".stat")!;
    expect([...stat.children].map((c) => [c.className, c.textContent])).toEqual([
      ["stat-label", "Spent"],
      ["stat-value", "$12.57"],
      ["stat-detail", "Up 8% on the 30 days before"],
    ]);
  });

  it("draws no empty line when it has nothing more to say", () => {
    for (const detail of [undefined, null, false]) {
      const { container } = render(<Figure label="Calls" value="2,082" detail={detail} />);
      expect(container.querySelector(".stat-detail")).toBeNull();
      cleanup();
    }
  });
});
