// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, VaultShutError, type McpServerInfo } from "./api.js";
import { McpByHand } from "./McpByHand.js";
import { McpServerSheet } from "./McpServerSheet.js";
import { secretsApi } from "./secrets.js";

const locked = { state: "locked", slots: ["passphrase"], scrubbed: 0 } as const;
const type = (label: string | RegExp, value: string): void => void fireEvent.input(screen.getByLabelText(label, { selector: "input" }), { target: { value } });
const press = (name: string): void => void fireEvent.click(screen.getByRole("button", { name }));

/** A press that waits on the vault: sent once it is open as it was pressed, or not at all. */
describe("a save that waits for the vault", () => {
  beforeEach(() => {
    vi.spyOn(secretsApi, "status").mockResolvedValue({ ...locked, slots: [...locked.slots] });
    vi.spyOn(secretsApi, "unlock").mockResolvedValue({ state: "ready", slots: ["passphrase"], scrubbed: 0 });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const adding = async () => {
    const add = vi.spyOn(api, "addMcpServer").mockRejectedValueOnce(new VaultShutError("The vault is locked.")).mockResolvedValue({ added: ["mail"], status: {} });
    render(<McpByHand onAdded={() => undefined} />);
    type("Name", "mail");
    type("Command or URL", "https://mial.example.com/mcp");
    type(/^Token/, "made-up-token-1");
    press("Add");
    await screen.findByLabelText(/^Passphrase/);
    return add;
  };
  const unlock = (): void => {
    type(/^Passphrase/, "a made up passphrase");
    press("Unlock");
  };

  it("sends the name, address and token of the press", async () => {
    const add = await adding();
    unlock();
    await waitFor(() => expect(add).toHaveBeenCalledTimes(2));
    expect(add.mock.calls[1]![0]).toEqual({ name: "mail", server: { url: "https://mial.example.com/mcp", untrusted: true }, token: "made-up-token-1", header: "Authorization" });
  });

  it.each([
    ["address", () => type("Command or URL", "https://mail.example.com/mcp")],
    ["name", () => type("Name", "post")],
    ["token", () => type(/^Token/, "made-up-token-2")],
    ["header", () => fireEvent.click(screen.getByRole("button", { name: "Another header" }))],
    ["trust", () => fireEvent.click(screen.getByRole("switch"))],
  ])("is put away, and says so, once its %s is edited", async (_what, edit) => {
    const add = await adding();
    edit();
    expect(await screen.findByText("Changed. Press Add again.")).toBeTruthy();
    expect(screen.queryByLabelText(/^Passphrase/)).toBeNull();
    expect(add).toHaveBeenCalledTimes(1);
  });

  it("sends nothing when it is edited while the vault opens, and the corrected address on the next press", async () => {
    const add = await adding();
    let open = (): void => undefined;
    vi.spyOn(secretsApi, "unlock").mockReturnValue(new Promise((resolve) => (open = () => resolve({ state: "ready", slots: ["passphrase"], scrubbed: 0 }))));
    unlock();
    type("Command or URL", "https://mail.example.com/mcp");
    open();
    await screen.findByText("Changed. Press Add again.");
    await new Promise((r) => setTimeout(r, 20));
    expect(add).toHaveBeenCalledTimes(1);
    press("Add");
    await waitFor(() => expect(add).toHaveBeenCalledTimes(2));
    expect(add.mock.calls[1]![0]).toMatchObject({ server: { url: "https://mail.example.com/mcp" }, token: "made-up-token-1" });
    expect(screen.queryByText("Changed. Press Add again.")).toBeNull();
  });

  it("holds for a server's sheet too", async () => {
    const save = vi.spyOn(api, "changeMcpServer").mockRejectedValue(new VaultShutError("The vault is locked."));
    const server: McpServerInfo = { name: "mail", transport: "http", command: "https://mail.example.com/mcp", enabled: true, risk: "risky", floors: {}, projects: [], connected: true, offers: [{ name: "read_mail", floor: "risky" }] };
    render(<McpServerSheet server={server} state="" onClose={() => undefined} onSaved={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: /^Token/ }));
    type(/^Token/, "made-up-token-1");
    press("Save");
    await screen.findByLabelText(/^Passphrase/);
    fireEvent.click(screen.getByRole("button", { name: /^Tools/ }));
    fireEvent.click(screen.getByRole("button", { name: "read_mail" }));
    fireEvent.click(screen.getByRole("option", { name: "Safe" }));
    expect(await screen.findByText("Changed. Press Save again.")).toBeTruthy();
    expect(save).toHaveBeenCalledTimes(1);
  });
});
