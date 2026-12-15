// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Sidebar } from "./Sidebar.js";

afterEach(cleanup);

function show(route: Parameters<typeof Sidebar>[0]["route"], inboxCount = 0, halted = false, down = false, engine?: string) {
  render(
    <Sidebar
      route={route}
      status={{ halted, queueDepth: 0, crons: 0, pendingApprovals: 0, unhealthy: 0, routes: { reasoning: { provider: "openai", model: "gpt-5.5" } }, ...(engine ? { engine } : {}) }}
      down={down}
      inboxCount={inboxCount}
      busy={null}
      onSearch={vi.fn()}
      onBrowser={vi.fn()} browsing={false} onAsk={vi.fn()}
      onRefresh={vi.fn()}
      onSnapshot={vi.fn()}
      onOpenWorkspace={vi.fn()}
      onCopyWorkspace={vi.fn()}
      onToggleKill={vi.fn()}
    />,
  );
}

describe("the sidebar", () => {
  it("marks where you are, and counts what waits in the inbox", () => {
    show({ name: "crons" }, 3);
    const runs = screen.getByRole("link", { name: "Runs" });
    expect(runs.getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Chats" }).getAttribute("aria-current")).toBeNull();
    expect(screen.getByRole("link", { name: /Inbox/ }).textContent).toContain("3");
  });

  it("says plainly when KOS is halted, and which model answers", () => {
    show({ name: "chats" }, 0, true);
    expect(screen.getByText("Halted")).toBeTruthy();
    expect(screen.getByText("Thinks with gpt-5.5")).toBeTruthy();
    cleanup();
    // On the chat engine the reasoning route does not answer chats: the engine is named instead.
    show({ name: "chats" }, 0, false, false, "Claude Code");
    expect(screen.getByText("Thinks on Claude Code")).toBeTruthy();
    expect(screen.queryByText("Thinks with gpt-5.5")).toBeNull();
  });

  it("says what each More item does, Halt apart from the rest", () => {
    show({ name: "chats" }, 0);
    fireEvent.click(screen.getByText("More…"));
    expect(screen.getByText("Save a copy of the workspace now. The dashboard cannot restore one yet.")).toBeTruthy();
    const halt = screen.getByRole("menuitem", { name: /Halt KOS/ });
    expect(halt.classList.contains("is-divided")).toBe(true);
    expect(halt.classList.contains("is-danger")).toBe(true);
  });

  it("says KOS cannot be reached once it stops answering, whatever the last status said", () => {
    show({ name: "chats" }, 0, false, true);
    expect(screen.getByText("Can't reach KOS")).toBeTruthy();
    expect(screen.queryByText("All working")).toBeNull();
  });
});
