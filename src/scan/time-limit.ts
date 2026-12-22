// Thrown when the whole check ran out of time. It is neither a page error nor a tool error: the check
// keeps what it has and reports itself as incomplete.
export class TimeLimitReachedError extends Error {
  constructor() {
    super('The time limit was reached before the check finished.');
    this.name = 'TimeLimitReachedError';
  }
}

// One time budget for the whole check. Every wait of the check goes through race(), so a page or a
// browser that never answers cannot keep the program running longer than the limit.
export class TimeLimit {
  private readonly endsAtMilliseconds: number;
  private readonly expiry: Promise<never>;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(milliseconds: number) {
    this.endsAtMilliseconds = Date.now() + milliseconds;
    this.expiry = new Promise<never>((_resolve, reject) => {
      this.timer = setTimeout(() => reject(new TimeLimitReachedError()), milliseconds);
    });
    // Nobody may be waiting for the expiry when it fires. This stops Node from reporting it as an
    // unhandled rejection; race() still rejects when the expiry comes.
    this.expiry.catch(() => undefined);
  }

  remainingMilliseconds(): number {
    return Math.max(0, this.endsAtMilliseconds - Date.now());
  }

  // Returns the work's result, or rejects with TimeLimitReachedError if the limit comes first. The work
  // itself is not cancelled here: closing the browser makes it fail, and that failure is ignored.
  race<T>(work: Promise<T>): Promise<T> {
    return Promise.race([work, this.expiry]);
  }

  // Clears the timer, so a finished check does not keep the process alive.
  stop(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
