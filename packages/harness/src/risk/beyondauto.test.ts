import { describe, expect, it } from "vitest";

import { addressesIn, barCategoryOf, barOf, checkoutVerdict, PAY_BUTTON, PAY_FRAMES, beyondAutoByName, beyondAutoRule, destructiveCommand, looksLikeCheckout, mcpBrowserStep, paysInWords } from "./beyondauto.js";

describe("beyondAutoByName", () => {
  it("names a tool that spends money, deletes or cancels", () => {
    expect(beyondAutoByName("mcp.stripe.create_payment")).toBe("may spend money");
    expect(beyondAutoByName("mcp.shop.checkout")).toBe("may spend money");
    expect(beyondAutoByName("mcp.shop.place_order")).toBe("may spend money");
    expect(beyondAutoByName("mcp.bank.sendMoney")).toBe("may spend money");
    expect(beyondAutoByName("mcp.give.donate")).toBe("may spend money");
    expect(beyondAutoByName("mcp.news.subscribe")).toBe("may spend money");
    expect(beyondAutoByName("mcp.drive.delete_file")).toMatch(/delete or cancel/);
    expect(beyondAutoByName("mcp.github.removeLabel")).toMatch(/delete or cancel/);
    expect(beyondAutoByName("mcp.cal.cancel_event")).toMatch(/delete or cancel/);
    expect(beyondAutoByName("mcp.auth.revoke_token")).toMatch(/delete or cancel/);
  });

  it("holds back a tool named for sending or publishing to others", () => {
    for (const name of ["mcp.slack.send_message", "mcp.slack.postMessage", "mcp.gmail.send_email", "mcp.mail.reply", "mcp.blog.publish", "mcp.x.tweet", "mcp.github.add_comment", "mcp.cal.invite", "mcp.drive.share_file", "mcp.chat.message"]) {
      expect(beyondAutoByName(name), name).toBe("may send or publish something others see");
    }
    expect(beyondAutoByName("mcp.slack.list_messages")).toBe(false);
    expect(beyondAutoByName("mcp.github.comments_count")).toBe(false);
  });

  it("leaves other names alone, words that only contain one included", () => {
    expect(beyondAutoByName("mcp.drive.list_files")).toBe(false);
    expect(beyondAutoByName("mcp.notes.reorder")).toBe(false);
    expect(beyondAutoByName("mcp.maps.dropoff_time")).toBe(false);
    expect(beyondAutoByName("mcp.chat.display")).toBe(false);
  });
});

describe("mcpBrowserStep", () => {
  it("is a browser step of an MCP server, judged on its page like KOS's own", () => {
    for (const tool of ["mcp.agent_browser.agent_browser_click", "mcp.tools.browser_navigate", "mcp.playwright_browser.click"]) expect(mcpBrowserStep(tool), tool).toBe(true);
    for (const tool of ["browser.act", "mcp.drive.list_files", "mcp.notes.open_browser_tab"]) expect(mcpBrowserStep(tool), tool).toBe(false);
  });
});

describe("beyondAutoRule", () => {
  it("holds back what deletes for good or changes KOS itself", () => {
    for (const tool of ["systems.project_delete", "chats.delete", "blobs.remove", "daemons.remove", "discord.prune", "skills.commit", "skills.promote", "modules.instantiate", "modules.create", "modules.promote", "daemons.create", "daemons.start", "sites.create", "cron.schedule", "builds.run", "discord.role", "discord.react"]) {
      expect(beyondAutoRule(tool, {}), tool).toBeTruthy();
    }
  });

  it("holds back a message to anyone but the owner, and a place opened to others", () => {
    expect(beyondAutoRule("discord.audience", { channel: "x", audience: "owner" })).toBe(false);
    expect(beyondAutoRule("discord.audience", { channel: "x", audience: "everyone" })).toBeTruthy();
    expect(beyondAutoRule("files.write", {})).toBe(false);
  });
});

