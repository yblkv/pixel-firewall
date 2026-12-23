import type { Frame, Page } from 'playwright-core';
import type { Box } from '../../core/finding.js';
import { type FrameWorld, openFrameWorlds, type PageScripts } from '../collect-frames.js';
import { type CaptureViewport, captureBoxImages, isBoxOnScreen } from './capture-boxes.js';
import type { ProbePassResult, ProbeRequest, ProbeResult, ProbeTarget } from './probe-types.js';

// Takes the pictures that the pixel check needs, and hides the texts one capture at a time (see resolve-pending.ts).
//
// This function is sent as text into the Playwright MCP server process (see src/mcp/page-check.ts), where no module
// of this package exists. So, like the collector, it uses no imported value: the functions it needs are passed in as
// text (openFrameWorlds, captureBoxImages and isBoxOnScreen), and the functions that run inside each frame are
// declared inside it. The page is only read and hidden for a moment: the hiding is a highlight that is always removed
// again (finally). The scan may also scroll the page to a text (request.reach 'scroll'); the scroll is put back at the
// end. The proxy never scrolls (request.reach 'no-scroll').
export async function probePageTexts(
  page: Page,
  frames: readonly Frame[],
  request: ProbeRequest,
  scripts: PageScripts,
): Promise<ProbeResult> {
  // The name of the highlight. Only this probe uses it.
  const HIGHLIGHT_NAME = 'pixel-firewall-probe';
  // How many times the pictures of one capture are taken again when the page moved while they were taken.
  const MAXIMUM_SETTLE_ATTEMPTS = 3;

  // Runs inside each frame's isolated world. Finds the text nodes that match the targets (same text, same box within
  // half a pixel), and returns the boxes of their words. When shouldHighlight is true, the words are made transparent
  // with the CSS Custom Highlight API, which does not change the layout. The page's own styles are not touched.
  const placeTextsInPage = (
    targets: readonly ProbeTarget[],
    shouldHighlight: boolean,
    highlightName: string,
  ): { found: boolean; words: Box[] }[] => {
    // Boxes are compared with this tolerance (CSS pixels), so that rounding does not count as a move.
    const TOLERANCE_PIXELS = 0.5;
    const wantedTexts = new Set(targets.map((target) => target.text.trim()));
    const roots: (Document | ShadowRoot)[] = [document];
    const candidates: { node: Text; text: string; box: Box }[] = [];
    // Viewport rectangle of a range, in document coordinates of this frame (the same as the collector's boxes).
    const boxOfRects = (rects: readonly DOMRect[]): Box => {
      let left = Infinity;
      let top = Infinity;
      let right = -Infinity;
      let bottom = -Infinity;
      for (const rect of rects) {
        left = Math.min(left, rect.left);
        top = Math.min(top, rect.top);
        right = Math.max(right, rect.right);
        bottom = Math.max(bottom, rect.bottom);
      }
      return {
        x: left + window.scrollX,
        y: top + window.scrollY,
        width: right - left,
        height: bottom - top,
      };
    };
    // Every text node of the document and of its open shadow roots whose text is one of the targets.
    for (const root of roots) {
      const walker = document.createTreeWalker(
        root,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      );
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if (node instanceof Element) {
          if (node.shadowRoot !== null) {
            roots.push(node.shadowRoot);
          }
        } else if (node instanceof Text && wantedTexts.has(node.data.trim())) {
          const range = document.createRange();
          range.selectNodeContents(node);
          const rects = Array.from(range.getClientRects());
          if (rects.length > 0) {
            candidates.push({ node, text: node.data.trim(), box: boxOfRects(rects) });
          }
        }
      }
    }

    const ranges: Range[] = [];
    const results = targets.map((target) => {
      const candidate = candidates.find(
        (item) =>
          item.text === target.text.trim() &&
          Math.abs(item.box.x - target.box.x) <= TOLERANCE_PIXELS &&
          Math.abs(item.box.y - target.box.y) <= TOLERANCE_PIXELS &&
          Math.abs(item.box.width - target.box.width) <= TOLERANCE_PIXELS &&
          Math.abs(item.box.height - target.box.height) <= TOLERANCE_PIXELS,
      );
      if (candidate === undefined) {
        return { found: false, words: [] };
      }
      // A word is a run of characters without spaces. Each word gets its own range, so its box can be read.
      const words: Box[] = [];
      for (const wordMatch of candidate.node.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        const start = wordMatch.index ?? 0;
        range.setStart(candidate.node, start);
        range.setEnd(candidate.node, start + wordMatch[0].length);
        ranges.push(range);
        words.push(boxOfRects(Array.from(range.getClientRects())));
      }
      return { found: true, words };
    });

    if (shouldHighlight) {
      // The highlight makes the text transparent. A style sheet is added for it, and the sheet is removed again by
      // removeHighlightInPage, which the caller always runs.
      CSS.highlights.set(highlightName, new Highlight(...ranges));
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(
        `::highlight(${highlightName}) { color: transparent; -webkit-text-fill-color: transparent; -webkit-text-stroke-color: transparent; text-shadow: none; }`,
      );
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      (globalThis as { pixelFirewallHighlightSheet?: CSSStyleSheet }).pixelFirewallHighlightSheet =
        sheet;
    }
    return results;
  };

  // Runs inside each frame's isolated world. Removes the highlight and the style sheet that placeTextsInPage added.
  const removeHighlightInPage = (highlightName: string): void => {
    CSS.highlights.delete(highlightName);
    const holder = globalThis as { pixelFirewallHighlightSheet?: CSSStyleSheet };
    const sheet = holder.pixelFirewallHighlightSheet;
    if (sheet !== undefined) {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
        (existing) => existing !== sheet,
      );
      delete holder.pixelFirewallHighlightSheet;
    }
  };

  const opened = await openFrameWorlds(page, frames, scripts);
  const session = await page.context().newCDPSession(page);
  try {
    const mainWorld = opened.worlds.find((world) => world.parentFrameId === null);
    if (mainWorld === undefined) {
      throw new Error('The main frame of the page is not part of the probe');
    }

    // Runs one expression in a frame's isolated world and returns its value, after checking that it did not fail.
    const evaluateIn = async (world: FrameWorld, expression: string): Promise<unknown> => {
      const evaluated = await world.session.send('Runtime.evaluate', {
        expression,
        contextId: world.contextId,
        returnByValue: true,
      });
      if (evaluated.exceptionDetails !== undefined) {
        const details = evaluated.exceptionDetails;
        throw new Error(
          `The page probe failed in a frame: ${details.exception?.description ?? details.text}`,
        );
      }
      return evaluated.result.value;
    };

    // The screen of the main frame: where the page is scrolled to, the size of the screen, and the height of the page.
    // The part of the page that is on the screen is taken without the slower beyond-viewport mode.
    interface PageScreen extends CaptureViewport {
      readonly documentHeight: number;
    }
    const readScreen = async (): Promise<PageScreen> => {
      const value: unknown = await evaluateIn(
        mainWorld,
        '({ x: window.scrollX, y: window.scrollY, width: document.documentElement.clientWidth, height: document.documentElement.clientHeight, documentHeight: document.documentElement.scrollHeight })',
      );
      if (
        typeof value !== 'object' ||
        value === null ||
        !('x' in value) ||
        !('y' in value) ||
        !('width' in value) ||
        !('height' in value) ||
        !('documentHeight' in value) ||
        typeof value.x !== 'number' ||
        typeof value.y !== 'number' ||
        typeof value.width !== 'number' ||
        typeof value.height !== 'number' ||
        typeof value.documentHeight !== 'number'
      ) {
        throw new Error('The screen of the page was not returned as numbers');
      }
      return {
        x: value.x,
        y: value.y,
        width: value.width,
        height: value.height,
        documentHeight: value.documentHeight,
      };
    };
    const isSameScreen = (first: PageScreen, second: PageScreen): boolean =>
      first.x === second.x &&
      first.y === second.y &&
      first.width === second.width &&
      first.height === second.height &&
      first.documentHeight === second.documentHeight;

    const startScreen = await readScreen();

    // Scrolls the page so that the box is at its place on the screen: in the middle, when the box is not on the screen
    // now, or at request.screenShare when it is set. The proxy never scrolls, so the box is then taken beyond the screen
    // instead (captureBoxImages).
    const showBox = async (box: Box): Promise<PageScreen> => {
      const screen = await readScreen();
      if (request.reach === 'no-scroll') {
        return screen;
      }
      if (request.screenShare === undefined && isBoxOnScreen(box, screen)) {
        return screen;
      }
      const share = request.screenShare ?? 0.5;
      const lowestTop = Math.max(0, screen.documentHeight - screen.height);
      const top = Math.min(Math.max(0, box.y + box.height / 2 - screen.height * share), lowestTop);
      await evaluateIn(
        mainWorld,
        `window.scrollTo({ top: ${JSON.stringify(top)}, left: window.scrollX, behavior: 'instant' })`,
      );
      return readScreen();
    };

    // Puts the page back where the probe found it. Nothing is done when the page was not moved.
    const restoreStartScreen = async (): Promise<void> => {
      if (request.reach === 'no-scroll') {
        return;
      }
      const screen = await readScreen();
      if (screen.x !== startScreen.x || screen.y !== startScreen.y) {
        await evaluateIn(
          mainWorld,
          `window.scrollTo({ top: ${JSON.stringify(startScreen.y)}, left: ${JSON.stringify(startScreen.x)}, behavior: 'instant' })`,
        );
      }
    };

    // The targets as each frame sees them: boxes minus the frame's origin in the main document.
    const localTargetsOf = (world: FrameWorld, targets: readonly ProbeTarget[]): ProbeTarget[] =>
      targets.map((target) => ({
        text: target.text,
        box: {
          x: target.box.x - world.origin.x,
          y: target.box.y - world.origin.y,
          width: target.box.width,
          height: target.box.height,
        },
      }));

    // Reads the answer of placeTextsInPage for one frame, and checks its shape before it is used.
    const readPlacesOf = (value: unknown, count: number): { found: boolean; words: Box[] }[] => {
      if (!Array.isArray(value) || value.length !== count) {
        throw new Error('The page probe returned an unexpected answer');
      }
      return value.map((item: unknown) => {
        if (
          typeof item !== 'object' ||
          item === null ||
          !('found' in item) ||
          typeof item.found !== 'boolean' ||
          !('words' in item) ||
          !Array.isArray(item.words)
        ) {
          throw new Error('The page probe returned an unexpected answer');
        }
        const words: Box[] = item.words.map((word: unknown) => {
          if (
            typeof word !== 'object' ||
            word === null ||
            !('x' in word) ||
            !('y' in word) ||
            !('width' in word) ||
            !('height' in word) ||
            typeof word.x !== 'number' ||
            typeof word.y !== 'number' ||
            typeof word.width !== 'number' ||
            typeof word.height !== 'number'
          ) {
            throw new Error('The page probe returned an unexpected word box');
          }
          return { x: word.x, y: word.y, width: word.width, height: word.height };
        });
        return { found: item.found, words };
      });
    };

    // Finds the targets in every frame, at the place the page is scrolled to now, and returns per target the words in
    // the main document (from the first frame that has the text), or null when no frame has it.
    const hideTexts = async (targets: readonly ProbeTarget[]): Promise<(Box[] | null)[]> => {
      const wordBoxes: (Box[] | null)[] = targets.map(() => null);
      for (const world of opened.worlds) {
        const expression = `(${placeTextsInPage.toString()})(${JSON.stringify(localTargetsOf(world, targets))}, true, ${JSON.stringify(HIGHLIGHT_NAME)})`;
        const places = readPlacesOf(await evaluateIn(world, expression), targets.length);
        places.forEach((place, index) => {
          const existing = wordBoxes[index];
          if (place.found && existing === null) {
            wordBoxes[index] = place.words.map((word) => ({
              x: word.x + world.origin.x,
              y: word.y + world.origin.y,
              width: word.width,
              height: word.height,
            }));
          }
        });
      }
      return wordBoxes;
    };

    const showTexts = async (): Promise<void> => {
      for (const world of opened.worlds) {
        await evaluateIn(
          world,
          `(${removeHighlightInPage.toString()})(${JSON.stringify(HIGHLIGHT_NAME)})`,
        );
      }
    };

    // One picture of a box. The box is taken as it is shown on the screen.
    const captureOne = async (box: Box, screen: CaptureViewport): Promise<string> => {
      const [image] = await captureBoxImages(session, [box], screen);
      if (image === undefined) {
        throw new Error('The page probe took no picture');
      }
      return image;
    };

    // The pictures of one capture box, with the texts of the box hidden for the middle one. The page is moved to the box
    // first. The screen is read before and after the pictures: when it changed, the pictures are not settled.
    interface BoxPictures {
      readonly before: string;
      readonly hidden: string;
      readonly after: string;
      readonly wordBoxes: (Box[] | null)[];
      readonly isSettled: boolean;
    }
    const takeBoxPicturesOnce = async (
      box: Box,
      targets: readonly ProbeTarget[],
    ): Promise<BoxPictures> => {
      const screenBefore = await showBox(box);
      const before = await captureOne(box, screenBefore);
      let wordBoxes: (Box[] | null)[];
      let hidden: string;
      try {
        wordBoxes = await hideTexts(targets);
        hidden = await captureOne(box, screenBefore);
      } finally {
        // Always removed, also when a frame failed: the page must not keep a hidden text.
        await showTexts();
      }
      const after = await captureOne(box, screenBefore);
      const screenAfter = await readScreen();
      return {
        before,
        hidden,
        after,
        wordBoxes,
        isSettled: isSameScreen(screenBefore, screenAfter),
      };
    };
    const takeBoxPictures = async (
      box: Box,
      targets: readonly ProbeTarget[],
    ): Promise<BoxPictures> => {
      for (let attempt = 1; ; attempt++) {
        const pictures = await takeBoxPicturesOnce(box, targets);
        if (pictures.isSettled || attempt === MAXIMUM_SETTLE_ATTEMPTS) {
          return pictures;
        }
      }
    };

    // The picture of a stroke box, with the page moved to it. Settled like the pictures of a box.
    const takeStrokePicture = async (box: Box): Promise<{ image: string; isSettled: boolean }> => {
      for (let attempt = 1; ; attempt++) {
        const screenBefore = await showBox(box);
        const image = await captureOne(box, screenBefore);
        const isSettled = isSameScreen(screenBefore, await readScreen());
        if (isSettled || attempt === MAXIMUM_SETTLE_ATTEMPTS) {
          return { image, isSettled };
        }
      }
    };

    // True when two boxes share some area. A text lies in a capture box only when its box does.
    const intersects = (first: Box, second: Box): boolean =>
      first.x < second.x + second.width &&
      second.x < first.x + first.width &&
      first.y < second.y + second.height &&
      second.y < first.y + first.height;

    const passResults: ProbePassResult[] = [];
    const strokeImages: string[] = [];
    const strokeIsSettled: boolean[] = [];
    try {
      for (const pass of request.passes) {
        const beforeImages: string[] = [];
        const hiddenImages: string[] = [];
        const afterImages: string[] = [];
        const isSettled: boolean[] = [];
        const wordBoxes: (Box[] | null)[] = pass.targets.map(() => null);
        for (const captureBox of pass.captureBoxes) {
          // Only the texts that lie in this box are hidden for its middle picture. Other texts of the pass cannot show
          // in the box, so the box does not need them hidden.
          const inside = pass.targets
            .map((target, index) => ({ target, index }))
            .filter((item) => intersects(item.target.box, captureBox));
          const pictures = await takeBoxPictures(
            captureBox,
            inside.map((item) => item.target),
          );
          if (pictures.isSettled) {
            pictures.wordBoxes.forEach((words, position) => {
              const index = inside[position]?.index;
              if (index !== undefined && words !== null && wordBoxes[index] === null) {
                wordBoxes[index] = words;
              }
            });
          }
          beforeImages.push(pictures.before);
          hiddenImages.push(pictures.hidden);
          afterImages.push(pictures.after);
          isSettled.push(pictures.isSettled);
        }
        passResults.push({ beforeImages, hiddenImages, afterImages, wordBoxes, isSettled });
      }
      for (const box of request.strokeCaptureBoxes) {
        const picture = await takeStrokePicture(box);
        strokeImages.push(picture.image);
        strokeIsSettled.push(picture.isSettled);
      }
    } finally {
      await restoreStartScreen();
    }

    // The texts are read again, after the pictures and with the page back in its place. A text that is found in no
    // frame has moved or gone.
    const placesFound: boolean[] = request.placeTargets.map(() => false);
    for (const world of opened.worlds) {
      const expression = `(${placeTextsInPage.toString()})(${JSON.stringify(localTargetsOf(world, request.placeTargets))}, false, ${JSON.stringify(HIGHLIGHT_NAME)})`;
      const places = readPlacesOf(await evaluateIn(world, expression), request.placeTargets.length);
      places.forEach((place, index) => {
        if (place.found) {
          placesFound[index] = true;
        }
      });
    }
    return { passes: passResults, strokeImages, strokeIsSettled, placesFound };
  } finally {
    await session.detach().catch(() => undefined);
    await opened.close();
  }
}
