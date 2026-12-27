/** A slow read, and what it last gave, so a page can show that at once while it is read again. */
export class Last<T> {
  private readonly read: () => Promise<T>;
  private turn = 0;
  private shown = 0;
  /** What the newest read to end well gave, or null when none has. */
  last: T | null = null;

  constructor(read: () => Promise<T>) {
    this.read = read;
  }

  /** Always reads again. A read that ends after a newer one does not take its place. */
  async fresh(): Promise<T> {
    const mine = (this.turn += 1), got = await this.read();
    if (mine > this.shown) [this.shown, this.last] = [mine, got];
    return got;
  }
}
