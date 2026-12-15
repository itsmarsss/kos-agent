import { describe, expect, it } from "vitest";

import type { PostTemplateWire } from "@kos/client";

import { CRON_TEMPLATE_USAGE, cronCommand, type TemplateHost } from "./crontemplate.js";

const TEMPLATE: PostTemplateWire = { text: "**{day}** {title}", query: "SELECT day, title FROM board_posts", to: "discord:channel:42" };

/** A host of one job, 20, whose preview fills from a fixed row. */
function host(): TemplateHost & { stored: PostTemplateWire | null } {
  const h = {
    stored: null as PostTemplateWire | null,
    job: async (id: number) => (id === 20 ? { name: "Board", postTemplate: h.stored } : undefined),
    set: async (_id: number, template: PostTemplateWire | null) => {
      h.stored = template;
    },
    preview: async (_id: number, template?: PostTemplateWire) => {
      const t = template ?? h.stored;
      if (!t) throw new Error("this job has no post template");
      return { text: t.text.replace("{day}", "2026\\-12\\-01").replace("{title}", "Two\\_Sum"), to: t.to };
    },
  };
  return h;
}

describe("kos cron template", () => {
  const files = { "board.json": JSON.stringify(TEMPLATE), "bad.json": "{text:" };
  const read = (path: string): string => files[path as keyof typeof files] ?? "";

  it("sets a template from a file, showing the post as it would go now", async () => {
    const h = host();
    const out = await cronCommand(h, ["template", "20", "set", "board.json"], read);
    expect(h.stored).toEqual(TEMPLATE);
    expect(out).toBe("set the fixed post of #20 Board. As it would go now, to discord:channel:42:\n**2026\\-12\\-01** Two\\_Sum");
  });

  it("shows, previews a draft, and clears", async () => {
    const h = host();
    expect(await cronCommand(h, ["template", "20"], read)).toBe("#20 Board has no fixed post");
    expect(await cronCommand(h, ["template", "20", "preview", "board.json"], read)).toMatch(/^to discord:channel:42:\n\*\*2026/);
    await cronCommand(h, ["template", "20", "set", "board.json"], read);
    expect(await cronCommand(h, ["template", "20", "show"], read)).toContain("posts to discord:channel:42\nquery: SELECT day, title FROM board_posts");
    expect(await cronCommand(h, ["template", "20", "clear"], read)).toBe("cleared the fixed post of #20 Board");
    expect(h.stored).toBeNull();
  });

  it("trusts the stored template's rows and stops, showing which it does", async () => {
    const h = host();
    expect(await cronCommand(h, ["template", "20", "trust", "on"], read)).toBe("#20 Board has no fixed post to trust");
    await cronCommand(h, ["template", "20", "set", "board.json"], read);
    expect(await cronCommand(h, ["template", "20", "show"], read)).toContain("asks before posting a row a run wrote after reading outside text");
    expect(await cronCommand(h, ["template", "20", "trust", "on"], read)).toMatch(/now posts without asking/);
    expect(h.stored).toEqual({ ...TEMPLATE, trustRows: true });
    expect(await cronCommand(h, ["template", "20", "show"], read)).toContain("posts without asking, even when its rows came from the web");
    await cronCommand(h, ["template", "20", "trust", "off"], read);
    expect(h.stored).toEqual(TEMPLATE);
    expect(await cronCommand(h, ["template", "20", "trust"], read)).toBe(CRON_TEMPLATE_USAGE);
  });

  it("says how to use it, and what is wrong with a file", async () => {
    expect(await cronCommand(host(), ["template", "x"], read)).toBe(CRON_TEMPLATE_USAGE);
    expect(await cronCommand(host(), ["template", "7"], read)).toBe("no such job: 7");
    await expect(cronCommand(host(), ["template", "20", "set", "bad.json"], read)).rejects.toThrow(/bad.json is not a JSON template/);
  });
});