describe("destructiveCommand", () => {
  const exists = (p: string): boolean => ["notes.md", "src/app.ts", "scratch/out.txt"].includes(p);
  const scratch = (p: string): boolean => p.startsWith("scratch/");
  const d = (c: string): string | false => destructiveCommand(c, exists, scratch);

  it("names each way a line destroys work", () => {
    expect(d("rm -rf build")).toBe("deletes recursively");
    expect(d("cd x && rm -v -R old")).toBe("deletes recursively");
    expect(d("git push --force origin main")).toBe("force-pushes");
    expect(d("git push -f")).toBe("force-pushes");
    expect(d("git push origin +main")).toBe("force-pushes");
    expect(d("git reset --hard HEAD~3")).toMatch(/reset --hard/);
    expect(d("git clean -fdx")).toMatch(/git clean/);
    expect(d("dd if=/dev/zero of=disk.img bs=1m")).toMatch(/dd/);
    expect(d("mkfs.ext4 /dev/sdb1")).toBe("formats a disk");
    expect(d("chmod -R 777 .")).toMatch(/recursively/);
    expect(d("chown -R me .")).toMatch(/recursively/);
    expect(d("echo hi > notes.md")).toBe("overwrites “notes.md”");
    expect(d("cat a >src/app.ts")).toBe("overwrites “src/app.ts”");
  });

  it("lets ordinary work through", () => {
    expect(d("rm notes.md")).toBe(false);
    expect(d("git push origin main")).toBe(false);
    expect(d("git reset HEAD file")).toBe(false);
    expect(d("echo hi >> notes.md")).toBe(false);
    expect(d("echo hi > new.md")).toBe(false);
    expect(d("echo hi > scratch/out.txt")).toBe(false);
    expect(d("make 2>&1 | tee log")).toBe(false);
    expect(d("cmd > /dev/null 2>&1")).toBe(false);
    expect(d("chmod +x run.sh")).toBe(false);
    expect(d("pnpm build")).toBe(false);
  });
});

describe("looksLikeCheckout", () => {
  const page = (text: string, cardField = false) => ({ text, cardField });

  it("names a checkout by its address, a card field or its words", () => {
    expect(looksLikeCheckout(["https://shop.example/checkout/step-2"], undefined)).toMatch(/checkout or payment page/);
    expect(looksLikeCheckout(["https://shop.example/cart"], undefined)).toBe(false);
    expect(looksLikeCheckout(["https://shop.example/a"], page("Shipping", true))).toMatch(/card field/);
    expect(looksLikeCheckout(["https://shop.example/a"], { ...page("Review, then Place order"), payButton: true })).toMatch(/reads like a checkout/);
    // A footer's "Payment methods" alone is not a checkout.
    expect(looksLikeCheckout(["https://shop.example/a"], page("Payment methods we take"))).toBe(false);
    expect(looksLikeCheckout(["https://shop.example/a"], { ...page(""), payButton: true })).toMatch(/button that pays/);
    expect(PAY_BUTTON.test("Place order")).toBe(true);
    expect(PAY_BUTTON.test("Pay $12.00")).toBe(true);
    expect(PAY_BUTTON.test("Payment methods")).toBe(false);
    expect(looksLikeCheckout([], page("The weather in Lisbon"))).toBe(false);
    expect(looksLikeCheckout(["https://shop.example/buy/now"], undefined)).toMatch(/checkout or payment page/);
    expect(looksLikeCheckout([], { text: "", cardField: false, payFrame: true })).toMatch(/payment provider/);
    expect(PAY_FRAMES.test("https://js.stripe.com/v3/elements-inner-card.html")).toBe(true);
    expect(PAY_FRAMES.test("https://www.youtube.com/embed/x")).toBe(false);
  });

  it("finds the addresses a call's steps would open", () => {
    expect(addressesIn({ actions: [{ open: "https://a.example/pay" }, { click: "@e1" }, { goto: "b.example" }] })).toEqual(["https://a.example/pay", "b.example"]);
  });
});

