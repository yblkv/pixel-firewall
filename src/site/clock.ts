// Time for the crawl. Tests replace it, so the time limit and the pauses can be checked without waiting.
export interface CrawlClock {
  now(): number;
  // Resolves after the pause, or earlier when the signal is aborted. The caller checks the signal itself.
  sleep(milliseconds: number, signal?: AbortSignal): Promise<void>;
}

export const SYSTEM_CLOCK: CrawlClock = {
  now: () => Date.now(),
  sleep: (milliseconds, signal) =>
    new Promise<void>((resolve) => {
      // An abort that came before the pause would never fire the listener below.
      if (signal?.aborted) {
        resolve();
        return;
      }
      const timer = setTimeout(resolve, milliseconds);
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    }),
};
