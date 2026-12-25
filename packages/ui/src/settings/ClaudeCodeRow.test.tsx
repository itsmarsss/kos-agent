// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import type { ClaudeCodeStatus } from "@kos/shared";
import { afterEach, describe, expect, it } from "vitest";

import { ClaudeCodeRow } from "./ClaudeCodeRow.js";

afterEach(cleanup);

const show = (status: ClaudeCodeStatus | undefined): void => void render(<ClaudeCodeRow status={status} />);
const value = (): Element | null => document.querySelector(".setting-ctl .setting-value--mono");
const pill = (): string | null => document.querySelector(".setting-pills")?.textContent ?? null;

describe("Settings, Models' Claude Code row", () => {
  it("is not drawn when the host reports no Claude Code", () => {
    show(undefined);
    expect(document.querySelector(".setting-row")).toBeNull();
  });

  it("shows the bundled copy's version in mono, and no pill", () => {
    show({ source: "bundled", version: "9.8.7" });
    expect(screen.getByText("Claude Code")).toBeTruthy();
    expect(value()?.textContent).toBe("9.8.7");
    expect(screen.getByText("Bundled with KOS")).toBeTruthy();
    expect(pill()).toBeNull();
  });

  it("says where a shared copy is", () => {
    show({ source: "shared", path: "/opt/example/claude", version: "9.8.7" });
    expect(value()?.textContent).toBe("9.8.7");
    expect(screen.getByText("Shared copy, /opt/example/claude")).toBeTruthy();
  });

  it("draws no version for a bundled copy that does not say one", () => {
    show({ source: "bundled" });
    expect(screen.getByText("Bundled with KOS")).toBeTruthy();
    expect(document.querySelector(".setting-ctl")).toBeNull();
    expect(pill()).toBeNull();
  });

  it("says why it cannot run under a warn pill, with no version, and still which copy", () => {
    show({ source: "shared", path: "/opt/example/claude", unavailable: "The host's shared copy at /opt/example/claude did not run." });
    expect(pill()).toBe("Unavailable");
    expect(document.querySelector(".setting-pills .pill--warn")).toBeTruthy();
    expect(document.querySelector(".setting-desc")?.textContent).toBe("Shared copy, /opt/example/claude");
    expect(document.querySelector(".setting-below")?.textContent).toBe("The host's shared copy at /opt/example/claude did not run.");
    expect(document.querySelector(".setting-ctl")).toBeNull();
  });

  it("names a shared copy with no path, and why it cannot run", () => {
    show({ source: "shared", unavailable: "KOS_CLAUDE_BIN is not set." });
    expect(document.querySelector(".setting-desc")?.textContent).toBe("Shared copy");
    expect(document.querySelector(".setting-below")?.textContent).toBe("KOS_CLAUDE_BIN is not set.");
    expect(document.querySelector(".setting-ctl")).toBeNull();
  });

  it("shows a warning as words under the row, beside the version and the copy", () => {
    show({ source: "shared", path: "/opt/example/claude", version: "9.8.7", warning: "Claude Code 9.8.7 is older than 9.9.0." });
    expect(value()?.textContent).toBe("9.8.7");
    expect(pill()).toBe("Check");
    expect(document.querySelector(".setting-desc")?.textContent).toBe("Shared copy, /opt/example/claude");
    // Drawn as text in the row, not kept in a title or a tooltip.
    expect(document.querySelector(".setting-below")?.textContent).toBe("Claude Code 9.8.7 is older than 9.9.0.");
    expect(document.querySelector(".setting-row [title]")).toBeNull();
  });

  it("draws nothing under a row with nothing wrong", () => {
    show({ source: "bundled", version: "9.8.7" });
    expect(document.querySelector(".setting-below")).toBeNull();
  });
});
