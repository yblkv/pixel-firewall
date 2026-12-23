import { defineConfig } from 'vitest/config';

// Browser tests start Chrome in beforeAll hooks. Several test files start browsers at the same time, and on
// a loaded or slow CI machine a launch can take longer than the default 10 s. The limits are generous on
// purpose: a test that is only slow should pass, and a real hang should still stop the run in a minute.
// Test files run at most this many at a time. Each browser test starts Chrome. Run one file per core, the machine was
// so loaded in full runs that some Chrome launches died and some tests missed their waits. Four matches a CI machine.
const MAXIMUM_PARALLEL_FILES = 4;

export default defineConfig({
  test: {
    hookTimeout: 60_000,
    testTimeout: 60_000,
    maxWorkers: MAXIMUM_PARALLEL_FILES,
  },
});
