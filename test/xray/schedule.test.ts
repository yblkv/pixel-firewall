import { describe, expect, it } from 'vitest';
import { xraySchedule } from '../../src/xray/schedule.js';

describe('xraySchedule', () => {
  const steps = xraySchedule();
  const totalMilliseconds = steps.reduce((sum, step) => sum + step.delayMilliseconds, 0);

  it('lasts between 6 and 9 seconds', () => {
    expect(totalMilliseconds).toBeGreaterThanOrEqual(6_000);
    expect(totalMilliseconds).toBeLessThanOrEqual(9_000);
  });

  it('moves the scan line from the plain view to the bottom, one step after another', () => {
    expect(steps[0]?.progress).toBe(0);
    expect(steps.at(-1)?.progress).toBe(1);
    for (let index = 1; index < steps.length; index++) {
      expect(steps[index]?.progress ?? 0).toBeGreaterThan(steps[index - 1]?.progress ?? 1);
    }
  });

  it('moves the scan line at least 15 times per second', () => {
    // During the sweep each frame stays at most 1000 / 15 = 66 ms on screen.
    const sweepSteps = steps.slice(1, -1);
    for (const step of sweepSteps) {
      expect(step.delayMilliseconds).toBeLessThanOrEqual(66);
    }
  });

  it('holds the result for at least two seconds at the end', () => {
    expect(steps.at(-1)?.delayMilliseconds).toBeGreaterThanOrEqual(2_000);
  });
});
