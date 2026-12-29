import type { FailingJob } from "../api.js";
import type { Waiting } from "../inboxstate.js";

/**
 * What each thing that waits can have done to it, as one list: the buttons
 * of its pane, the few under a desk's pointer and a phone's held menu are all
 * drawn from here, so none offers what another does not know of. An ask's yes,
 * no and Always are its card's (AskCard), whose buttons the host words.
 */

export type ActionId = "ask.chat" | "ask.browser" | "ask.deny" | "failure.fix" | "failure.chat" | "failure.show" | "failure.dismiss" | "idea.accept" | "idea.dismiss";

export interface Action {
  id: ActionId;
  label: string;
  /** The one the pane leads with, or one that ends the thing. */
  tone?: "primary" | "danger";
  /** What it does is said in the pane, so it is offered there alone and in no menu over a row. */
  read?: true;
  run: () => void;
}

/** What the page lends the Inbox: everything here that happens somewhere else. */
export interface InboxPorts {
  openChat: (id: string) => void;
  openBrowser?: (() => void) | undefined;
  fixFailure: (failure: FailingJob) => void;
  showFailure: (key: string) => void;
}

/** What settles a row here, each telling the list that it was settled from it. */
export interface Settles {
  deny: (id: number) => void;
  dismissFailure: (key: string) => void;
  resolveIdea: (id: number, action: "accept" | "dismiss") => void;
}

/** The chat behind a thing, where it has one: the one that asked, or the one KOS is fixing a failure in. */
export function chatOf(w: Waiting | undefined): string | null {
  if (w?.kind === "ask") return w.ask.conversationId;
  if (w?.kind === "failure") return w.failure.fixing?.conversationId ?? null;
  return null;
}

export function actionsOf(w: Waiting, ports: InboxPorts, settles: Settles): Action[] {
  const chat = chatOf(w);
  if (w.kind === "ask") {
    const { id, tool, yours } = w.ask;
    return [
      ...(chat !== null ? [{ id: "ask.chat", label: "Open the chat", run: () => ports.openChat(chat) } as const] : []),
      // A handoff in the owner's Chrome is theirs already: KOS's window has nothing of it to show.
      ...(tool === "browser.handoff" && !yours && ports.openBrowser ? [{ id: "ask.browser", label: "Open the browser", run: ports.openBrowser } as const] : []),
      { id: "ask.deny", label: "Deny", tone: "danger", run: () => settles.deny(id) },
    ];
  }
  if (w.kind === "failure") {
    const f = w.failure;
    return [
      chat !== null ? { id: "failure.chat", label: "Open the chat", tone: "primary", run: () => ports.openChat(chat) } : { id: "failure.fix", label: "Put KOS on it", tone: "primary", run: () => ports.fixFailure(f) },
      { id: "failure.show", label: f.key.startsWith("cron:") ? "Open the schedule" : "Open the runs", run: () => ports.showFailure(f.key) },
      { id: "failure.dismiss", label: "Dismiss", tone: "danger", run: () => settles.dismissFailure(f.key) },
    ];
  }
  if (w.kind === "idea") {
    const { id, kind } = w.suggestion;
    return [
      // A piece of news has nothing to say yes to.
      ...(kind === "news" ? [] : [{ id: "idea.accept", label: "Do it", tone: "primary", read: true, run: () => settles.resolveIdea(id, "accept") } as const]),
      { id: "idea.dismiss", label: "Dismiss", tone: "danger", run: () => settles.resolveIdea(id, "dismiss") },
    ];
  }
  // A memory question's answers are its own component's (MemoryDecision), until Memory has a model.
  return [];
}
