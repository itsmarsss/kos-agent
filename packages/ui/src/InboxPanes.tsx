import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactElement, type ReactNode, type Ref } from "react";

import {
  AlertIcon,
  ArchiveIcon,
  ASK_SETTLE_MS,
  BoltIcon,
  ChatIcon,
  CloseIcon,
  Countdown,
  DetailPane,
  Facts,
  GlobeIcon,
  HandIcon,
  HiddenIcon,
  IconButton,
  MailIcon,
  NavIcon,
  PageIcon,
  PaneSection,
  ServerIcon,
  StatusChip,
  StepPicture,
  toast,
  useSteadyPress,
  When,
  WindowIcon,
  WrenchIcon,
  type AskPress,
  type PaneMode,
  type RowTone,
} from "@kos/kit";
import { errorWords, kindWord, usesSecret } from "@kos/shared";

import { api, type FailingJob, type PendingAction, type Suggestion } from "./api.js";
import { capWords } from "./blobstate.js";
import { buttonOnly, waitTitle, type WaitChip, type Waiting } from "./inboxstate.js";
import { PictureGallery } from "./Lightbox.js";
import { MemoryDecision } from "./MemoryPage.js";
import { PendingAsk } from "./PendingAsk.js";
import { Signed } from "./signed.js";

/**
 * What a row of the Inbox opens: the ask itself, a memory question, a
 * failure, a suggestion, each with the buttons that settle it. And each
 * row's lead, by what it touches, so a row and its pane are marked alike.
 */

/** The lead an ask's row and pane carry: what it touches. */
export function askMark(tool: string, args: string): ReactElement {
  if (tool === "browser.handoff") return <HandIcon size={16} title="" />;
  if (usesSecret(tool, args)) return <HiddenIcon size={16} title="" />;
  if (tool.startsWith("computer.")) return <WindowIcon size={16} title="" />;
  if (/^files\.(delete|rm|remove|trash)$/.test(tool)) return <ArchiveIcon size={16} title="" />;
  if (tool.startsWith("files.")) return <PageIcon size={16} title="" />;
  if (tool === "shell.run" || tool === "python.run") return <BoltIcon size={16} title="" />;
  if (/^(notify\.|mcp\.[^.]+\.(send_email|email_send))/.test(tool)) return <MailIcon size={16} title="" />;
  if (tool.startsWith("mcp.")) return <ServerIcon size={16} title="" />;
  return <GlobeIcon size={16} title="" />;
}

/** A row's lead and its tint: a delete on the danger's, any other ask only its button decides on the warn's. */
export function leadOf(w: Waiting): { lead: ReactElement; tone: RowTone } {
  if (w.kind === "ask") {
    const tone: RowTone = w.ask.barred?.category === "deletes" || /^files\.(delete|rm|remove|trash)$/.test(w.ask.tool) ? "danger" : buttonOnly(w.ask) ? "warn" : "accent";
    return { lead: askMark(w.ask.tool, w.ask.args), tone };
  }
  if (w.kind === "memory") return { lead: <NavIcon name="memory" />, tone: "violet" };
  if (w.kind === "failure") return { lead: <AlertIcon size={16} title="" />, tone: "danger" };
  return { lead: <WrenchIcon size={16} title="" />, tone: "muted" };
}

function Mark({ w }: { w: Waiting }): ReactElement {
  const { lead, tone } = leadOf(w);
  return (
    <span className="list-row-tile inbox-mark" data-tone={tone}>
      {lead}
    </span>
  );
}

/**
 * A row's Deny, under the pointer: a press counts only once the row has sat
 * still a moment, as a card's does, so a list that shifts cannot hand it to
 * the ask that slid under the pointer.
 */
export function RowDeny({ ask, title, busy, onDeny }: { ask: PendingAction; title: string; busy: boolean; onDeny: (id: number) => void }): ReactElement {
  const button = useRef<HTMLButtonElement>(null);
  const steady = useSteadyPress(button, ASK_SETTLE_MS, ask.id);
  return (
    <IconButton ref={button} tone="bare" label={`Deny ${title}`} disabled={busy} onClick={() => steady() && onDeny(ask.id)}>
      <CloseIcon size={13} title="" />
    </IconButton>
  );
}

/** A row's way to the chat behind it. */
export function RowChat({ title, onOpen }: { title: string; onOpen: () => void }): ReactElement {
  return (
    <IconButton tone="bare" label={`Open the chat for ${title}`} onClick={onOpen}>
      <ChatIcon size={14} />
    </IconButton>
  );
}

interface PaneBase {
  mode: PaneMode;
  chip: WaitChip | null;
  onClose: () => void;
  onOpenChat: (id: string) => void;
}

/** A pane's state, once: under its title, where a long title keeps its line, or in a phone's bar. */
function chipProps({ chip, mode }: Pick<PaneBase, "chip" | "mode">): { desc?: ReactNode; status?: WaitChip } {
  if (!chip) return {};
  return mode === "page" ? { status: chip } : { desc: <StatusChip tone={chip.tone} word={chip.word} exact={chip.exact} quiet /> };
}

