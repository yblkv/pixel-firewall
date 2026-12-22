import { describe, expect, it } from 'vitest';
import { visibleTextsOf } from '../../src/dom/visible-texts.js';

describe('visibleTextsOf', () => {
  it('leaves out the texts that the hiding rules flagged', () => {
    expect(visibleTextsOf(['Desk Lamp', 'Hidden command'], ['Hidden command'])).toEqual([
      'Desk Lamp',
    ]);
  });

  it('compares after normalizing, so a leading space from a line break still matches', () => {
    // A text after a <br> gets a leading space in the finding. It must still count as the hidden text.
    expect(visibleTextsOf([' Hidden command'], ['Hidden  command'])).toEqual([]);
  });
});
