// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { api, type McpServerInfo } from "./api.js";
import { McpServerSheet } from "./McpServerSheet.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const server = (is: string): McpServerInfo => ({ name: "mail", transport: "http", command: "https://mail.example.com/mcp", enabled: true, risk: "risky", floors: {}, projects: [], offers: [{ name: "read_mail", is, about: "Reads one message.", floor: "risky" }] });
const sheet = (is: string) => <McpServerSheet server={server(is)} state="" onClose={() => undefined} onSaved={() => undefined} />;

it("marks a tool Safe as it was drawn when pressed, not as it is by Save", async () => {
  const change = vi.spyOn(api, "changeMcpServer").mockResolvedValue({ name: "mail" });
  const { rerender } = render(sheet("one"));
  fireEvent.click(screen.getByRole("button", { name: "Safe" }));
  rerender(sheet("two"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(change).toHaveBeenCalledWith({ name: "mail", untrusted: false, tools: { read_mail: "safe" }, saw: { read_mail: "one" } }));
});

it("shows what one that will not start printed, as plain text", () => {
  const { rerender } = render(sheet("one"));
  expect(screen.queryByText("What it printed")).toBeNull();
  rerender(<McpServerSheet server={{ ...server("one"), connected: false, error: "Connection closed", printed: "<b>no</b>\nlast" }} state="" onClose={() => undefined} onSaved={() => undefined} />);
  const heading = screen.getByRole("heading", { name: "What it printed" });
  expect(heading.closest("section")!.querySelector("pre")!.textContent).toBe("<b>no</b>\nlast");
});

it("opens the whole of what a server says a tool does", () => {
  render(sheet("one"));
  const about = screen.getByRole("button", { name: "Reads one message." });
  expect(about.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(about);
  expect(about.getAttribute("aria-expanded")).toBe("true");
});

it("lets a command run outside the sandbox, saying what that opens, and never asks it of a URL", async () => {
  const change = vi.spyOn(api, "changeMcpServer").mockResolvedValue({ name: "mail" });
  const { unmount } = render(sheet("one"));
  expect(screen.queryByRole("switch", { name: "Run outside the sandbox" })).toBeNull();
  unmount();
  render(<McpServerSheet server={{ ...server("one"), transport: "stdio", command: "npx a" }} state="" onClose={() => undefined} onSaved={() => undefined} />);
  expect(screen.queryByRole("note")).toBeNull();
  fireEvent.click(screen.getByRole("switch", { name: "Run outside the sandbox" }));
  expect(screen.getByRole("note").textContent).toContain("KOS's keys");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(change).toHaveBeenCalledWith({ name: "mail", untrusted: false, outside: true, tools: {} }));
});
