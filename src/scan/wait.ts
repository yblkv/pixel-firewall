// Waits on the Node side. A wait inside the page would depend on the page's own timers, and a page can
// replace them; this one cannot be changed by the page.
export function waitMilliseconds(milliseconds: number): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}
