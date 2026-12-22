import { describe, expect, it } from 'vitest';
import type { Box } from '../../src/core/finding.js';
import { planVerificationStops } from '../../src/scan/verification-stops.js';

interface Item {
  readonly name: string;
  readonly box: Box;
}

function itemAt(name: string, y: number, height = 20): Item {
  return { name, box: { x: 10, y, width: 100, height } };
}

describe('planVerificationStops', () => {
  it('plans no stops when there is nothing to check', () => {
    expect(planVerificationStops([], 15)).toEqual({ stops: [], notReached: [] });
  });

  it('puts texts of one window into one stop, a little above the highest one', () => {
    const plan = planVerificationStops([itemAt('a', 1000), itemAt('b', 1200)], 15);
    expect(plan.stops).toEqual([{ scrollTop: 900, items: [itemAt('a', 1000), itemAt('b', 1200)] }]);
    expect(plan.notReached).toEqual([]);
  });

  it('starts a new stop for a text that does not fit the window of the previous one', () => {
    const plan = planVerificationStops([itemAt('a', 100), itemAt('b', 2000)], 15);
    expect(plan.stops.map((stop) => stop.scrollTop)).toEqual([0, 1900]);
    expect(plan.stops.map((stop) => stop.items.length)).toEqual([1, 1]);
  });

  it('keeps the texts that no stop reaches, when there are more groups than stops', () => {
    const items = [itemAt('a', 0), itemAt('b', 2000), itemAt('c', 4000)];
    const plan = planVerificationStops(items, 2);
    expect(plan.stops).toHaveLength(2);
    expect(plan.notReached.map((item) => item.name)).toEqual(['c']);
  });

  it('still gives a text taller than the window a stop of its own', () => {
    const plan = planVerificationStops([itemAt('tall', 500, 2000)], 15);
    expect(plan.stops).toEqual([{ scrollTop: 400, items: [itemAt('tall', 500, 2000)] }]);
  });

  it('visits the stops in page order, whatever the order of the input', () => {
    const plan = planVerificationStops([itemAt('late', 5000), itemAt('early', 100)], 15);
    expect(plan.stops.map((stop) => stop.items[0]?.name)).toEqual(['early', 'late']);
  });
});