/** A key and what it does, kept on one line. */
function KeyHint({ keys, children }: { keys: readonly string[]; children: ReactNode }): ReactElement {
  return (
    <span className="inbox-key">
      {keys.map((k) => (
        <kbd key={k} className="keycap">
          {k}
        </kbd>
      ))}{" "}
      {children}
    </span>
  );
}

/** The pane's press for a key: it decides only the ask it names. */
export interface AskKeyPress {
  press: (id: number, approved: boolean) => void;
}

export interface AskPaneProps extends PaneBase {
  w: Extract<Waiting, { kind: "ask" }>;
  deciding: ReadonlySet<number>;
  onDecide: (id: number, approved: boolean, remember?: boolean, code?: string, keyed?: boolean) => void;
  onOpenBrowser?: (() => void) | undefined;
  /** The open ask's press, named by the ask it decides, for the page's keys. */
  pressRef: Ref<AskKeyPress | null>;
  /** What the last key pressed here came to, when it did not decide. */
  keyNote: string | null;
}

/**
 * An ask, open: the kit's AskCard under the pane's head, which names it in
 * KOS's few words and says who asks and when; the card says what it does;
 * then the keys that work on it now; then when it lapses, unless the head
 * says how long is left. As the page, on a phone, the card draws its title
 * even where the bar has the same words, since the bar cuts a long one.
 */
export function AskPane({ w, mode, chip, onClose, onOpenChat, deciding, onDecide, onOpenBrowser, pressRef, keyNote }: AskPaneProps): ReactElement {
  const a = w.ask;
  const title = waitTitle(w);
  // What the card's press does now: a cut ask has no yes until its Details are open.
  const [works, setWorks] = useState({ yes: false, no: false });
  const onPresses = useCallback((yes: boolean, no: boolean) => setWorks({ yes, no }), []);

  // A key decides this ask only when it names this ask: never one that has since taken its place.
  const card = useRef<AskPress | null>(null);
  useImperativeHandle(pressRef, () => ({
    press: (id, approved) => {
      if (id === a.id) card.current?.press(approved);
    },
  }));
  return (
    <DetailPane
      title={title}
      mark={<Mark w={w} />}
      sub={
        <>
          {capWords(a.asker ?? "KOS", 60)} asks · #{a.id} · <When at={a.requestedAt} />
        </>
      }
      {...chipProps({ chip, mode })}
      mode={mode}
      backLabel="Inbox"
      onClose={onClose}
      {...(a.conversationId
        ? {
            headActs: (
              <IconButton tone="bare" label="Open the chat" onClick={() => onOpenChat(a.conversationId!)}>
                <ChatIcon size={14} />
              </IconButton>
            ),
          }
        : {})}
    >
      <PaneSection>
        <PictureGallery>
          <PendingAsk
            ask={a}
            deciding={deciding}
            onDecide={onDecide}
            bare
            headless
            {...(mode === "page" ? {} : { under: title })}
            pressRef={card}
            onPresses={onPresses}
            extra={
              /* A handoff in the owner's Chrome is theirs already: KOS's window has nothing of it to show. */
              a.tool === "browser.handoff" && !a.yours && onOpenBrowser ? (
                <button type="button" className="btn" onClick={onOpenBrowser}>
                  Open the browser
                </button>
              ) : undefined
            }
          >
            {a.picture && <Signed url={`/api/approvals/${a.id}/picture`}>{(src) => <StepPicture src={src} alt="The page this would act on" caption={title} />}</Signed>}
          </PendingAsk>
        </PictureGallery>
      </PaneSection>
      {/* Keys are a desk's: said beside the list they work in. Over the list (a sheet) only what the last one came to. */}
      {(mode === "beside" || (mode === "sheet" && keyNote)) && (
        <PaneSection>
          <p className={`inbox-keys${keyNote ? " is-note" : ""}`} role="status">
            {keyNote ?? (
              <>
                {works.yes && <KeyHint keys={["a"]}>approve</KeyHint>}
                {works.no && <KeyHint keys={["d"]}>deny</KeyHint>}
                {a.conversationId && <KeyHint keys={["o"]}>open the chat</KeyHint>}
                <KeyHint keys={["j", "k"]}>move</KeyHint>
              </>
            )}
          </p>
        </PaneSection>
      )}
      {/* While the head has no state to say: an ask with time to spare. */}
      {!chip && a.expiresAt !== undefined && (
        <PaneSection label="Expires">
          <p className="inbox-pane-text">
            <Countdown until={a.expiresAt} lead="In" />, then it expires and does not run.
          </p>
        </PaneSection>
      )}
    </DetailPane>
  );
}

