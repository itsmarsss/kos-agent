import { useId, type ReactElement, type ReactNode } from "react";

/**
 * The glyphs the dashboard and KOS for Chrome draw, one set for both.
 *
 * Drawn rather than written out: a row of the words copy, edit, retry and fork
 * under every message competes with the message. They share one stroke weight
 * and one box so they read as a set. One with a title says it on hover; one
 * that only decorates its button (send, stop, the extension's) leaves the
 * button to carry the name.
 */

/** What every icon takes: its size, and a title in place of its own; an empty one says nothing, for a glyph whose button speaks. */
export interface IconProps {
  size?: number;
  title?: string;
}

function Icon({
  children,
  title,
  size = 15,
}: {
  children: ReactNode;
  title: string;
  size?: number;
}): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      role="img"
    >
      {title && <title>{title}</title>}
      {children}
    </svg>
  );
}

/**
 * Chevrons for disclosure and collapse. Drawn as a stroke, not the guillemet
 * and triangle glyphs that used to stand in for them, so they match the icon
 * set and scale cleanly. Rotate with CSS where a control toggles open.
 */
export const ChevronRight = ({ size = 14, title = "Expand" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="m9 6 6 6-6 6" />
  </Icon>
);

export const ChevronDown = ({ size = 14, title = "Collapse" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="m6 9 6 6 6-6" />
  </Icon>
);

export const ChevronUp = ({ size = 14, title = "Expand" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="m6 15 6-6 6 6" />
  </Icon>
);

export const ChevronLeft = ({ size = 14, title = "Collapse" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="m15 6-6 6 6 6" />
  </Icon>
);

/**
 * A window with a column on one side: a side panel, the chat list or the
 * workspace. Open, the column is filled in; shut, it is an outline.
 */
export const PanelIcon = ({
  size = 16,
  side = "right",
  on = false,
}: { size?: number; side?: "left" | "right"; on?: boolean } = {}): ReactElement => (
  <Icon title="Side panel" size={size}>
    {on && (
      <rect
        x={side === "right" ? 15 : 3}
        y="4"
        width="6"
        height="16"
        rx="2"
        fill="currentColor"
        stroke="none"
        opacity="0.45"
      />
    )}
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d={side === "right" ? "M15 4v16" : "M9 4v16"} />
  </Icon>
);

/** Head actions: a gear, a box with a lid, an arrow out, and a pin in or out. */
export const GearIcon = ({ size, title = "Configure" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </Icon>
);

export const ArchiveIcon = ({ size, title = "Archive" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <rect x="3" y="4" width="18" height="5" rx="1" />
    <path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4" />
  </Icon>
);

export const OpenIcon = ({ size, title = "Open" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="M7 17 17 7M9 7h8v8" />
  </Icon>
);

export const PinIcon = ({ size, title = "Attached" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="M9 4h6l-1 6 3 3v1H7v-1l3-3-1-6zM12 14v6" />
  </Icon>
);

/** Shut, and opened by its owner alone: the vault. */
export const LockIcon = ({ size, title = "Locked" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <rect x="5" y="11" width="14" height="9.5" rx="2.5" />
    <path d="M8 11V7.8a4 4 0 0 1 8 0V11" />
  </Icon>
);

/** Show what was typed, and hide it again. */
export const EyeIcon = ({ size, title = "Show" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
    <circle cx="12" cy="12" r="2.8" />
  </Icon>
);

export const EyeOffIcon = ({ size, title = "Hide" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
    <circle cx="12" cy="12" r="2.8" />
    <path d="M4.5 4.5l15 15" />
  </Icon>
);

export const UnpinIcon = ({ size, title = "Detached" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="M9 4h6l-1 6 3 3v1H7v-1l3-3-1-6zM12 14v6M4 4l16 16" />
  </Icon>
);

export const CopyIcon = ({ size, title = "Copy" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15V6a2 2 0 0 1 2-2h9" />
  </Icon>
);

export const CheckIcon = ({ size, title = "Copied" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="m5 13 4 4L19 7" />
  </Icon>
);

export const EditIcon = ({ size, title = "Edit" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="M4 20h4L20 8a2.8 2.8 0 0 0-4-4L4 16v4Z" />
    <path d="m14 6 4 4" />
  </Icon>
);

export const RetryIcon = ({ size, title = "Retry" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="M20 11a8 8 0 1 0-2.3 5.7" />
    <path d="M20 4v7h-7" />
  </Icon>
);

/** Put back what a turn changed: an arrow turning back on itself. */
export const UndoIcon = ({ size, title = "Undo" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </Icon>
);

export const DiceIcon = ({ size, title = "Another shape" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <rect x="4" y="4" width="16" height="16" rx="4.5" />
    <circle cx="9" cy="9" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="15" cy="15" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="15" cy="9" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="9" cy="15" r="1.1" fill="currentColor" stroke="none" />
  </Icon>
);

export const ForkIcon = ({ size, title = "Fork" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <circle cx="7" cy="19" r="2.2" />
    <circle cx="7" cy="5" r="2.2" />
    <circle cx="17" cy="9" r="2.2" />
    <path d="M7 7.2v9.6M7 12h5a3 3 0 0 0 3-3" />
  </Icon>
);

/** The one overflow mark, across as the sidebar's More is: every ⋯ in the apps is this. */
export const MoreIcon = ({ size, title = "More" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <circle cx="5" cy="12" r="1.2" fill="currentColor" />
    <circle cx="12" cy="12" r="1.2" fill="currentColor" />
    <circle cx="19" cy="12" r="1.2" fill="currentColor" />
  </Icon>
);

/** Hold a running thing (a timer), and go on with it. */
export const PauseIcon = ({ size, title = "Pause" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="M9 6v12M15 6v12" />
  </Icon>
);

export const PlayIcon = ({ size, title = "Resume" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="M8 5.5v13l10.5-6.5L8 5.5Z" />
  </Icon>
);

/** Resume: play after a bar, apart from a plain play's Run now. */
export const ResumeIcon = ({ size, title = "Resume" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="M6 5.5v13" />
    <path d="M10 5.5v13l9-6.5-9-6.5Z" />
  </Icon>
);

/** A glyph that only decorates its button: the button carries the name and the tooltip. */
function Glyph({ children, size }: { children: ReactNode; size: number }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

/** That the message box's chip opens something: sized and weighed by its row. */
export const ChipChevron = (): ReactElement => (
  <svg className="composer-open" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m6 9 6 6 6-6" />
  </svg>
);

/** Send, on the composer's round button, as in the side panel. */
export const SendIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </Glyph>
);

/** Stop, on the same button while a turn runs. */
export const StopIcon = ({ size = 13 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill="currentColor" stroke="none" />
  </Glyph>
);

export const SearchIcon = ({ size = 14, title = "Search" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <circle cx="11" cy="11" r="7" />
    <path d="m21 21-4.3-4.3" />
  </Icon>
);

/** A pen on a page: start something new. */
export const ComposeIcon = ({ size = 15, title = "New" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6" />
    <path d="M17.6 3.4a2 2 0 0 1 2.9 2.9L12 14.8 8.5 15.5l.7-3.5z" />
  </Icon>
);

/** A channel on a messaging surface. */
export const HashIcon = ({ size = 13, title = "Channel" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16" />
  </Icon>
);

export const WrenchIcon = ({ size = 14, title = "Maintenance" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z" />
  </Icon>
);

/** A server: a KOS, as a device lists it. */
export const ServerIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <rect x="3" y="4" width="18" height="7" rx="2" />
    <rect x="3" y="13" width="18" height="7" rx="2" />
    <path d="M7 7.5h.01M7 16.5h.01" />
  </Glyph>
);

/** A web page with no picture of its own. */
export const GlobeIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
  </Glyph>
);

/** An eye struck through: hidden from KOS. */
export const HiddenIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M9.9 4.2A10 10 0 0 1 12 4c7 0 10 8 10 8a17 17 0 0 1-3.2 4.5M6.6 6.6A17 17 0 0 0 2 12s3 8 10 8a10 10 0 0 0 5.4-1.6" />
    <path d="M3 3l18 18M9.9 9.9a3 3 0 0 0 4.2 4.2" />
  </Glyph>
);

/** An open hand: asks before it acts, or the owner taking over. */
export const HandIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8a8 8 0 0 0 16 0v-3a2 2 0 0 0-4 0" />
  </Glyph>
);

/** A bin: forget, trash. */
export const TrashIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M4 7h16M9.5 7V4.5h5V7M6 7l.9 12.1c.1.8.7 1.4 1.5 1.4h7.2c.8 0 1.4-.6 1.5-1.4L18 7" />
  </Glyph>
);

/** A heart: how the owner likes things done, a preference beside a fact. */
export const HeartIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />
  </Glyph>
);

/** A bolt: acts without asking each step. */
export const BoltIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M13 2 4 14h7l-1 8 9-12h-7z" />
  </Glyph>
);

/** A checklist: the steps a turn took. */
export const StepsIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M9 6h11M9 12h11M9 18h11" />
    <path d="m3 6 1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2" />
  </Glyph>
);

/** A page with its corner turned: a file. */
export const PageIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
    <path d="M14 3v6h6" />
  </Glyph>
);

/** A speech bubble, as KOS for Mac's bubble.left: chat with KOS. */
export const ChatIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
  </Glyph>
);

/** An arrow pointing into a dashed box: point at a part of an artifact for KOS. */
export const PickIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M9 3H5a2 2 0 0 0-2 2v4M3 13v2M13 3h2M21 9V5a2 2 0 0 0-2-2" />
    <path d="M11 11l10 3.5-4.3 1.7L15 21z" />
  </Glyph>
);

/** Quoted words: lines of text with a rule at their side, as a quote is set. */
export const QuoteIcon = ({ size = 12 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M17 6H3M21 12H8M21 18H8M3 12v6" />
  </Glyph>
);

export const CloseIcon = ({ size = 14, title = "Close" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Icon>
);

export const PlusIcon = ({ size = 14, title = "Add" }: IconProps = {}): ReactElement => (
  <Icon title={title} size={size}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);

/** The microphone: `filled` while it listens. */
export const MicIcon = ({ size = 15, filled = false }: IconProps & { filled?: boolean } = {}): ReactElement => (
  <Glyph size={size}>
    <rect x="9" y="3" width="6" height="11" rx="3" fill={filled ? "currentColor" : "none"} />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </Glyph>
);

/** The microphone, filled, with a stroke through it that stands clear of it: open to nothing until it is pressed again. */
export const MicOffIcon = ({ size = 15 }: IconProps = {}): ReactElement => {
  const clear = useId();
  return (
    <Glyph size={size}>
      <mask id={clear} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <path d="M0 0h24v24H0z" fill="#fff" stroke="none" />
        <path d="m4 4 16 16" stroke="#000" strokeWidth="4.6" />
      </mask>
      <g mask={`url(#${clear})`}>
        <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" />
        <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
      </g>
      <path d="m4 4 16 16" />
    </Glyph>
  );
};

/** A sound wave: words the microphone heard, not typed. */
export const HeardIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M3 10v4M7.5 7v10M12 3.5v17M16.5 7v10M21 10v4" />
  </Glyph>
);

/** Again and again: two arrows chasing each other, for what goes on until it is turned off (hands-free listening). */
export const RepeatIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M17 2l4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3" />
  </Glyph>
);

/** Something went wrong, in a toast or a notice. */
export const AlertIcon = ({ size = 14 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M12 6v7M12 17.5v.01" />
  </Glyph>
);

export const DownloadIcon = ({ size = 14 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M12 3v12M6 11l6 6 6-6M4 21h16" />
  </Glyph>
);

/** Open somewhere else: a box with an arrow leaving it. */
export const ExternalIcon = ({ size = 14 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" />
  </Glyph>
);

/** Mail: an envelope, for a draft that opens in the owner's mail app. */
export const MailIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M4 6h16v12H4zM4 7l8 6 8-6" />
  </Glyph>
);

/** A calendar page, for an event that goes into the owner's calendar. */
export const CalendarIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4" />
  </Glyph>
);

/** A place on a map: a pin. */
export const PlaceIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5" />
  </Glyph>
);

/** A list of rows, beside the grid, for how a list is laid out. */
export const ListIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </Glyph>
);

export const GridIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <rect x="4" y="4" width="7" height="7" rx="1.5" />
    <rect x="13" y="4" width="7" height="7" rx="1.5" />
    <rect x="4" y="13" width="7" height="7" rx="1.5" />
    <rect x="13" y="13" width="7" height="7" rx="1.5" />
  </Glyph>
);

/** Columns: a folder's path as panes side by side, as Finder draws them. */
export const ColumnsIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M9 4v16M15 4v16" />
  </Glyph>
);

/** About this one: its facts. */
export const InfoIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5.5M12 7.6v.01" />
  </Glyph>
);

/** Done, on a success toast. */
export const SuccessIcon = ({ size = 16 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="m8.5 12.3 2.4 2.4 4.6-4.9" />
  </Glyph>
);

/** Not done, on an error toast. */
export const ErrorIcon = ({ size = 16 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="m9.5 9.5 5 5M14.5 9.5l-5 5" />
  </Glyph>
);

/** Done, but something did not follow, on a warning toast. */
export const WarningIcon = ({ size = 16 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M10.3 4.2a2 2 0 0 1 3.4 0l7.4 12.8a2 2 0 0 1-1.7 3H4.6a2 2 0 0 1-1.7-3Z" />
    <path d="M12 9.5v4M12 16.6v.01" />
  </Glyph>
);

/** A plain word from KOS, on a neutral toast. */
export const BellIcon = ({ size = 16 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M6.5 16.5v-5a5.5 5.5 0 0 1 11 0v5l1.5 1.5H5Z" />
    <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
  </Glyph>
);

export const UploadIcon = ({ size = 14 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M12 17V5M6 9l6-6 6 6M4 21h16" />
  </Glyph>
);

/** A folder with a plus: a new folder. */
export const FolderPlusIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M3 7a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.6.8l1 1.2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
    <path d="M12 10.5v5M9.5 13h5" />
  </Glyph>
);

/** A clock: what changed lately. */
export const ClockIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </Glyph>
);

/** A secret's kinds: a login (who signs in), a card, a key; a note is a PageIcon. */
export const LoginIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21a8 8 0 0 1 16 0" />
  </Glyph>
);

export const CardIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <rect x="2.5" y="5" width="19" height="14" rx="2" />
    <path d="M2.5 10h19M6.5 15h4" />
  </Glyph>
);

export const KeyIcon = ({ size = 15 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <circle cx="7.5" cy="15.5" r="4.5" />
    <path d="M10.7 12.3L20 3M16.5 6.5l3 3M14 9l2.5 2.5" />
  </Glyph>
);

/** A window: a running site, or an app's window. */
export const WindowIcon = ({ size = 14 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 9h18" />
  </Glyph>
);

/** Fill the page, and back to the window's own size. */
export const MaximizeIcon = ({ size = 14 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
  </Glyph>
);

export const RestoreIcon = ({ size = 14 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M9 3H3v6M15 21h6v-6M3 3l7 7M21 21l-7-7" />
  </Glyph>
);

/** The whole screen. */
export const FullscreenIcon = ({ size = 14 }: IconProps = {}): ReactElement => (
  <Glyph size={size}>
    <path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" />
  </Glyph>
);

/** A line icon for each nav destination, so the sidebar reads as a rail when collapsed. */
export function NavIcon({ name }: { name: string }): ReactElement {
  const p = (d: string): ReactElement => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {d.split("|").map((seg, i) => (seg.startsWith("c") ? <circle key={i} cx={+seg.slice(1).split(",")[0]!} cy={+seg.slice(1).split(",")[1]!} r={+seg.slice(1).split(",")[2]!} /> : <path key={i} d={seg} />))}
    </svg>
  );
  switch (name) {
    case "chats": return p("M21 11.5a8.4 8.4 0 0 1-8.5 8.5 8.6 8.6 0 0 1-3.8-.9L3 21l1.9-5.7A8.4 8.4 0 0 1 4 11.5 8.4 8.4 0 0 1 12.5 3 8.4 8.4 0 0 1 21 11.5z");
    case "inbox": return p("M22 12h-6l-2 3h-4l-2-3H2|M5.5 5h13l3.5 7v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-6z");
    case "home": return p("M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z");
    case "projects": return p("M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z");
    // A blob as KOS draws one: a gumdrop with two eyes, not a person.
    case "blobs": return p("M12 3.5c4.6 0 7.5 4 7.5 9.2 0 4.6-2.6 7.8-7.5 7.8s-7.5-3.2-7.5-7.8C4.5 7.5 7.4 3.5 12 3.5z|M9.5 11v1.5|M14.5 11v1.5");
    case "files": return p("M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6");
    case "memory": return p("M5 6c0-1.7 3.1-3 7-3s7 1.3 7 3-3.1 3-7 3-7-1.3-7-3z|M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6|M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3");
    case "history": return p("M3 12a9 9 0 1 0 3-6.7L3 8|M3 4v4h4|M12 8v4l3 2");
    case "settings": return p("c12,12,3|M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z");
    // A key: what the owner keeps for KOS to use without seeing.
    case "secrets": return p("c7.5,15.5,4.5|M10.7 12.3L20 3|M16.5 6.5l3 3|M14 9l2.5 2.5");
    case "search": return p("c11,11,7|M21 21l-4.3-4.3");
    // A speech bubble with a question mark: a quick question on the side.
    case "browser": return p("c12,12,9|M3 12h18|M12 3a14 14 0 0 1 0 18|M12 3a14 14 0 0 0 0 18");
    case "ask": return p("M21 11.5a8.4 8.4 0 0 1-8.5 8.5 8.6 8.6 0 0 1-3.8-.9L3 21l1.9-5.7A8.4 8.4 0 0 1 4 11.5 8.4 8.4 0 0 1 12.5 3 8.4 8.4 0 0 1 21 11.5z|M10.2 9.4a2.3 2.3 0 1 1 3.2 2.1c-.6.3-.9.8-.9 1.4|M12.5 16h.01");
    // Settings' nine tabs, and Usage.
    case "set-general": return p("M4 6h10|M18 6h2|M4 12h4|M12 12h8|M4 18h12|c16,6,2|c10,12,2|c18,18,2");
    case "set-models": return p("M8 6h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z|M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4");
    case "set-connections": return p("M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1|M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1");
    case "set-devices": return p("M5 5h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z|M1 20h22");
    case "set-behaviour": return p("M12 21a9 9 0 1 1 9-9|M12 12l5-4|c12,12,1.2");
    case "set-memory": return p("M5 4h11l3 3v13H5z|M9 9h6M9 13h6M9 17h4");
    case "set-security": return p("M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z|M9 12l2 2 4-4");
    case "set-extensions": return p("M10 4h4v3a2 2 0 1 0 4 0V4h2v6h-3a2 2 0 1 0 0 4h3v6H4v-6h3a2 2 0 1 0 0-4H4V4h6z");
    case "set-system": return p("M5 4h14a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z|M5 13h14a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2z|M7 7.5h.01M7 16.5h.01");
    case "usage": return p("M4 20V10|M10 20V4|M16 20v-7|M22 20H2");
    case "more": return p("c5,12,1|c12,12,1|c19,12,1");
    // The artifacts, and each of their four kinds.
    case "artifacts": return p("M7 3h10a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z|M9 21h8a2 2 0 0 0 2-2|M9 8h6|M9 12h6");
    case "page": return p("M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z|M3 9h18|M9 9v11");
    case "doc": return p("M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6|M8 13h8|M8 17h5");
    case "deck": return p("M3 4h18v12H3z|M12 16v4|M8 20h8|M7 9h6");
    case "sheet": return p("M4 4h16v16H4z|M4 10h16|M4 15h16|M10 4v16");
    // Where the owner's deleted artifacts wait.
    case "trash": return p("M4 7h16|M9 7V4h6v3|M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12|M10 11v6|M14 11v6");
    default: return p("c12,12,9");
  }
}
