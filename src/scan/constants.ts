// The browser window every page is checked in. The full-page screenshot is exactly this wide.
export const VIEWPORT_WIDTH = 1280;
export const VIEWPORT_HEIGHT = 800;

// One limit covers the whole check, so a page that never stops running cannot hold the program.
export const DEFAULT_SCAN_TIMEOUT_MILLISECONDS = 90_000;

// Longest wait for the load event. A page still loading after this is checked as it is, with a warning.
export const LOAD_TIMEOUT_MILLISECONDS = 20_000;

// Time the page gets to paint after load, before its DOM is read.
export const RENDER_PAUSE_MILLISECONDS = 500;

// Time the page gets to load more content after each scroll step.
export const SCROLL_PAUSE_MILLISECONDS = 150;

// A page that never stops running can keep its browser context from closing. The context is then left
// to the browser, which is closed next, so the wait for the context is bounded.
