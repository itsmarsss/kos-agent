// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { VaultRow } from "./VaultUnlock.js";

afterEach(cleanup);

describe("a locked vault as a row", () => {
  it("opens the passphrase under it", () => {
    render(<VaultRow status={{ state: "locked", slots: ["passphrase"], scrubbed: 0 }} onDone={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
    expect(screen.getByLabelText("Passphrase")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("offers no Unlock where no passphrase opens it, and says why it is shut", () => {
    render(<VaultRow status={{ state: "locked", slots: ["keyfile"], problem: "the key file does not open this vault", scrubbed: 0 }} onDone={vi.fn()} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("No passphrase is set. The key file does not open this vault.")).toBeTruthy();
  });
});