describe("checkoutVerdict", () => {
  it("fails closed: a page that could not be read holds back a step that touches it", () => {
    expect(checkoutVerdict(["https://a.example/"], undefined, true)).toMatch(/could not read the page/);
    expect(checkoutVerdict(["https://a.example/"], undefined, false)).toBe(false);
    expect(checkoutVerdict([], null, true)).toBe(false);
    expect(checkoutVerdict(["https://a.example/checkout"], undefined, false)).toMatch(/checkout/);
    expect(checkoutVerdict([], { text: "Pay now", cardField: false, payButton: true }, true)).toMatch(/reads like a checkout/);
    expect(checkoutVerdict([], { text: "Pay now", cardField: false }, true)).toBe(false);
  });
});

const CONTAINED_BEYOND = "nothing narrower than the container holds the network";
/** The turn judged a call and found nothing beyond its rules, inside its own folder. */
const clean = { judged: { beyond: null, reached: false, checkout: null } };
/** A path inside the asking chat's own folder with nothing there yet. */
const fresh = { ...clean, place: { inHome: true, exists: false } };

describe("barOf, an allow-list", () => {
  it("lets a key approve only a new file or folder in the chat's own folder, from an untainted turn that judged it", () => {
    expect(barOf("files.write", { path: "notes/plan.md" }, fresh)).toBeNull();
    expect(barOf("files.mkdir", { path: "notes/old" }, fresh)).toBeNull();
  });

  it("bars a new file whose words pay or name an amount, as money", () => {
    for (const content of ["Order 20 kg of flour for $34.80", "Pay the mill on Friday", "card number", "12,50 EUR"]) expect(barOf("files.write", { path: "notes/plan.md", content }, fresh), content).toEqual({ reason: "names a payment or an amount", category: "money" });
    expect(barOf("files.mkdir", { path: "notes/checkout" }, fresh)?.category).toBe("money");
    expect(barOf("files.write", { path: "notes/plan.md", content: "Rye, brioche and rolls" }, fresh)).toBeNull();
  });

  it("bars a copy asked again from Runs, however keyable the first was", () => {
    expect(barOf("files.write", { path: "notes/plan.md" }, { ...fresh, again: true })).toEqual({ reason: "was asked again from Runs", category: "other" });
  });

  it("bars it when something is there, outside the chat's folder, after reading outside text, or never judged", () => {
    expect(barOf("files.write", { path: "notes/plan.md" }, { ...clean, place: { inHome: true, exists: true } })).toEqual({ reason: "replaces a file that is there", category: "deletes" });
    expect(barOf("files.write", { path: "../x" }, { ...clean, place: { inHome: false, exists: false } })?.category).toBe("other");
    expect(barOf("files.write", { path: "notes/plan.md" }, { ...fresh, tainted: true })?.reason).toMatch(/reading what you did not write/);
    expect(barOf("files.write", { path: "notes/plan.md" }, { place: { inHome: true, exists: false } })?.category).toBe("unknown");
    expect(barOf("files.write", { path: "notes/plan.md" }, clean)?.category).toBe("unknown");
    expect(barOf("files.mv", { from: "a", to: "b" }, { judged: { beyond: "replaces a file that is there", reached: false, checkout: null } })?.category).toBe("deletes");
    expect(barOf("files.write", { path: "x" }, { judged: { beyond: null, reached: true, checkout: null }, place: { inHome: true, exists: false } })?.category).toBe("other");
  });

  it("leaves to the button a shell line, an edit, a read and a fetch, however clean", () => {
    for (const [tool, input] of [["shell.run", { command: "ls" }], ["files.edit", { path: "a.md" }], ["files.read", { path: "a.md" }], ["files.ls", { path: "." }], ["http.fetch", { url: "https://example.com/" }]] as const) {
      expect(barOf(tool, input, fresh), tool).not.toBeNull();
    }
  });

  it("bars every step on a page, every server's tool, and what it does not name", () => {
    expect(barOf("browser.act", { actions: [{ click: "e12" }] }, clean)?.category).toBe("other");
    expect(barOf("browser.eval", { code: "x" }, clean)?.category).toBe("other");
    expect(barOf("mcp.agent-browser.agent_browser_click", { ref: "e3" }, clean)?.category).toBe("other");
    expect(barOf("mcp.github.create_issue", {}, clean)).toEqual({ reason: "a tool KOS did not write", category: "unknown" });
    expect(barOf("memory.forget", { id: 1 }, clean)?.category).toBe("unknown");
    expect(barOf("skills.run", { name: "x" }, clean)?.category).toBe("permanent");
  });

  it("says what kind of thing it bars where it can tell", () => {
    expect(barOf("secrets.fill", {}, clean)?.category).toBe("secret");
    expect(barOf("browser.act", { actions: [{ click: "e4" }] }, { judged: { beyond: null, reached: false, checkout: "acts on a page with a card field" } })).toEqual({ reason: "acts on a page with a card field", category: "money" });
    expect(barOf("browser.act", { open: "https://portal.example.com/checkout" })?.category).toBe("money");
    expect(barOf("mcp.stripe.create_invoice", {})?.category).toBe("unknown");
    expect(barOf("mcp.shop.buy_now", {})?.category).toBe("money");
    expect(barOf("mcp.github.merge_pull_request", {})?.category).toBe("unknown");
    expect(barOf("files.rm", { path: "a.txt" }, clean)?.category).toBe("deletes");
    expect(barOf("mcp.mail.send_email", {})?.category).toBe("sends");
    expect(barOf("http.fetch", { url: "https://api.stripe.com/v1/charges", method: "POST", body: "{}" })?.category).toBe("sends");
    expect(barOf("http.fetch", { url: "https://api.x.com/items/1", method: "DELETE" })?.category).toBe("deletes");
    expect(barOf("http.fetch", { url: "https://x.com/", body: "data" })?.category).toBe("sends");
    expect(barOf("systems.migrate", { sql: "DROP TABLE x" }, clean)?.category).toBe("deletes");
    expect(barOf("discord.make", { name: "x" }, clean)?.category).toBe("access");
    expect(barOf("discord.bind", { channel: "general" }, clean)?.category).toBe("access");
    expect(barOf("cron.schedule", {})).toEqual({ reason: "schedules work that runs later without you", category: "permanent" });
    expect(barOf("python.run", {}, { ...clean, beyond: CONTAINED_BEYOND })?.category).toBe("unknown");
    expect(barOf("files.read", {}, { ...clean, asked: "asked though the chat is in Auto: acts on a page with a card field" })?.category).toBe("money");
    expect(barOf("http.fetch", { url: "https://x.com/?d=private" }, fresh)?.category).toBe("unknown");
  });

  it("names a reason's kind by its words", () => {
    expect(["may spend money", "deletes a whole folder", "messages someone besides you", "lets people besides you see a channel", "commits code KOS runs from now on", "something new"].map((reason) => barCategoryOf(reason))).toEqual(["money", "deletes", "sends", "access", "permanent", "unknown"]);
    expect(["changes owner or mode recursively", "writes raw bytes with dd", "git push needs the network, which a line Auto runs does not have", "runs truncate, which a chat's Auto does not run unasked", "git switch that throws away changes", "runs curl, which a chat's Auto does not run unasked"].map((reason) => barCategoryOf(reason))).toEqual(["access", "deletes", "sends", "deletes", "deletes", "unknown"]);
  });

  it("warns of what may write over or move away what is there, or lands outside, and not of adding to it", () => {
    expect(["may write over files in “sub”", "may write over “*.txt”, a name only the shell knows", "moves away “old.md”", "writes “/etc/hosts”, outside the workspace", "may write through a link it places", "runs rm, which a chat's Auto does not run unasked"].map((reason) => barCategoryOf(reason))).toEqual(Array(6).fill("deletes"));
    expect(["adds to “old.md”", "copies “/etc/hosts”, from outside the workspace", "go running /x/y, a program outside the workspace"].map((reason) => barCategoryOf(reason))).toEqual(Array(3).fill("unknown"));
  });

  it("calls a command plain only when the asking chat's Auto would have run it, then and now", () => {
    const fit = { judged: { beyond: null, reached: false, checkout: null } };
    const kind = (command: string, facts: Parameters<typeof barOf>[2]): string | undefined => barOf("shell.run", { command }, facts)?.category;
    expect(barOf("shell.run", { command: "git status" }, fit)).toEqual({ reason: "runs a command on KOS's machine", category: "other", plain: true });
    expect(kind("git status", {})).toBe("unknown");
    expect(kind("git status", { ...fit, beyond: "runs a thing, which a chat's Auto does not run unasked" })).toBe("unknown");
    // Barred for the words it holds, which are not said to pay: they may be a file's.
    expect(barOf("shell.run", { command: "echo pay the invoice" }, fit)).toEqual({ reason: "names a payment or an amount", category: "other" });
    expect(barOf("shell.run", { command: "git checkout -b crust" }, fit)?.plain).toBe(true);
    // The rest of what is "other", and every other kind, is never plain.
    for (const facts of [{ ...fit, tainted: true }, { ...fit, again: true }, { ...fit, secret: true }, { judged: { ...fit.judged, reached: true } }, { ...fit, asked: "something new" }, {}]) expect(barOf("shell.run", { command: "git status" }, facts)?.plain).toBeUndefined();
    expect(barOf("browser.act", { actions: [] }, fit)?.plain).toBeUndefined();
    expect(kind("rm -rf menus", { judged: { ...fit.judged, beyond: "deletes recursively" } })).toBe("deletes");
  });
});

