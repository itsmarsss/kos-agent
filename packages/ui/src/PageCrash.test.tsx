// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PageCrash } from "./PageCrash.js";

afterEach(cleanup);

let broken = true;
function Page(): ReactElement {
  if (broken) throw new Error("reading 'id' of undefined");
  return <p>The page</p>;
}

describe("a page that throws while drawing", () => {
  it("keeps a bar and a way back, says why in a line, and draws again on Retry", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const onBack = vi.fn();
    broken = true;
    render(
      <PageCrash title="Artifacts" onBack={onBack}>
        <Page />
      </PageCrash>,
    );
    expect(screen.getByRole("heading", { name: "Artifacts" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("reading 'id' of undefined");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onBack).toHaveBeenCalledTimes(1);
    broken = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.getByText("The page")).toBeTruthy();
    log.mockRestore();
  });
});