export function MemoryPane({ w, mode, chip, onClose, onResolved }: PaneBase & { w: Extract<Waiting, { kind: "memory" }>; onResolved: () => void }): ReactElement {
  return (
    <DetailPane
      title={waitTitle(w)}
      mark={<Mark w={w} />}
      sub={
        <>
          Memory · asked <When at={w.item.createdAt} />
        </>
      }
      {...chipProps({ chip, mode })}
      mode={mode}
      backLabel="Inbox"
      onClose={onClose}
    >
      <PaneSection>
        <MemoryDecision item={w.item} onResolved={onResolved} />
      </PaneSection>
    </DetailPane>
  );
}

export interface FailurePaneProps extends PaneBase {
  w: Extract<Waiting, { kind: "failure" }>;
  onFix: (f: FailingJob) => void;
  onShow: (key: string) => void;
  onDismiss: (key: string) => void;
}

export function FailurePane({ w, mode, chip, onClose, onOpenChat, onFix, onShow, onDismiss }: FailurePaneProps): ReactElement {
  const f = w.failure;
  const fixing = f.fixing;
  return (
    <DetailPane
      title={waitTitle(w)}
      mark={<Mark w={w} />}
      sub={
        <>
          Failing since <When at={f.since} />
        </>
      }
      {...chipProps({ chip, mode })}
      mode={mode}
      backLabel="Inbox"
      onClose={onClose}
      primary={
        fixing ? (
          <button type="button" className="btn btn--primary" onClick={() => onOpenChat(fixing.conversationId)}>
            Open the chat
          </button>
        ) : (
          <button type="button" className="btn btn--primary" onClick={() => onFix(f)}>
            Put KOS on it
          </button>
        )
      }
      actions={
        <>
          <button type="button" className="btn" onClick={() => onShow(f.key)}>
            {f.key.startsWith("cron:") ? "Open the schedule" : "Open the runs"}
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => onDismiss(f.key)}>
            Dismiss
          </button>
        </>
      }
      menu={[
        { label: f.key.startsWith("cron:") ? "Open the schedule" : "Open the runs", act: () => onShow(f.key) },
        { label: "Dismiss", act: () => onDismiss(f.key) },
      ]}
    >
      <PaneSection label="What went wrong">
        <p className="inbox-pane-text">{capWords(f.error ? errorWords(f.error) : "It failed and said nothing more.", 600)}</p>
      </PaneSection>
      <PaneSection>
        <Facts
          facts={[
            { label: "In a row", value: f.streak === 1 ? "Once" : `${f.streak} times` },
            { label: "Since", value: <When at={f.since} /> },
            { label: "Last", value: <When at={f.lastAt} /> },
          ]}
        />
      </PaneSection>
    </DetailPane>
  );
}

export interface IdeaPaneProps extends PaneBase {
  w: Extract<Waiting, { kind: "idea" }>;
  onSettled: () => void;
}

/** A suggestion: what a yes runs, in full, before it is pressed. Each press says how it went. */
export function IdeaPane({ w, mode, chip, onClose, onOpenChat, onSettled }: IdeaPaneProps): ReactElement {
  const s: Suggestion = w.suggestion;
  const busy = useRef(false);
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );
  const resolve = (action: "accept" | "dismiss"): void => {
    if (busy.current) return;
    busy.current = true;
    void api
      .resolveImprovement(s.id, action)
      .then((r) => {
        onSettled();
        if (action === "dismiss") toast.info(`Dismissed: ${waitTitle(w)}`);
        else if (r.conversationId) onOpenChat(r.conversationId);
      })
      .catch((err: unknown) => toast.error(err))
      .finally(() => {
        if (live.current) busy.current = false;
      });
  };
  const dismiss = (
    <button type="button" className="btn btn--ghost" onClick={() => resolve("dismiss")}>
      Dismiss
    </button>
  );
  return (
    <DetailPane
      title={waitTitle(w)}
      mark={<Mark w={w} />}
      sub={
        <>
          {s.kind === "news" ? "" : `Suggestion · ${kindWord(s.kind)} · `}
          <When at={s.createdAt} />
        </>
      }
      {...chipProps({ chip, mode })}
      mode={mode}
      backLabel="Inbox"
      onClose={onClose}
      {...(s.kind === "news"
        ? { primary: dismiss }
        : {
            primary: (
              <button type="button" className="btn btn--primary" onClick={() => resolve("accept")}>
                Do it
              </button>
            ),
            actions: dismiss,
            menu: [{ label: "Dismiss", act: () => resolve("dismiss") }],
          })}
    >
      <PaneSection>
        <p className="inbox-pane-text">{capWords(s.detail, 1000)}</p>
      </PaneSection>
      {s.action && (
        <PaneSection label="What it will do">
          <p className="inbox-pane-text inbox-pane-quote inbox-pane-whole">{s.action}</p>
        </PaneSection>
      )}
      {s.after && (
        <PaneSection>
          <p className="kos-ask-detached" role="note">
            {capWords(s.after, 400)}
          </p>
        </PaneSection>
      )}
      <PaneSection>
        <p className="inbox-pane-text inbox-pane-faint">Do it opens a chat that carries it out, with the usual approvals.</p>
      </PaneSection>
    </DetailPane>
  );
}
