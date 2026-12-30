// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { api, type McpServerInfo } from "./api.js";
import { McpServerSheet } from "./McpServerSheet.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const server = (is: string): McpServerInfo => ({ name: "mail", transport: "http", command: "https://mail.example.com/mcp", enabled: true, risk: "risky", floors: {}, projects: [], offers: [{ name: "read_mail", is, about: "Reads one message.", floor: "risky" }] });
/** Opens a row by its name. */
const openRow = (name: string): boolean => fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${name}`) }));
const sheet = (is: string) => <McpServerSheet server={server(is)} state="" onClose={() => undefined} onSaved={() => undefined} />;

it("marks a tool Safe as it was drawn when pressed, not as it is by Save", async () => {
  const change = vi.spyOn(api, "changeMcpServer").mockResolvedValue({ name: "mail" });
  const { rerender } = render(sheet("one"));
  openRow("Tools");
  press("read_mail", "Safe");
  rerender(sheet("two"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(change).toHaveBeenCalledWith({ name: "mail", tools: { read_mail: "safe" }, saw: { read_mail: "one" } }));
});

it("shows what one that will not start printed, as plain text", () => {
  const { rerender } = render(sheet("one"));
  expect(screen.queryByText("Printed")).toBeNull();
  rerender(<McpServerSheet server={{ ...server("one"), connected: false, error: "Connection closed", printed: "<b>no</b>\nlast" }} state="" onClose={() => undefined} onSaved={() => undefined} />);
  const row = screen.getByRole("button", { name: "Printed last" });
  fireEvent.click(row);
  expect(document.querySelector("pre")!.textContent).toBe("<b>no</b>\nlast");
});

it("sends each tool as it was when the sheet opened, whatever came since", async () => {
  const change = vi.spyOn(api, "changeMcpServer").mockResolvedValue({ name: "mail" });
  const { rerender } = render(many({ read: "safe", send: "safe" }));
  openRow("Tools");
  rerender(many({ read: "safe", mail_send: "safe", send: "safe" }));
  press("send", "Off");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(change).toHaveBeenCalledWith({ name: "mail", tools: { send: "off" }, saw: { read: "read", send: "send" } }));
});

it("opens the whole of what a server says a tool does", () => {
  render(sheet("one"));
  openRow("Tools");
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
  await waitFor(() => expect(change).toHaveBeenCalledWith({ name: "mail", outside: true }));
});

/** A server of several tools in the sheet; `floors` as each stands. */
const many = (floors: Record<string, "off" | "safe" | "risky">) => <McpServerSheet server={{ ...server("one"), offers: Object.entries(floors).map(([name, floor]) => ({ name, is: name, floor })) }} state="" onClose={() => undefined} onSaved={() => undefined} />;
/** What a tool is set to, by its list; all of them, by the chips over them. */
const press = (group: string, word: string): void => {
  if (group === "All") return void fireEvent.click(within(screen.getByRole("group", { name: "All" })).getByRole("button", { name: word }));
  fireEvent.click(tool(group));
  fireEvent.click(screen.getByRole("option", { name: word }));
};
const tool = (name: string): HTMLElement => within(screen.getByRole("group", { name: "Tools" })).getByRole("button", { name });
const stands = (group: string): string | undefined => (group === "All" ? within(screen.getByRole("group", { name: "All" })).queryByRole("button", { pressed: true }) : tool(group))?.textContent ?? undefined;

it("says which tools are new, changed or not listed now, each until it is set", () => {
  const offers = [{ name: "send", floor: "off" as const, unlisted: true }, { name: "mail_send", floor: "risky" as const, fresh: true }, { name: "read", floor: "risky" as const, changed: true }];
  render(<McpServerSheet server={{ ...server("one"), offers }} state="" onClose={() => undefined} onSaved={() => undefined} />);
  screen.getByRole("button", { name: /^Tools 2 ask, 1 off 1 new, 1 changed, 1 not listed now/ });
  openRow("Tools");
  const words = (): string[] => [...document.querySelectorAll(".mcp-tools > li")].map((li) => li.querySelector(".tag")?.textContent ?? "");
  expect(words()).toEqual(["Not listed now", "New", "Changed"]);
  for (const tool of ["mail_send", "read"]) press(tool, "Safe");
  press("send", "Asks");
  expect(words()).toEqual(["Not listed now", "", ""]);
  expect(stands("send")).toBe("Asks");
});

it("sets every tool at once, and leaves the off ones off unless all are", async () => {
  const change = vi.spyOn(api, "changeMcpServer").mockResolvedValue({ name: "mail" });
  render(many({ read: "risky", send: "safe", wipe: "off" }));
  openRow("Tools");
  expect(stands("All")).toBeUndefined();
  press("All", "Safe");
  expect(["read", "send", "wipe"].map(stands)).toEqual(["Safe", "Safe", "Off"]);
  press("All", "Off");
  expect(["read", "send", "wipe", "All"].map(stands)).toEqual(["Off", "Off", "Off", "Off"]);
  press("All", "Asks");
  expect(["read", "send", "wipe", "All"].map(stands)).toEqual(["Asks", "Asks", "Asks", "Asks"]);
  press("wipe", "Off");
  press("All", "Asks");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(change).toHaveBeenCalledWith({ name: "mail", tools: { read: "risky", send: "risky", wipe: "off" }, saw: { read: "read", send: "send", wipe: "wipe" }, allAsk: true }));
});

it("says that there are too many tools to keep track of, and starts over from these on Save alone", async () => {
  const change = vi.spyOn(api, "changeMcpServer").mockResolvedValue({ name: "mail" });
  const { rerender } = render(sheet("one"));
  expect(screen.queryByRole("button", { name: "Start over" })).toBeNull();
  rerender(<McpServerSheet server={{ ...server("one"), full: true }} state="" onClose={() => undefined} onSaved={() => undefined} />);
  openRow("Tools");
  const says = (words: string): void => expect(screen.getByRole("status").textContent).toBe(words);
  says("Over 500 tools. New ones ask.");
  const pressed = (name: string): boolean => fireEvent.click(screen.getByRole("button", { name }));
  pressed("Start over");
  says("Starts over when you save");
  pressed("Undo");
  says("Over 500 tools. New ones ask.");
  pressed("Start over");
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(change).toHaveBeenCalledWith({ name: "mail", tools: {}, saw: { read_mail: "one" }, over: true }));
});

it("offers no Safe for a tool the server does not list now, nor one with a star in its name, by itself or by All", () => {
  const offers = [{ name: "s*", is: "two", floor: "risky" as const }, { name: "send", floor: "off" as const, unlisted: true }, { name: "read", is: "one", floor: "off" as const }];
  render(<McpServerSheet server={{ ...server("one"), offers }} state="" onClose={() => undefined} onSaved={() => undefined} />);
  openRow("Tools");
  for (const name of ["send", "s*"]) {
    fireEvent.click(tool(name));
    expect(within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Off", "Asks"]);
    fireEvent.click(tool(name));
  }
  press("send", "Asks");
  press("read", "Asks");
  press("All", "Safe");
  expect(["s*", "send", "read"].map(stands)).toEqual(["Asks", "Asks", "Safe"]);
});

it("never says a token typed, in its row or as it asks before it is lost", async () => {
  const change = vi.spyOn(api, "changeMcpServer").mockResolvedValue({ name: "mail" });
  const onClose = vi.fn();
  render(<McpServerSheet server={{ ...server("one"), token: { header: "Authorization", secret: "mail-token", own: true } }} state="" onClose={onClose} onSaved={() => undefined} />);
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  openRow("Token");
  const field = document.querySelector<HTMLInputElement>("[data-secret]")!;
  fireEvent.input(field, { target: { value: "made-up-value" } });
  openRow("Token");
  screen.getByRole("button", { name: "Token, changed New token typed Sent as Authorization" });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  const asks = screen.getByRole("dialog", { name: "Discard changes?" });
  expect(asks.querySelector(".modal-body")!.textContent).toBe("Token");
  expect(document.body.textContent).not.toContain("made-up-value");
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(within(asks).getByRole("button", { name: "Keep editing" }));
  // Shut, its row still holds what was typed, and Save sends it.
  fireEvent.click(screen.getByRole("button", { name: "Save", hidden: true }));
  await waitFor(() => expect(change).toHaveBeenCalledWith({ name: "mail", token: "made-up-value", header: "Authorization" }));
});

it("takes a header changed elsewhere for no change of the owner's", () => {
  const at = (header: string) => <McpServerSheet server={{ ...server("one"), token: { header, secret: "mail-token", own: true } }} state="" onClose={() => undefined} onSaved={() => undefined} />;
  const { rerender } = render(at("Authorization"));
  rerender(at("X-API-Key"));
  screen.getByRole("button", { name: /^Token .*Sent as X-API-Key$/ });
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

it("keeps what the owner set under a change from elsewhere, and follows it in the rest", () => {
  const { rerender } = render(many({ read: "risky", send: "risky" }));
  openRow("Tools");
  press("read", "Off");
  rerender(many({ read: "safe", send: "safe" }));
  expect(["read", "send"].map(stands)).toEqual(["Off", "Safe"]);
});
