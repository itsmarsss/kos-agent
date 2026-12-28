import {
  BindingGoneError,
  OWNER_ONLY,
  type ButtonPress,
  type ButtonPressHandler,
  type OutboundMessage,
  type PressResponder,
} from "../channels/types.js";
import type { Kernel } from "./kernel.js";

/**
 * What happens when someone presses a button KOS sent.
 *
 * A press is a message from a person, so it runs a turn in the conversation
 * the button came from and the answer goes back to whoever pressed. That is
 * the whole idea; the care is in the order, which the surface dictates:
 *
 * - The form first, if the button opens one. A surface will not show a form
 *   once the interaction has been acknowledged any other way.
 * - Then say the work has started, because a turn takes longer than a surface
 *   will hold someone on a spinner.
 * - Then the answer.
 *
 * This lived in the host, where nothing could test it, and had two defects in
 * as many days: the answer was discarded entirely, and then it was asked for
 * without saying which surface it was going to, so a card came back as prose.
 */

export interface PressHandlerDeps {
  kernel: Kernel;
  /**
   * The surface the press came from.
   *
   * Load-bearing rather than decorative: a turn that does not say where its
   * answer is going gets a card folded into text, which reaches the reader as
   * an embed spelled out in words.
   */
  channel: string;
  /** The owner's id on that surface, so a press by them reads as "you". */
  ownerRecipientId?: string;
}

/** The owner's press as its turn opens with it: `[you pressed "Done"]`, words of the harness's, not theirs. */
export const OWNER_PRESS = /^\[[^\]\n]+ pressed "/;

/** How a press is described to the agent: who, which button, what they typed. */
export function pressMessage(
  press: ButtonPress,
  route: { label: string; buttonId: string },
  values: Record<string, string> | undefined,
  ownerRecipientId?: string,
): string {
  const named =
    route.buttonId && route.buttonId !== route.label ? ` (${route.buttonId})` : "";
  const typed = Object.entries(values ?? {}).filter(([, v]) => v !== "");
  // A guest's press is named by the turn itself, which marks it as a
  // guest's; here it is only what was pressed.
  const who =
    ownerRecipientId && press.pressedBy === ownerRecipientId
      ? "you"
      : press.pressedBy;
  return [
    press.guest ? `pressed "${route.label}"${named}` : `[${who} pressed "${route.label}"${named}]`,
    ...typed.map(([name, value]) => `${name}: ${value}`),
  ].join("\n");
}

export function createPressHandler(deps: PressHandlerDeps): ButtonPressHandler {
  return async (press: ButtonPress, respond: PressResponder): Promise<void> => {
    const route = deps.kernel.presses.get(press.token);
    if (!route) {
      await respond.send({
        text: "That button is from a message too old to still be live.",
      });
      return;
    }
    // A guest's press runs in their place's room alone, and only for a
    // button of the room's own: one its chat or its project sent there. A
    // button from anywhere else is the owner's to press.
    const room = press.guest ? deps.kernel.roomForPress(route.conversationId, press.room, deps.channel, press.newIn) : undefined;
    if (press.guest && !room) {
      await respond.working({ ephemeral: true });
      await respond.send({ text: OWNER_ONLY });
      return;
    }
    const conversationId = room ?? route.conversationId;

    let filled: Record<string, string> | undefined;
    if (route.modal) {
      filled = await respond.openForm(route.modal);
      // Closed, or left open too long. Someone deciding not to answer is not
      // a turn to run on nothing.
      if (!filled) return;
    }

    // The owner's press is the owner in that chat.
    if (!press.guest) deps.kernel.takeUpQuick(conversationId);
    await respond.working({ ...(route.ephemeral ? { ephemeral: true } : {}) });

    /*
     * While the turn runs, notify goes back into this interaction rather than
     * to the owner's inbox. That is the only route to a private answer: a
     * surface can make an interaction response private and cannot make an
     * ordinary message private at all, so a card sent any other way would be
     * a public answer to a private button.
     *
     * Held rather than sent as it arrives. Sending immediately and then
     * sending the turn's reply too gave the presser the card and then a
     * paragraph restating it, as two messages under one header, the first
     * marked edited. One press, one answer.
     */
    const held: OutboundMessage[] = [];
    const close = deps.kernel.openReplySurface(conversationId, async (msg) => {
      held.push(msg);
    });
    let res;
    try {
      res = await deps.kernel.handleMessage(
        pressMessage(press, route, filled, deps.ownerRecipientId),
        {
          sessionId: conversationId,
          origin: "system",
          ...(press.guest ? { guest: press.guest } : {}),
          // Which surface the answer is for. Without it the turn cannot know
          // a card will be rendered, so it sends the words instead.
          channel: deps.channel,
        },
      );
    } catch (err) {
      // KOS is shown at work by now, so a chat deleted since is said rather than left at that.
      if (!(err instanceof BindingGoneError)) throw err;
      await respond.send({ text: err.message });
      return;
    } finally {
      // An interaction is good for minutes; a card sent into a stale one is a
      // card nobody sees.
      close();
    }

    /*
     * A message the agent sent is the answer, on its own.
     *
     * Nothing of the turn's reply is folded into it. By the time an agent has
     * composed a message it has said what it meant, and its reply text is
     * then a remark about having sent one -- which is what the reader got,
     * edited into their answer above the card.
     */
    const [first, ...rest] = held;
    await respond.send(first ?? { text: res.reply });
    // Anything else it sent still gets there, rather than being swallowed to
    // keep the count at one.
    for (const extra of rest) await respond.followUp(extra);
  };
}
