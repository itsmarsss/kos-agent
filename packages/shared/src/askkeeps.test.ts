import { describe, expect, it } from "vitest";

import { alwaysKeeps } from "./askkeeps.js";

const keeps = (tool: string, scope: string | null, over: { project?: string; job?: number } = {}): string => alwaysKeeps({ tool, scope, ...over }, (what) => `#${what.split(":").pop()}`);

describe("what an Always keeps, in one line", () => {
  it("says it in the tool's own words, as wide as the rule", () => {
    expect(keeps("mcp.mail.send_email", null)).toBe("Sending email through mail stops asking, to anyone.");
    expect(keeps("mcp.shop.create_order", null)).toBe("Creating order on shop stops asking, whatever it is given.");
    expect(keeps("files.edit", "dir:menus")).toBe("Editing a file in menus, and in the folders under it, stops asking.");
    expect(keeps("files.write", "file:todo.md")).toBe("Writing a file, todo.md alone, stops asking.");
    expect(keeps("http.fetch", "host:api.example.com")).toBe("Any request to api.example.com stops asking.");
    expect(keeps("shell.run", "cmd:git")).toBe("Running git on its own stops asking; a chain, a pipe, and a line KOS can see deletes, writes over a file or uses the network still ask.");
    expect(keeps("sql", "table:orders")).toBe("Changing rows of orders stops asking; removing them still asks.");
    expect(keeps("notify", "to:discord:channel:12")).toBe("Posting to #12 stops asking.");
    expect(keeps("browser.*", "your-chrome:docs.example.com")).toBe("Clicking, typing and opening pages on docs.example.com in your Chrome stop asking. Running script there still asks.");
  });

  it("keeps a tool's own name where its words start with no verb it knows", () => {
    expect(keeps("mcp.shop.stock_level", null)).toBe("mcp.shop.stock_level stops asking, whatever it is given.");
  });

  it("says the project or the schedule it is kept to", () => {
    expect(keeps("shell.run", "cmd:git", { project: "bakery" })).toBe("Running git on its own stops asking in the project bakery; a chain, a pipe, and a line KOS can see deletes, writes over a file or uses the network still ask.");
    expect(keeps("files.write", "dir:menus", { project: "bakery", job: 4 })).toContain("stops asking on this schedule.");
  });
});
