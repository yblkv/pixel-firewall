import { describe, expect, it } from 'vitest';
import { TimeLimit, TimeLimitReachedError } from '../../src/scan/time-limit.js';

describe('TimeLimit', () => {
  it('returns the result of work that finishes in time', async () => {
    const limit = new TimeLimit(5_000);
    try {
      expect(await limit.race(Promise.resolve('done'))).toBe('done');
    } finally {
      limit.stop();
    }
  });

  it('rejects with TimeLimitReachedError when work never finishes', async () => {
    const limit = new TimeLimit(50);
    try {
      const neverFinishes = new Promise<string>(() => undefined);
      await expect(limit.race(neverFinishes)).rejects.toBeInstanceOf(TimeLimitReachedError);
    } finally {
      limit.stop();
    }
  });

  it('keeps the error of work that fails before the limit', async () => {
    const limit = new TimeLimit(5_000);
    try {
      await expect(limit.race(Promise.reject(new Error('page closed')))).rejects.toThrow(
        'page closed',
      );
    } finally {
      limit.stop();
    }
  });

  it('counts down the remaining time and never goes below zero', async () => {
    const limit = new TimeLimit(30);
    try {
      expect(limit.remainingMilliseconds()).toBeGreaterThan(0);
      await new Promise((resolve) => setTimeout(resolve, 60));
      expect(limit.remainingMilliseconds()).toBe(0);
    } finally {
      limit.stop();
    }
  });
});
