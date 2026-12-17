import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";

import {
  CHANNEL_TOKEN,
  COMMAND_NAMES,
  displayMathAt,
  fenceAt,
  instantOf,
  listAt,
  MATH,
  mathOf,
  type MdList,
  MENTION_SOURCE,
  mentionIdOf,
  parseBlock,
  refLabel,
  readerTime,
  startsList,
  styleOf,
  TIME_TOKEN,
} from "@kos/shared";

import { TimeCard } from "./ChatTime.js";
import { CodeBlock } from "./CodeBlock.js";
import { Face } from "./Face.js";
import { KosBlockView, type BlockText } from "./KosBlock.js";
import { Tex } from "./Tex.js";
import { Tooltip } from "./Tooltip.js";

/**
 * A small markdown renderer for chat, the one the dashboard and KOS for
 * Chrome both draw KOS's words with.
 *
 * It builds React elements rather than HTML strings, so agent-authored text
 * can never inject markup: there is no dangerouslySetInnerHTML to get wrong.
 * The subset is what a conversation actually uses -- emphasis, code, lists,
 * quotes, headings, tables, links, LaTeX math -- and anything unrecognised
 * stays literal text rather than disappearing. Where a reference goes is the
 * surface's to say (RefLinks): the dashboard routes it to its own pages, and
 * a surface with none draws it as a chip that goes nowhere.
 */

/**
 * A reference the owner wrote with @, and a slash command.
 *
 * Rendered as chips so they read as things rather than as punctuation in the
 * middle of a sentence, and coloured by kind so a file is distinguishable from
 * a project at a glance.
 */
// An id may hold colons after its first segment: a chat is "cmv…:owner" and
// a blob's job is "blob:briefing", and stopping at the colon made a chip of
// the first half with the rest left dangling.
const MENTION = new RegExp(MENTION_SOURCE);
/*
 * Built from the shared list rather than spelled out here. The private copy
 * went stale: /compact, /clear and /tools were added to the harness and the
 * renderer never learned them, so they were not recognised as commands.
 */
const COMMAND = new RegExp(`(^|\\s)(/(?:${COMMAND_NAMES.join("|")}))\\b`);

/**
 * What to call a reference, where the surface knows.
 *
 * A chat and an agent are addressed by id, and an id is not a name: a chip
 * reading "cmtjz26wu1:owner" tells the reader nothing. Whoever is rendering
 * usually has the list to hand, so they can supply the words.
 */
interface NameSource {
  resolve: (kind: string, id: string) => string | undefined;
  /** Where a reference opens when it is no page of the dashboard: a channel, on Discord. */
  hrefOf?: (kind: string, id: string) => string | undefined;
}

const Names = createContext<NameSource | null>(null);

/**
 * Where a reference goes when it is clicked, as the surface routes it: an
 * href, and for a kind the surface opens in place (a tab, in the dashboard's
 * browser window) the handler that does, true when it did.
 */
export interface RefLinks {
  hrefOf(kind: string, id: string): string;
  open?(kind: string, id: string): boolean;
}

export const RefLinks = createContext<RefLinks | null>(null);

export function MentionNames({
  resolve,
  hrefOf,
  children,
}: {
  resolve: (kind: string, id: string) => string | undefined;
  hrefOf?: (kind: string, id: string) => string | undefined;
  children: ReactNode;
}): ReactElement {
  // The same value while the namers are, so every mention under it is not drawn again on each render above.
  const value = useMemo(() => (hrefOf ? { resolve, hrefOf } : { resolve }), [resolve, hrefOf]);
  return <Names.Provider value={value}>{children}</Names.Provider>;
}

/**
 * A Discord channel named in words, as a chip when the view knows a channel
 * of that name, and as the words it was otherwise: "#3" in "fix #3" is not a
 * channel, and a chip to nowhere would say it was.
 */
