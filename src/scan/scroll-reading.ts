import { readNumberField } from './cdp-reply.js';
import { evaluateInWorld, type IsolatedWorld } from './isolated-world.js';

// The scroll position and the sizes of the page, as the page's layout reports them right now.
export interface ScrollReading {
  readonly scrollY: number;
  readonly viewportHeight: number;
  readonly scrollHeight: number;
  readonly scrollWidth: number;
}

// Fixed text: the page's own code is not run to read these numbers.
const READING_EXPRESSION = `({
  scrollY: window.scrollY,
  viewportHeight: window.innerHeight,
  scrollHeight: document.documentElement.scrollHeight,
  scrollWidth: document.documentElement.scrollWidth,
})`;

// The position is a number we computed, so the expression contains nothing from the page. 'instant' stops
// a page with smooth scrolling from animating to the place, which would make the position unknown.
// The reading comes back in the same call, after the scroll.
function scrollAndReadExpression(top: number): string {
  return `(window.scrollTo({ top: ${top}, left: 0, behavior: 'instant' }), ${READING_EXPRESSION})`;
}

function readReading(value: unknown): ScrollReading {
  return {
    scrollY: readNumberField(value, 'scrollY'),
    viewportHeight: readNumberField(value, 'viewportHeight'),
    scrollHeight: readNumberField(value, 'scrollHeight'),
    scrollWidth: readNumberField(value, 'scrollWidth'),
  };
}

// True when two readings describe the same position and the same page size. A page that moves on its own
// (a scroll handler that returns it to the top) gives different readings before and after a moment.
export function isSameReading(first: ScrollReading, second: ScrollReading): boolean {
  return (
    first.scrollY === second.scrollY &&
    first.viewportHeight === second.viewportHeight &&
    first.scrollHeight === second.scrollHeight &&
    first.scrollWidth === second.scrollWidth
  );
}

export async function readScrolling(world: IsolatedWorld): Promise<ScrollReading> {
  return readReading(await evaluateInWorld(world, READING_EXPRESSION));
}

export async function scrollToAndRead(world: IsolatedWorld, top: number): Promise<ScrollReading> {
  return readReading(await evaluateInWorld(world, scrollAndReadExpression(top)));
}
