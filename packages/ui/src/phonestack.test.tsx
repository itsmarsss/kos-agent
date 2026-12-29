// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { useRef, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { leavingCopy, usePhoneStack } from "./phonestack.js";

beforeEach(() => {
  // jsdom draws nothing: an animation that finishes at once.
  Element.prototype.animate = vi.fn(() => ({ finished: new Promise(() => {}) }) as unknown as Animation);
});
afterEach(() => {
  cleanup();
  window.location.hash = "";
});

describe("the leaving copy of a chat", () => {
  it("is inert and unread, has no ids, keeps what a field holds, and takes no frame or canvas with it", () => {
    const el = document.createElement("section");
    el.id = "chat";
    el.innerHTML = `<div id="box"><textarea></textarea><iframe src="about:blank"></iframe><canvas></canvas></div>`;
    el.querySelector("textarea")!.value = "half a sentence";
    const { copy } = leavingCopy(el);
    expect(copy.inert).toBe(true);
    expect(copy.getAttribute("aria-hidden")).toBe("true");
    expect(copy.classList.contains("is-leaving")).toBe(true);
    expect(copy.querySelectorAll("[id]").length + (copy.id ? 1 : 0)).toBe(0);
    expect(copy.querySelector("textarea")!.value).toBe("half a sentence");
    expect(copy.querySelector("iframe, canvas")).toBeNull();
  });

  it("keeps a heavy part's room as it sat, and its choices without touching the original's", () => {
    const el = document.createElement("section");
    el.innerHTML = `<iframe class="artifact-frame" style="position: absolute; top: 4px; display: block"></iframe><input type="radio" name="mode" value="a"><input type="radio" name="mode" value="b"><input type="checkbox"><select><option>one</option><option>two</option></select><input type="file">`;
    document.body.append(el);
    const [, b] = el.querySelectorAll<HTMLInputElement>('input[type="radio"]');
    b!.checked = true;
    el.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked = true;
    el.querySelector("select")!.value = "two";
    const { copy } = leavingCopy(el);
    document.body.append(copy);
    const room = copy.querySelector(".artifact-frame") as HTMLElement;
    expect(room.tagName).toBe("DIV");
    expect([room.style.position, room.style.top, room.style.display]).toEqual(["absolute", "4px", "block"]);
    const radios = copy.querySelectorAll<HTMLInputElement>('input[type="radio"]');
    expect(radios[1]!.checked).toBe(true);
    expect(radios[1]!.name).not.toBe("mode");
    expect(b!.checked).toBe(true);
    expect(copy.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true);
    expect(copy.querySelector("select")!.value).toBe("two");
    el.remove();
    copy.remove();
  });
});

function Stack({ shown }: { shown: boolean }): ReactElement {
  const layer = useRef<HTMLElement>(null);
  usePhoneStack(layer, true, shown, () => true);
  return (
    <div className="chats">
      <section className="chats-view" ref={layer}>a chat</section>
    </div>
  );
}

const step = (uaSlide: boolean): void => {
  const pop = new PopStateEvent("popstate");
  Object.defineProperty(pop, "hasUAVisualTransition", { value: uaSlide });
  window.dispatchEvent(pop);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
};

describe("Back from a phone's chat", () => {
  it("slides a copy of the chat off, taken once for the step", () => {
    const view = render(<Stack shown />);
    const chat = view.container.querySelector(".chats-view");
    const copies = vi.spyOn(Node.prototype, "cloneNode");
    step(false);
    // Each box is copied by itself: the chat's own, once.
    expect(copies.mock.contexts.filter((e) => e === chat)).toHaveLength(1);
    act(() => view.rerender(<Stack shown={false} />));
    expect(document.querySelector(".chats-view.is-leaving")).not.toBeNull();
    copies.mockRestore();
  });

  it("leaves the slide to Safari when Safari slides the page itself", () => {
    const view = render(<Stack shown />);
    step(true);
    act(() => view.rerender(<Stack shown={false} />));
    expect(document.querySelector(".chats-view.is-leaving")).toBeNull();
  });
});
