import { defineConfig } from 'vitest/config';

// Browser tests start Chrome in beforeAll hooks. Several test files start browsers at the same time, and on
// a loaded or slow CI machine a launch can take longer than the default 10 s. The limits are generous on
// purpose: a test that is only slow should pass, and a real hang should still stop the run in a minute.
export default defineConfig({
  test: {
    hookTimeout: 60_000,
    testTimeout: 60_000,
  },
});
