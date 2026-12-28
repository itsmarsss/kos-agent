// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MESSAGE_LOOK, MESSAGE_STATES, messageRow } from "@kos/shared";

import { BoxLine, MessageWord } from "./MessageSaid.js";

afterEach(cleanup);

describe("what is said of a message the owner sent", () => {
  it("is the table's one word, with Edit and Retry only where it says", () => {
    for (const state of MESSAGE_STATES) {
      const { container } = render(<MessageWord state={state} />);
      const { word, again } = messageRow(state);
      expect(container.querySelector(".msg-word > span")?.textContent ?? null, state).toBe(word);
      expect(screen.queryAllByRole("button").map((b) => b.textContent), state).toEqual(again ? ["Edit", "Retry"] : []);
      cleanup();
    }
  });

  it("takes Edit out of KOS's reach, and Retry only in it", () => {
    const edit = vi.fn();
    const retry = vi.fn();
    const { rerender } = render(<MessageWord state="unsent" onEdit={edit} onRetry={retry} down />);
    fireEvent.click(screen.getByText("Retry"));
    fireEvent.click(screen.getByText("Edit"));
    expect([edit.mock.calls.length, retry.mock.calls.length]).toEqual([1, 0]);
    rerender(<MessageWord state="unsent" onEdit={edit} onRetry={retry} />);
    fireEvent.click(screen.getByText("Retry"));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("is red over the box only where words are lost", () => {
    render(<BoxLine>Not sent</BoxLine>);
    expect(screen.getByRole("alert").dataset.lost).toBeUndefined();
    cleanup();
    render(<BoxLine lost>That did not go</BoxLine>);
    expect(screen.getByRole("alert").dataset.lost).toBe("true");
  });

  it("has the table's sizes", () => {
    const css = readFileSync(join(__dirname, "kit.css"), "utf8");
    const rule = (at: string): string => css.slice(css.indexOf(`\n${at} {`)).split("}")[0]!;
    const { height, gap, tap, dim, size } = MESSAGE_LOOK;
    expect(rule(".msg-word")).toContain(`margin-top: ${gap}px`);
    expect(rule(".msg-word")).toContain(`line-height: ${height}px`);
    expect(rule(".msg-word")).toContain("font-size: var(--text-sm)");
    expect(size).toBe(12);
    expect(rule(".msg-word-btn")).toContain(`min-width: ${tap}px`);
    expect(rule(".msg-word-btn::after")).toContain(`inset: -${(tap - height) / 2}px 0`);
    expect(rule(".msg-waits")).toContain(`opacity: ${dim}`);
  });
});
