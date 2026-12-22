// The longest a cleanup step (closing a context, detaching a session) may take. A healthy browser needs a few
// milliseconds; the program must end within a few seconds after its time limit, so the wait is short.
export const CLEANUP_MILLISECONDS = 1_500;

// Waits for a cleanup step for at most the given time. Returns false when the step did not finish in time.
// A page in an endless loop blocks its own renderer, so a cleanup call may never answer; the program must
// still be able to end. A step that fails counts as finished: a failed cleanup has nothing more to wait for.
export async function settleWithin(work: Promise<unknown>, milliseconds: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), milliseconds);
  });
  try {
    return await Promise.race([
      work.then(
        () => true,
        () => true,
      ),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}
