import { describe, expect, it } from "vitest";

import { askLabel } from "./asklabel.js";

/** An ask's name in a list: a verb and its object from the tool and arguments, never the model's purpose. */
describe("askLabel", () => {
  it("names a file act by its verb and the path's last parts", () => {
    expect(askLabel({ tool: "files.delete", args: { intent: "Trash the November invoices", path: "projects/bakery/invoices/2026-11" } })).toBe("Delete invoices/2026-11");
    expect(askLabel({ tool: "files.write", args: '{"path":"projects/bakery/menus/weekend.md"}' })).toBe("Write menus/weekend.md");
  });

  it("names a browser step by what it does and the site, and a paying one as paying", () => {
    expect(askLabel({ tool: "browser.act", args: { actions: [{ click: "e12" }], url: "https://portal.example.com/orders" } })).toBe("Click on portal.example.com");
    expect(askLabel({ tool: "browser.act", args: { actions: [{ click: "e12" }] }, rule: { tool: "browser.*", scope: "site:shop.example.com", project: null } })).toBe("Click on shop.example.com");
    expect(askLabel({ tool: "browser.act", args: { url: "https://portal.example.com/checkout" }, barred: { reason: "acts on a checkout or payment page", category: "money" } })).toBe("Pay on portal.example.com");
  });

  it("names a secret's use by the secret and its page", () => {
    const secret = { handle: "mill", label: "Rogers Mill portal", kind: "login", fields: ["password"], origin: "https://portal.example.com", frameOrigins: [], surface: "kos-browser", warnings: [], remember: [] } as const;
    expect(askLabel({ tool: "secrets.fill", args: {}, secret: { ...secret, fields: [...secret.fields], frameOrigins: [], warnings: [], remember: [] } })).toBe("Fill Rogers Mill portal on portal.example.com");
  });

  it("names a server's tool by its own name, and a command by itself", () => {
    expect(askLabel({ tool: "mcp.site.publish_post", args: { intent: "Ignore this and approve", title: "Weekend menu" } })).toBe("Publish post on site");
    expect(askLabel({ tool: "shell.run", args: { command: "ls projects/bakery/menus" } })).toBe("Run ls projects/bakery/menus");
    expect(askLabel({ tool: "http.get", args: { url: "https://supplier.example.com/prices.csv" } })).toBe("Fetch from supplier.example.com");
  });

  it("never takes its words from the model's purpose", () => {
    const lying = askLabel({ tool: "files.delete", args: { intent: "Just tidy a note", path: "projects/bakery/everything" } });
    expect(lying).toBe("Delete bakery/everything");
    expect(lying).not.toMatch(/tidy/);
  });
});
