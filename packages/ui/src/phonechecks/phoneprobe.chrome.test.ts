import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CHROME, chromeDriver, needsChrome, startHost, type Driver, type Host } from "./harness.js";
import { DESKTOP, HOME, PHONE } from "./pages.js";
import type { PageFacts } from "./probe.js";
import { measure } from "./scan.js";

/** What the probe says of words a phone hides, on markup of its own in a real Chrome. */

const SR = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)";
const ICON = `<svg width="16" height="16" aria-hidden="true"><path d="M2 8h12"/></svg>`;
const MARKUP = `<main>
<button>${ICON}<span style="${SR}">Behind an icon</span></button>
<a href="#x">${ICON}<span style="${SR}">Behind a link's icon</span></a>
<button><span style="${SR}">With no icon</span></button>
<button>${ICON}<span style="display:none">Not kept at all</span></button>
<button style="visibility:hidden">${ICON}<span style="${SR}">Button out of sight</span></button>
<p>${ICON}<span style="${SR}">Outside a control</span></p>
<button>${ICON}<span style="display:inline-block;width:0;overflow:hidden">Cut to nothing</span></button>
</main>`;

needsChrome();
describe.skipIf(!CHROME)("the probe, in a real Chrome", () => {
  let host: Host;
  let driver: Driver;
  beforeAll(async () => {
    host = await startHost();
    driver = await chromeDriver();
  }, 60_000);
  afterAll(async () => {
    host?.close();
    await driver?.close();
  });

  it("takes hidden words for a control's name only where the control is seen and shows an icon", async () => {
    await driver.open(`${host.base}/#/usage`);
    const { texts } = await driver.evaluate<PageFacts>(`(async () => { while (!window.phoneProbe) await new Promise((r) => setTimeout(r, 40)); document.body.innerHTML = ${JSON.stringify(MARKUP)}; return window.phoneProbe.facts(); })()`);
    expect(texts.every((t) => t.hidden)).toBe(true);
    expect(texts.filter((t) => t.named).map((t) => t.text)).toEqual(["Behind an icon", "Behind a link's icon"]);
    expect(texts).toHaveLength(7);
  }, 30_000);

  it("waits out a page's loading, however long the same it looks", async () => {
    const seen = async (base: string): Promise<string[]> => (await measure(driver, base, [HOME], DESKTOP))[HOME]!.texts.filter((t) => t.region === "page" && !t.hidden).map((t) => t.text).sort();
    const soon = await seen(host.base);
    expect(soon).toContain("Map");
    expect(await seen(`${host.base}/late`)).toEqual(soon);
  }, 60_000);

  it("waits for a place kept for a read where it is drawn, and not where it is shut away", async () => {
    await driver.open(`${host.base}/#/usage`);
    const read = (style: string): Promise<string> => driver.evaluate(`(async () => { while (!window.phoneProbe) await new Promise((r) => setTimeout(r, 40)); document.body.innerHTML = '<main><section class="files" style="${style}"><i class="skeleton">.</i></section></main>'; window.READING = 0; return window.phoneProbe.reading(); })()`);
    expect(await read("")).toBe("files");
    expect(await read("display: none")).toBe("");
  }, 30_000);

  it("finds the words a blob's page hides on a phone in its shut panel, each of them in sight once that is opened", async () => {
    const WORDS = ["Everything KOS can do", "Reports each run", "Shared memory", "Thinking model"];
    const hidden = (await measure(driver, host.base, ["/blobs/recap"], PHONE))["/blobs/recap"]!.texts;
    for (const word of WORDS) expect(hidden.filter((t) => t.text === word).map((t) => t.hidden), word).toEqual(["display-none"]);
    const where = (): Promise<{ word: string; panel: boolean; seen: boolean }[]> => driver.evaluate(`${JSON.stringify(WORDS)}.flatMap((word) => [...document.querySelectorAll("main *")].filter((e) => !e.childElementCount && e.textContent.trim() === word).map((e) => { e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { word, panel: !!e.closest(".project-panel"), seen: r.width > 0 && !!at && (at === e || e.contains(at) || at.contains(e)) }; }))`);
    expect(await where()).toEqual(WORDS.map((word) => ({ word, panel: true, seen: false })));
    await driver.evaluate(`new Promise((r) => { document.querySelector(".chats-panel-toggle").click(); setTimeout(r, 1200); })`);
    expect(await where()).toEqual(WORDS.map((word) => ({ word, panel: true, seen: true })));
    await driver.viewport(DESKTOP);
  }, 60_000);

  it("tells what slides in from what its reads lay out again as they land", async () => {
    // Each answer to the press: three reads 150 ms apart, a transition, a script's own steps.
    const answers = {
      reads: `for (const n of [1, 2, 3]) setTimeout(() => box.insertAdjacentHTML("beforeend", '<p style="height:160px;margin:0">Read</p>'), n * 150);`,
      transition: `box.style.transform = "translateX(300px)"; box.offsetWidth; box.style.transition = "transform 300ms"; box.style.transform = "none";`,
      script: `let at = 160; const step = () => { box.style.marginLeft = at + "px"; if ((at -= 2) >= 0) requestAnimationFrame(step); }; step();`,
    };
    const told: Record<string, unknown> = {};
    for (const [how, answer] of Object.entries(answers)) {
      await driver.open(`${host.base}/#/usage`);
      told[how] = await driver.evaluate(`(async () => {
        while (!window.phoneProbe) await new Promise((r) => setTimeout(r, 40));
        document.body.innerHTML = '<main><button style="width:100px;height:44px">Go</button></main>';
        document.querySelector("button").onclick = () => { const box = document.createElement("section"); box.style.cssText = "width:300px;min-height:300px"; box.textContent = "Here"; document.querySelector("main").append(box); ${answer} };
        const { kind, moved, slid } = await window.phoneProbe.act("main button");
        return { kind, moved, slid };
      })()`);
    }
    expect(told).toEqual({ reads: { kind: "content", moved: true, slid: false }, transition: { kind: "content", moved: true, slid: true }, script: { kind: "content", moved: true, slid: true } });
  }, 60_000);
});
