import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { READY, call, devtools, events, openPage, popup, site, startExtension, stopExtension, until } from "../test/extensionrig.js";

/**
 * A turn's steps in the side panel, in a real Chrome against a KOS played
 * here: the chip says the step it is on, opens over the words under it
 * without moving, and stays open as its turn ends; a call that waits on the
 * owner is on its card alone, and one that never ran says so.
 * KOS_SNAPSHOT_DIR keeps a picture of each state, dark and light, at a side
 * panel's width. Skipped without a Chrome or a build.
 */

const Q = { role: "you", text: "What is still open for Friday?" };
const RUN = { role: "you", text: "Run the rollback test" };
const READ = { summary: "Read notes/plan.md" };
const LIST = { summary: "List notes" };
const CHECK = { summary: "Run the release checks", ms: 41_000 };
const ROLL = { summary: "Run: ./rollback.sh --box spare --release v2.3", end: "denied" };
const OPEN = { role: "kos", text: "Two things are open:\n\n1. **Release notes**: Ana has the draft\n2. **Rollback test**: not run since `v2.3`" };
const DONE = `› ${READ.summary} (done)\n› ${LIST.summary} (done)`;

describe.skipIf(!READY)("a turn's steps in the side panel", () => {
  beforeEach(startExtension, 60_000);
  afterEach(stopExtension);

  it("are one chip, open or not as the owner left it, and say only of a call that ran that it did", async () => {
    const panel = await openPage(`chrome-extension://${new URL((await devtools.evaluate(popup, "location.href")) as string).host}/panel.html`);
    const read = <T>(expression: string): Promise<T> => devtools.evaluate(panel, expression) as Promise<T>;
    const settles = async (expression: string, wanted: unknown, what: string): Promise<void> => {
      let got: unknown;
      for (let i = 0; i < 100; i++) {
        got = await read(expression);
        if (JSON.stringify(got) === JSON.stringify(wanted)) return;
        await until(() => false, 100);
      }
      expect(got, what).toEqual(wanted);
    };
    await openPage(`${site}/beside`);
    const { targetInfo } = (await devtools.send("Target.getTargetInfo", {}, panel)) as { targetInfo: { targetId: string } };
    await devtools.send("Target.activateTarget", { targetId: targetInfo.targetId });
    await devtools.send("Emulation.setDeviceMetricsOverride", { width: 380, height: 680, deviceScaleFactor: 2, mobile: false }, panel);
    const shots = process.env["KOS_SNAPSHOT_DIR"];
    const shoot = async (name: string): Promise<void> => {
      if (!shots) return;
      mkdirSync(shots, { recursive: true });
      const was = await read<string>("document.documentElement.dataset.theme");
      for (const theme of ["dark", "light"]) {
        await read(`void (document.documentElement.dataset.theme = ${JSON.stringify(theme)})`);
        await until(() => false, 700);
        const shot = (await devtools.send("Page.captureScreenshot", { format: "png" }, panel)) as { data: string };
        writeFileSync(join(shots, `chrome-380-${name}-${theme}.png`), Buffer.from(shot.data, "base64"));
      }
      await read(`void (document.documentElement.dataset.theme = ${JSON.stringify(was)})`);
    };
    const show = (messages: unknown[], more: Record<string, unknown> = {}): Promise<unknown> => call("chat.show", { conversation: "c1", chat: "c1", title: "Friday launch checklist", messages, takesChat: true, ...more });
    const status = (more: Record<string, unknown>): Promise<unknown> => call("chat.status", { chat: "c1", conversation: "c1", held: false, ...more });
    const SAYS = `[[...document.querySelectorAll(".steps-chip")].map((c) => c.getAttribute("aria-label")), [...document.querySelectorAll(".steps-row")].map((r) => r.innerText.replace(/\\s+/g, " ").trim()), document.querySelector(".working-what")?.textContent ?? null]`;
    const press = (): Promise<unknown> => read(`void document.querySelector(".steps-chip").click()`);
    const TOP = `document.querySelector(".steps-chip").getBoundingClientRect().top`;

    await until(() => events.some((e) => e.name === "chat.open"));
    await show([Q]);
    await status({ taken: true, said: Q.text, since: Date.now() - 12_000 });
    await status({ said: Q.text, story: `${DONE}\n› ${CHECK.summary} · 9.4s so far` });
    await settles(SAYS, [["Steps, now: Run the release checks"], [], "Working"], "at work");
    await shoot("running");
    await press();
    await settles(`[...document.querySelectorAll(".steps-chip")].map((c) => [c.getAttribute("aria-label"), c.getAttribute("aria-expanded")])`, [["3 steps", "true"]], "at work, open");
    // Its time counts on from what the line said, though no line comes.
    await until(() => false, 1_200);
    expect(Number(/(\d+)s$/.exec((await read<string[][]>(SAYS))[1]![2]!)?.[1])).toBeGreaterThanOrEqual(10);
    await shoot("running-open");

    // The turn ends: the chip is the same one, where it was and open.
    await read(`void (window.chip = document.querySelector(".steps-chip"), window.tops = [], (function look() { window.tops.push(${TOP}); requestAnimationFrame(look); })())`);
    await show([Q, { role: "steps", steps: [READ, LIST, CHECK] }, OPEN]);
    await status({ said: Q.text, story: null });
    await settles(SAYS, [["3 steps"], ["Read notes/plan.md", "List notes", "Run the release checks 41s"], null], "over");
    await until(() => false, 600);
    expect(await read(`[window.chip === document.querySelector(".steps-chip"), new Set(window.tops).size]`)).toEqual([true, 1]);
    // The chip, the rows' words and KOS's under them: one line down the left.
    expect(new Set(await read<number[]>(`[document.querySelector(".steps-chip").getBoundingClientRect().left, ...[...document.querySelectorAll('.steps-row-words, .msg--kos')].map((e) => { const t = document.createTreeWalker(e, NodeFilter.SHOW_TEXT).nextNode(), r = document.createRange(); r.selectNodeContents(t); return Math.round(r.getBoundingClientRect().left * 10) / 10; })]`)).size).toBe(1);
    await shoot("done-open");
    await press();
    await settles(`[document.querySelector(".steps-rows") === null, new Set(window.tops).size]`, [true, 1], "shut, the chip where it was");
    await shoot("done");

    const failed = [Q, { role: "steps", steps: [READ, LIST, { summary: CHECK.summary, ms: 12_000, failed: true }] }, { role: "kos", text: "The checks stopped: there is no box named spare." }];
    await show(failed);
    await settles(SAYS, [["3 steps, 1 failed"], [], null], "a failure, as a KOS from before `end` says it");
    await shoot("failed");
    await press();
    await settles(`document.querySelectorAll(".steps-row-end").length`, 1, "its word");
    await shoot("failed-open");
    await press();

    // Held on the owner: on its card, and nowhere else. KOS's sentence for the surfaces without cards is not said beside it.
    const asked = [Q, { role: "steps", steps: [READ, LIST] }, OPEN, RUN];
    await show(asked, { notice: { text: "Waiting on you: shell.run needs approval. I will carry on as soon as you decide.", said: RUN.text, waiting: true } });
    await status({ said: RUN.text, waiting: "approval", story: `${DONE}\n› ${ROLL.summary} · waiting on you` });
    await call("chat.ask", { chat: "c1", approval: { id: "a1", tool: "shell.run", title: ROLL.summary, expiresAt: Date.now() + 30 * 60_000 } });
    await settles(`[[...document.querySelectorAll(".steps-chip")].map((c) => c.getAttribute("aria-label")), document.querySelectorAll(".working").length, document.querySelectorAll(".kos-ask").length, document.body.innerText.includes("carry on")]`, [["2 steps", "2 steps"], 0, 1, false], "asking");
    await shoot("asking");

    await call("chat.settled", { approval: "a1" });
    await show([...asked, { role: "steps", steps: [ROLL] }, { role: "kos", text: "I left the rollback test alone." }]);
    await status({ said: RUN.text, story: null });
    await settles(`[...document.querySelectorAll(".steps-chip")].map((c) => c.getAttribute("aria-label")).at(-1)`, "1 step, Denied", "denied");
    await shoot("denied");
    await read(`void [...document.querySelectorAll(".steps-chip")].at(-1).click()`);
    await settles(`[...document.querySelectorAll(".steps-row")].map((r) => r.innerText.replace(/\\s+/g, " ").trim())`, [`${ROLL.summary} Denied`], "denied, open");
    await shoot("denied-open");
  }, 120_000);
});
