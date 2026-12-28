import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";

import { call, devtools, events, openPage, popup, until, workerSession, workerTarget } from "./extensionrig.js";

/**
 * The side panel as the extension's Chrome suites drive it: opened with a
 * chat in it, a recognizer and a microphone the test plays, and a Chrome that
 * answers the worker when the test lets it.
 */

export const extensionPage = async (path: string): Promise<string> => openPage(`chrome-extension://${new URL((await devtools.evaluate(popup, "location.href")) as string).host}${path}`);

/** The side panel, its empty chat started by the press of a thing to ask, or `unshown` by the same words typed before KOS shows any chat, and answered by KOS. */
export const chatting = async (unshown = false): Promise<string> => {
  const panel = await extensionPage("/panel.html");
  await until(() => events.some((e) => e.name === "chat.open"));
  if (!unshown) await call("chat.show", { conversation: null, title: "Chrome", messages: [] });
  // An empty chat offers a start, once KOS has shown that it is empty; pressing one says it to KOS.
  const ready = unshown ? "document.querySelector('.composer textarea:not(:disabled)')" : "document.querySelector('.chat-empty-ask')";
  for (let i = 0; i < 100 && !(await devtools.evaluate(panel, `!!${ready}`)); i++) await until(() => false, 100);
  if (unshown) {
    expect(await devtools.evaluate(panel, "document.querySelectorAll('.chat-empty-ask').length")).toBe(0);
    await devtools.evaluate(panel, `(() => { const ta = ${ready}; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, "Summarize this page"); ta.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await devtools.evaluate(panel, `${ready}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
  } else await devtools.evaluate(panel, `${ready}.click()`);
  await until(() => events.some((e) => e.name === "chat.send"));
  expect(events.find((e) => e.name === "chat.send")?.data).toMatchObject({ text: "Summarize this page", beside: { kind: expect.stringMatching(/page|other/) } });
  expect(await call("chat.show", { conversation: "chrome:owner", title: "Chrome", messages: [{ role: "you", text: "Summarize this page" }, { role: "kos", text: "It is a **shop**." }] })).toMatchObject({ ok: true });
  return panel;
};

export const MIC = "document.querySelector('.composer-right > .send[data-main]')";

/** A recognizer and a microphone played in the panel, so no test needs a real one: what Chrome's would say, said by the test through what this returns. */
export const hearing = async (panel: string): Promise<(words: string) => Promise<unknown>> => {
  await devtools.evaluate(
    panel,
    `(() => {
      window.__speech = [];
      window.__mic = "granted";
      window.webkitSpeechRecognition = class { constructor() { window.__speech.push(this); } start() {} stop() { this.onend?.(); } abort() {} };
      const real = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = (d) => (d.name === "microphone" ? Promise.resolve({ state: window.__mic }) : real(d));
    })()`,
  );
  return (words) => devtools.evaluate(panel, `void window.__speech.at(-1).onresult({ results: [[{ transcript: ${JSON.stringify(words)} }]] })`);
};

/** Every state the composer draws, kept when asked for (KOS_SNAPSHOT_DIR), in both themes, at a side panel's width. */
export const shooting = (panel: string) => async (name: string, width = 380): Promise<void> => {
  const shots = process.env["KOS_SNAPSHOT_DIR"];
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await toFront(panel);
  await devtools.send("Emulation.setDeviceMetricsOverride", { width, height: 520, deviceScaleFactor: 2, mobile: false }, panel);
  const was = await devtools.evaluate(panel, "document.documentElement.dataset.theme");
  for (const theme of ["dark", "light"]) {
    await devtools.evaluate(panel, `void (document.documentElement.dataset.theme = ${JSON.stringify(theme)})`);
    await until(() => false, 250);
    const shot = (await devtools.send("Page.captureScreenshot", { format: "png" }, panel)) as { data: string };
    writeFileSync(join(shots, `chrome-voice-${name}-${theme}.png`), Buffer.from(shot.data, "base64"));
  }
  await devtools.evaluate(panel, `void (document.documentElement.dataset.theme = ${JSON.stringify(was)})`);
  await devtools.send("Emulation.clearDeviceMetricsOverride", {}, panel);
};

export const toFront = async (page: string): Promise<unknown> =>
  devtools.send("Target.activateTarget", { targetId: ((await devtools.send("Target.getTargetInfo", {}, page)) as { targetInfo: { targetId: string } }).targetInfo.targetId });

/** What a panel's chat needs to be spoken and typed to while Chrome answers the worker only when the test lets it. */
export const slowed = async (panel: string) => {
  const names = (): string[] => events.map((e) => e.name).filter((n) => ["chat.send", "session.paused", "session.resumed"].includes(n));
  const sent = (): Record<string, unknown> | undefined => events.filter((e) => e.name === "chat.send").at(-1)?.data;
  await until(() => events.some((e) => e.name === "voice.ask"));
  expect(await call("chat.voice", { transcribe: false })).toMatchObject({ ok: true });
  const say = await hearing(panel);
  expect(await devtools.evaluate(popup, `chrome.runtime.sendMessage({ type: "settings", patch: { chromeSpeech: true } })`)).toMatchObject({ ok: true });
  for (let i = 0; i < 100 && !(await devtools.evaluate(panel, `!!${MIC}`)); i++) await until(() => false, 50);
  // What the worker asks Chrome is answered when the test lets it: the tabs, and the badge, after which the panel is told of the session.
  const background = await workerSession();
  await devtools.evaluate(background, `(() => { const slow = (on, name) => { const real = on[name].bind(on); let go = Promise.resolve(), open = () => {}; on[name] = (...a) => go.then(() => real(...a)); return { hold: () => void (go = new Promise((r) => (open = r))), letGo: () => open() }; }; globalThis.__tabs = slow(chrome.tabs, "query"); globalThis.__badge = slow(chrome.action, "setBadgeText"); })()`);
  const tell = (what: string): Promise<unknown> => devtools.evaluate(background, `void ${what}()`);
  const type = (words: string): Promise<unknown> =>
    devtools.evaluate(
      panel,
      `(() => { const ta = document.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, ${JSON.stringify(words)}); ta.dispatchEvent(new Event('input', { bubbles: true })); setTimeout(() => ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })), 50); })()`,
    );
  return { say, names, sent, tell, type };
};

/** The extension's worker stopped, as Chrome stops an idle one or a restart does: the next message starts it afresh from storage. */
export const restartWorker = async (): Promise<void> => {
  await devtools.send("Target.closeTarget", { targetId: await workerTarget() });
  await until(() => false, 300);
};