function ChannelChip({ name, raw }: { name: string; raw: string }): ReactElement {
  const names = useContext(Names);
  const label = names?.resolve("channel", name);
  if (label === undefined) return <>{raw}</>;
  const href = names?.hrefOf?.("channel", name);
  if (!href) {
    return (
      <span className="chip-ref chip-ref--channel" title={`channel: ${name}`}>
        <span className="chip-label">{label}</span>
      </span>
    );
  }
  return (
    <a className="chip-ref chip-ref--channel" href={href} title={`channel: ${name}, on Discord`} target="_blank" rel="noopener noreferrer">
      <span className="chip-label">{label}</span>
    </a>
  );
}

/**
 * A mark per kind.
 *
 *
 * Seven kinds of reference in one colour scheme is four more than colour can
 * carry, and two of them (project and chat) sat on the same accent. Drawn
 * rather than emoji so they take the chip's own colour and line up with the
 * text beside them.
 */
export function KindMark({ kind }: { kind: string }): ReactElement | null {
  const paths: Record<string, string> = {
    project: "M3 7h6l2 2h10v10H3z",
    page: "M6 3h8l4 4v14H6zM14 3v4h4",
    file: "M7 3h7l4 4v14H7zM13 3v5h5",
    schedule: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
    chat: "M4 5h16v11H9l-5 4z",
    site: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c3 4 3 14 0 18M12 3c-3 4-3 14 0 18",
    // A blob: a person, kept.
    blob: "M12 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8M4 21c0-4 3.6-7 8-7s8 3 8 7",
    // A build: the robot it was drawn as when it was the only agent.
    build: "M8 4h8v4H8zM5 8h14v9H5zM9 12h.01M15 12h.01M12 4V2",
    // A browser window: a tab on a frame.
    tab: "M3 8h18M3 8V6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v2M3 8v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8",
    // An approval: a tick in a box.
    approval: "M4 4h16v16H4zM8 12l3 3 5-6",
  };
  const d = paths[kind];
  if (!d) return null;
  return (
    <svg
      className="chip-mark"
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

/**
 * A link to one of the owner's things, drawn as a reference in a message is:
 * its kind's mark and colour, then its name. A link with an href, a button
 * when it only opens in place, a plain chip with neither. Every page's link
 * to a project, a page, a site or a chat is one of these.
 */
export function RefChip({
  kind,
  mark,
  href,
  title,
  onClick,
  target,
  rel,
  children,
}: {
  kind: string;
  /** In place of the kind's mark: a blob's face. */
  mark?: ReactNode;
  href?: string;
  title?: string;
  onClick?: (e: MouseEvent<HTMLElement>) => void;
  target?: string;
  rel?: string;
  children: ReactNode;
}): ReactElement {
  const cls = `chip-ref chip-ref--${kind}`;
  const inside = (
    <>
      {mark ?? <KindMark kind={kind} />}
      <span className="chip-label">{children}</span>
    </>
  );
  if (href)
    return (
      <a className={cls} href={href} title={title} onClick={onClick} target={target} rel={rel}>
        {inside}
      </a>
    );
  if (onClick)
    return (
      <button type="button" className={cls} title={title} onClick={onClick}>
        {inside}
      </button>
    );
  return (
    <span className={cls} title={title}>
      {inside}
    </span>
  );
}

/**
 * One of the owner's things by kind and id, as an @ mention in a message is
 * drawn: a blob's face or the kind's mark, then its name (`MentionNames`
 * names it, its id when nothing does), leading to its page (`RefLinks`).
 * `plain` for a mention inside something that is itself a control (a
 * calendar block), which cannot hold a link: the same chip, not a link.
 */
export function Mention({ kind, id, plain = false }: { kind: string; id: string; plain?: boolean }): ReactElement {
  const names = useContext(Names);
  const links = useContext(RefLinks);
  // An approval's own name is its number; a run's, its name where the page knows it, else "Run #" and its number.
  // One line, with no format characters: a decoded file name can hold a bidi override or a line break.
  // Drawn as written; a chip cannot look on disk, so a file really named "a%20b" reads as "a b" here (MentionedFiles finds it).
  const label = refLabel(names?.resolve(kind, id) ?? (kind === "approval" ? `#${id}` : kind === "run" ? `Run #${id}` : id));
  const title = `${kind === "agent" ? "blob" : kind}: ${refLabel(id)}`;
  // A blob is a face, not a mark.
  const mark = kind === "blob" || kind === "agent" ? <Face seed={id} size={12} label={plain ? "" : `${id}'s face`} /> : undefined;
  // A kind the surface opens in place (a tab) is opened there; its href is only where it lands without that.
  const onClick = links?.open
    ? (e: MouseEvent): void => {
        if (links.open?.(kind, id)) e.preventDefault();
      }
    : undefined;
  return (
    <RefChip kind={kind} mark={mark} {...(plain ? {} : { title })} {...(links && !plain ? { href: links.hrefOf(kind, id), onClick } : {})}>
      {label}
    </RefChip>
  );
}

/**
 * A time on the reader's own clock.
 *
 * `<t:2026-10-19T07:30:R>` is read in this browser's zone and shown the way
 * Discord shows its own token: "in 3 hours", or the date and time in the
 * style asked for, with the full date in a card on hover, focus or a tap,
 * in this reader's locale. A relative one keeps up
 * with the clock, so a message read later still says how far off it is.
 */
function Stamp({ value, letter, raw }: { value: string; letter: string | undefined; raw: string }): ReactElement {
  const seconds = instantOf(value);
  const style = styleOf(letter);
  const now = useNow(style === "R" ? 30_000 : 0);
  if (seconds === undefined) return <>{raw}</>;
  return (
    <Tooltip tip={<TimeCard seconds={seconds} />}>
      <time className="md-time" dateTime={new Date(seconds * 1000).toISOString()}>
        {readerTime(seconds, style, now)}
      </time>
    </Tooltip>
  );
}

/** The clock, re-read every `every` milliseconds; once when `every` is 0. */
function useNow(every: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!every) return undefined;
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

const BOLD_ITALIC = /(\*\*\*|___)(.+?)\1/;
const BOLD = /(\*\*|__)(.+?)\1/;
const ITALIC = /(?<![*\w])(\*|_)(?!\s)(.+?)(?<!\s)\1(?![*\w])/;
const STRIKE = /~~(.+?)~~/;
const CODE = /`([^`]+)`/;
const LINK = /\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/;
// A sentence's full stop or comma after an address is the sentence's, not the address's.
const BARE_URL = /(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)])/;

/** Ordered by precedence; code wins so `**x**` inside backticks stays literal, and math is next so `$a_1$` is not italics. */
const INLINE: Array<{
  re: RegExp;
  render: (m: RegExpExecArray, key: number) => ReactNode;
}> = [
  { re: CODE, render: (m, k) => <code key={k}>{m[1]}</code> },
  {
    re: MATH,
    render: (m, k) => {
      const { tex, display } = mathOf(m);
      return <Tex key={k} source={tex} display={display} />;
    },
  },
  {
    re: MENTION,
    render: (m, k) => (
      // Bracketed or plain, whichever branch matched, read as the name it
      // stands for: a file's real name, not the %20 a model wrote for its space.
      <Mention key={k} kind={m[1] ?? ""} id={mentionIdOf(m)} />
    ),
  },
  {
    re: COMMAND,
    render: (m, k) => (
      <Fragment key={k}>
        {m[1]}
        <span className="chip-ref chip-ref--command">{m[2]}</span>
      </Fragment>
    ),
  },
  { re: TIME_TOKEN, render: (m, k) => <Stamp key={k} value={m[1] ?? ""} letter={m[2]} raw={m[0]} /> },
  { re: CHANNEL_TOKEN, render: (m, k) => <ChannelChip key={k} name={m[1] ?? ""} raw={m[0]} /> },
  {
    re: LINK,
    render: (m, k) => (
      <a key={k} href={m[2]} target="_blank" rel="noopener noreferrer">
        {m[1]}
      </a>
    ),
  },
  { re: BOLD_ITALIC, render: (m, k) => <strong key={k}><em>{inline(m[2] ?? "")}</em></strong> },
  { re: BOLD, render: (m, k) => <strong key={k}>{inline(m[2] ?? "")}</strong> },
  { re: ITALIC, render: (m, k) => <em key={k}>{inline(m[2] ?? "")}</em> },
  { re: STRIKE, render: (m, k) => <del key={k}>{inline(m[1] ?? "")}</del> },
  {
    re: BARE_URL,
    render: (m, k) => (
      <a key={k} href={m[1]} target="_blank" rel="noopener noreferrer">
        {m[1]}
      </a>
    ),
  },
];

/**
 * Apply inline rules, recursing into what each one wraps.
 *
 * The earliest match in the text wins, not the first rule that matches
 * anywhere. Taking the first rule broke a bold span that held a code span:
 * code has precedence, so it matched the backticks in the middle and split
 * the bold around them, and the `**` were left on the page. Position decides;
 * precedence only breaks a tie, which keeps `**x**` inside backticks literal
 * because the code span starts first.
 */
function inline(text: string, keySeed = 0): ReactNode[] {
  let best: { rule: (typeof INLINE)[number]; match: RegExpExecArray } | null = null;
  for (const rule of INLINE) {
    const match = rule.re.exec(text);
    if (!match) continue;
    if (!best || match.index < best.match.index) best = { rule, match };
  }
  if (!best) return [text];
  const { rule, match } = best;
  const before = text.slice(0, match.index);
  const after = text.slice(match.index + match[0].length);
  return [
    ...(before ? inline(before, keySeed + 1) : []),
    rule.render(match, keySeed),
    ...(after ? inline(after, keySeed + 2) : []),
  ];
}

interface Block {
  render(key: number): ReactElement;
}

/** A list, each item read as blocks of its own: its words, a list under it, a code block, a formula. */
function ListView({ list }: { list: MdList }): ReactElement {
  const Tag = list.ordered ? "ol" : "ul";
  return (
    <Tag className="md-list" {...(list.ordered && list.start !== 1 ? { start: list.start } : {})}>
      {list.items.map((item, n) => (
        <li key={n}>{blocks(item.body).map((b, k) => b.render(k))}</li>
      ))}
    </Tag>
  );
}

const SUBTEXT = /^\s*-#\s+/;

/** Group lines into blocks, respecting fenced code. */
function blocks(source: string): Block[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const out: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";

    // A fence runs to its close, or to the end of a reply still arriving. A
    // typed block (kos:<kind>) is drawn as its kind; a malformed one, as the
    // code block it would otherwise be.
    const fence = fenceAt(lines, i);
    if (fence) {
      const lang = fence.lang;
      const body = fence.body.join("\n");
      const block = parseBlock(fence.info, fence.body);
      i = fence.next;
      out.push({
        render: (k) =>
          block ? (
            <KosBlockView key={k} block={block} closed={fence.closed} text={BLOCK_TEXT} />
          ) : (
            <CodeBlock key={k} code={body} {...(lang ? { lang } : {})} />
          ),
      });
      continue;
    }

    const math = displayMathAt(lines, i);
    if (math) {
      out.push({
        render: (k) => (
          <div key={k} className="md-math-block">
            <Tex source={math.tex} display />
          </div>
        ),
      });
      i = math.next;
      continue;
    }

    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      const level = (heading[1] ?? "#").length;
      const text = heading[2] ?? "";
      out.push({
        render: (k) => {
          const Tag = (["h3", "h4", "h5"] as const)[level - 1] ?? "h5";
          return <Tag key={k} className="md-h">{inline(text)}</Tag>;
        },
      });
      i++;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i] ?? "")) {
        body.push((lines[i] ?? "").replace(/^\s*>\s?/, ""));
        i++;
      }
      out.push({
        render: (k) => (
          <blockquote key={k} className="md-quote">
            {inline(body.join(" "))}
          </blockquote>
        ),
      });
      continue;
    }

    // A pipe table: a header row, a dashed separator, then body rows. Without
    // this an agent's comparison table arrived as a screenful of raw pipes,
    // which is exactly the shape of answer a table is chosen for.
    const isRow = (l: string): boolean => /\|/.test(l) && l.trim().startsWith("|");
    const isDivider = (l: string): boolean =>
      /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(l) && l.includes("-");
    if (isRow(line) && isDivider(lines[i + 1] ?? "")) {
      // A \| is a pipe in its cell, not the line between two.
      const cells = (l: string): string[] =>
        l
          .trim()
          .replace(/^\||(?<!\\)\|$/g, "")
          .split(/(?<!\\)\|/)
          .map((c) => c.trim().replace(/\\\|/g, "|"));
      const header = cells(line);
      const aligns = cells(lines[i + 1] ?? "").map((c) =>
        c.startsWith(":") && c.endsWith(":")
          ? "center"
          : c.endsWith(":")
            ? "right"
            : "left",
      );
      i += 2;
      const body: string[][] = [];
      while (i < lines.length && isRow(lines[i] ?? "")) {
        body.push(cells(lines[i] ?? ""));
        i++;
      }
      out.push({
        render: (k) => (
          <div key={k} className="md-table-wrap">
            <table className="md-table">
              <thead>
                <tr>
                  {header.map((cell, n) => (
                    <th key={n} style={{ textAlign: aligns[n] ?? "left" }}>
                      {inline(cell)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {body.map((row, r) => (
                  <tr key={r}>
                    {header.map((_, n) => (
                      <td key={n} style={{ textAlign: aligns[n] ?? "left" }}>
                        {inline(row[n] ?? "")}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ),
      });
      continue;
    }

    // Subtext, as Discord has it: a line starting with "-# " renders small
    // and muted, for a source, an id or a caveat under the line that matters.
    if (SUBTEXT.test(line)) {
      const body: string[] = [];
      while (i < lines.length && SUBTEXT.test(lines[i] ?? "")) {
        body.push((lines[i] ?? "").replace(SUBTEXT, ""));
        i++;
      }
      out.push({
        render: (k) => (
          <p key={k} className="md-sub">
            {body.map((l, n) => (
              <Fragment key={n}>
                {n > 0 && <br />}
                {inline(l)}
              </Fragment>
            ))}
          </p>
        ),
      });
      continue;
    }

    const list = listAt(lines, i);
    if (list) {
      out.push({ render: (k) => <ListView key={k} list={list.list} /> });
      i = list.next;
      continue;
    }

    if (line.trim() === "") {
      i++;
      continue;
    }

    // A paragraph runs until a blank line or the start of another block.
    const para: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? "").trim() !== "" &&
      !fenceAt(lines, i) &&
      !displayMathAt(lines, i) &&
      !/^#{1,3}\s/.test(lines[i] ?? "") &&
      !/^\s*>\s?/.test(lines[i] ?? "") &&
      !SUBTEXT.test(lines[i] ?? "") &&
      !startsList(lines[i] ?? "") &&
      !(isRow(lines[i] ?? "") && isDivider(lines[i + 1] ?? ""))
    ) {
      para.push(lines[i] ?? "");
      i++;
    }
    out.push({
      render: (k) => (
        <p key={k} className="md-p">
          {para.map((l, n) => (
            <Fragment key={n}>
              {n > 0 && <br />}
              {inline(l)}
            </Fragment>
          ))}
        </p>
      ),
    });
  }

  return out;
}

/** How a typed block draws its fields and a card's body: as KOS's words are drawn. */
const BLOCK_TEXT: BlockText = {
  inline: (text) => inline(text),
  markdown: (text) => blocks(text).map((b, i) => b.render(i)),
};

export function Markdown({ text }: { text: string }): ReactElement {
  return <div className="md">{blocks(text).map((b, i) => b.render(i))}</div>;
}
