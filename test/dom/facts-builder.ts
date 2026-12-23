import type { PageElement, PageFacts, PageWindow } from '../../src/dom/snapshot.js';

// Test helper: builds page facts by hand, so that the analysis can be tested without a browser. Every
// field has a plain default (visible, static, not clipped, white page); a test overrides only what it
// checks.
export function buildElement(overrides: Partial<PageElement> = {}): PageElement {
  return {
    parentIndex: -1,
    localName: 'div',
    isHtml: true,
    isSvg: false,
    isDocumentRootOrBody: false,
    id: '',
    role: null,
    ariaRoleDescription: null,
    href: null,
    classNames: [],
    display: 'block',
    visibility: 'visible',
    position: 'static',
    overflowX: 'visible',
    overflowY: 'visible',
    textOverflow: 'clip',
    whiteSpace: 'normal',
    direction: 'ltr',
    transform: 'none',
    perspective: 'none',
    filter: 'none',
    maskImage: 'none',
    mixBlendMode: 'normal',
    backdropFilter: 'none',
    contain: 'none',
    willChange: 'auto',
    clip: 'auto',
    clipPath: 'none',
    opacity: 1,
    zoom: 1,
    scale: 'none',
    fontSizePx: 16,
    backgroundColor: null,
    hasBackgroundImage: false,
    isBackgroundClippedToText: false,
    textFillColor: { red: 0, green: 0, blue: 0, alpha: 1 },
    box: { x: 0, y: 0, width: 400, height: 100 },
    clientLeft: 0,
    clientTop: 0,
    clientWidth: 400,
    clientHeight: 100,
    scrollLeft: 0,
    scrollTop: 0,
    scrollWidth: 400,
    scrollHeight: 100,
    ...overrides,
  };
}

export function buildWindow(overrides: Partial<PageWindow> = {}): PageWindow {
  return {
    scrollX: 0,
    scrollY: 0,
    viewportWidth: 800,
    viewportHeight: 600,
    rootScrollWidth: 800,
    rootScrollHeight: 600,
    rootClientWidth: 800,
    rootClientHeight: 600,
    rootDirection: 'ltr',
    colorScheme: 'normal',
    prefersDarkColorScheme: false,
    ...overrides,
  };
}

export function buildFacts(
  elements: readonly PageElement[],
  overrides: Partial<PageFacts> = {},
): PageFacts {
  return {
    elements,
    texts: [],
    attributes: [],
    controlledIds: [],
    window: buildWindow(),
    truncated: false,
    ...overrides,
  };
}
