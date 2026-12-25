/**
 * A bounded queue between a producer and one reader, for a live session's
 * stream out. `push` resolves when the item is in the buffer: at once
 * while there is room, and otherwise only when the reader has taken one,
 * so a producer that awaits it goes no faster than it is read. An adapter
 * awaits `push` before it reads more from its provider.
 */
export class Channel<T> implements AsyncIterable<T> {
  private readonly items: T[] = [];
  private readonly writers: (() => void)[] = [];
  private reader: (() => void) | undefined;
  private ended = false;
  private failure: Error | undefined;

  constructor(private readonly capacity = 8) {}

  /** How many items wait to be read: never more than the capacity. */
  get size(): number {
    return this.items.length;
  }

  async push(item: T): Promise<void> {
    while (!this.ended && this.items.length >= this.capacity) await new Promise<void>((room) => this.writers.push(room));
    // Closed while it waited, or before: nobody is left to read it.
    if (this.ended) return;
    this.items.push(item);
    this.wake();
  }

  /** No more items: the reader ends after what is buffered, or throws `err` then. */
  close(err?: Error): void {
    if (this.ended) return;
    this.ended = true;
    this.failure = err;
    this.wake();
    for (const room of this.writers.splice(0)) room();
  }

  private wake(): void {
    const reader = this.reader;
    this.reader = undefined;
    reader?.();
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<T, void, void> {
    for (;;) {
      if (this.items.length) {
        const item = this.items.shift() as T;
        this.writers.shift()?.();
        yield item;
        continue;
      }
      if (this.ended) {
        if (this.failure) throw this.failure;
        return;
      }
      await new Promise<void>((more) => {
        this.reader = more;
      });
    }
  }
}