describe("a reading of a page, for a run held to it", () => {
  it("names a checkout only when it found one: not when it found none, and not when it could not be made", async () => {
    const { PAGE_UNCHECKED, PAGE_UNREAD, checkoutGate, checkoutVerdict, namesCheckout } = await import("./beyondauto.js");
    expect(namesCheckout("acts on a page with a card field")).toBe(true);
    for (const none of [undefined, "", PAGE_UNREAD, PAGE_UNCHECKED]) expect(namesCheckout(none)).toBe(false);
    // The verdict for a page that would not be read is the one the gate knows as unread.
    expect(checkoutVerdict([], undefined, true)).toBe(PAGE_UNREAD);
    // One step at a time, and a reading that throws is no pass.
    const asked: unknown[] = [];
    const gate = checkoutGate(async (input) => {
      asked.push(input);
      if (JSON.stringify(input).includes("boom")) throw new Error("page gone");
      return undefined;
    });
    expect(await gate({ click: "@e1" })).toBeUndefined();
    expect(await gate({ click: "boom" })).toBe(PAGE_UNCHECKED);
    expect(asked[0]).toEqual({ actions: [{ click: "@e1" }] });
  });
});

describe("a path inside a reason", () => {
  const over = (path: string): string => destructiveCommand(`echo x > ${path}`, () => true, () => false) as string;

  it("is quoted, on one line, its unseen characters shown and cut, so it never reads as KOS's words", () => {
    expect(over("/tmp/a”.It_only_reads")).toBe("overwrites “/tmp/a'.It_only_reads”");
    expect(over("a\u202etxt.md")).toBe("overwrites “a⟨U+202E⟩txt.md”");
    expect(over("n".repeat(5000)).length).toBeLessThan(80);
    const bar = barOf("shell.run", {}, { judged: { beyond: `line\none\u202e${"x".repeat(5000)}`, reached: false, checkout: null } })!;
    expect(bar.reason).toMatch(/^line one⟨U\+202E⟩x+…$/);
    expect(bar.reason.length).toBeLessThanOrEqual(200);
  });

  it("says nothing of the kind: the rule does", () => {
    for (const path of ["payroll.csv", "share.txt", "access.log"]) expect(barCategoryOf(over(path)), path).toBe("deletes");
    expect(barCategoryOf("presses “Share” on a form with payment fields")).toBe("money");
  });
});

describe("paysInWords", () => {
  it("reads through how a word or an amount is written", () => {
    for (const text of ["ｐａｙ the mill", "p\u200bay the mill", "pay_the_mill", "to-pay-now", "a\\nPay the mill", "5 €", "5€", "USD 50", "usd50", "20 dollars", "₹400", "400 ₹", "￥900", "3 euros"]) expect(paysInWords([text]), text).toBe(true);
  });

  it("leaves plain words alone", () => {
    for (const text of ["Rye, brioche and rolls", "payroll", "display", "20 kg of flour", "Audio 5", "menus/new-year.md", "2026-11-04"]) expect(paysInWords([text]), text).toBe(false);
  });
});
