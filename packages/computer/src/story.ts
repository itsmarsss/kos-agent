import { storyTail } from "@kos/harness";

/**
 * The running turn's story, to each device that draws it, as it arrives.
 *
 * A device that said it takes a story in pieces (`story` in its hello) is
 * sent what changed: how much of the story it has still stands, and what
 * follows it. A long reply then costs its own words once, however often it
 * is drawn, and never loses its beginning. A device from before is sent the
 * whole each time, less often, and only its end once it is long.
 */

/** How often words go to a device that takes pieces: often enough to read as they are said. */
const PIECE_EVERY_MS = 200;
/** How often the whole story goes to a device that takes no pieces. */
const WHOLE_EVERY_MS = 1_200;
/** The most of a story sent whole to a device that takes no pieces: at most every `WHOLE_EVERY_MS`, about 13 KB a second. */
const WHOLE_MAX = 16_000;

/** What a `chat.status` says of a story: all of it, or what follows the first `keep` characters (Unicode code points) of the one the device has. */
export type StoryParams = { story: string } | { keep: number; more: string };

/** One turn's story on one device. */
interface Told {
  story: () => string;
  send: (params: StoryParams) => Promise<boolean>;
  /** The story as the device has it; none while that is not known, so the whole goes next. */
  has?: string;
  shownAt: number;
  timer?: ReturnType<typeof setTimeout>;
}

export class StoryTeller {
  /** By device, then by turn: the same words said in two chats are two turns. */
  private readonly told = new Map<string, Map<object, Told>>();

  /**
   * `takesPieces`: whether a device said it takes a story in pieces.
   * `scrub`: secret values out of a text, as the line does with all it sends.
   */
  constructor(
    private readonly takesPieces: (device: string) => boolean,
    private readonly scrub: (text: string) => string,
  ) {}

  /**
   * The story of `turn` (what the caller knows it by, one thing for the
   * whole of it), as it stands when it is sent: at once for the first words
   * and when `now` (a step), else at most every so often.
   */
  tell(device: string, turn: object, story: () => string, send: Told["send"], now: boolean): void {
    const mine = this.told.get(device) ?? new Map<object, Told>();
    this.told.set(device, mine);
    const t: Told = Object.assign(mine.get(turn) ?? { shownAt: 0 }, { story, send });
    mine.set(turn, t);
    const due = (this.takesPieces(device) ? PIECE_EVERY_MS : WHOLE_EVERY_MS) - (Date.now() - t.shownAt);
    if (now || due <= 0) this.say(device, t);
    else t.timer ??= setTimeout(() => this.say(device, t), due);
  }

  /** What the device has is no longer known (it was shown the chat again, or a send failed): its next story goes whole. */
  forget(device: string): void {
    for (const t of this.told.get(device)?.values() ?? []) delete t.has;
  }

  /** The turn is over on a device: nothing more of its story is sent. */
  end(device: string, turn: object): void {
    const mine = this.told.get(device);
    clearTimeout(mine?.get(turn)?.timer);
    mine?.delete(turn);
    if (!mine?.size) this.told.delete(device);
  }

  /** Nothing more is sent to anyone. */
  close(): void {
    for (const mine of this.told.values()) for (const t of mine.values()) clearTimeout(t.timer);
    this.told.clear();
  }

  private say(device: string, t: Told): void {
    clearTimeout(t.timer);
    delete t.timer;
    const pieces = this.takesPieces(device);
    // Scrubbed whole before it is cut: a secret in two halves is found in neither.
    const told = this.scrubbed(t.story());
    const story = pieces ? told : storyTail(told, WHOLE_MAX);
    if (story === t.has) return;
    const params = pieces && t.has !== undefined ? this.piece(t.has, story) : { story };
    t.shownAt = Date.now();
    t.has = story;
    void t.send(params).then((heard) => {
      if (!heard) delete t.has;
    });
  }

  /** What follows what the device has; the whole where the line's own scrubbing would change the piece alone, which starts where the story does not. */
  private piece(has: string, story: string): StoryParams {
    const piece = pieceOf(has, story);
    return this.scrub(piece.more) === piece.more ? piece : { story };
  }

  /** The story as it leaves on the line, which scrubs it again: a value beside one taken out is found then. */
  private scrubbed(story: string): string {
    const once = this.scrub(story);
    return once === story ? story : this.scrub(once);
  }
}

/** What turns the story a device has into the one it should have. */
export function pieceOf(has: string, story: string): { keep: number; more: string } {
  let at = 0;
  if (story.startsWith(has)) at = has.length;
  else while (at < has.length && has[at] === story[at]) at += 1;
  // Never between the halves of a character.
  if (at > 0 && /[\uD800-\uDBFF]/.test(story[at - 1]!)) at -= 1;
  return { keep: [...story.slice(0, at)].length, more: story.slice(at) };
}
