import sharp from 'sharp';
import type { Box } from '../../../src/core/finding.js';
import type { CollectedFrames } from '../../../src/dom/collect-frames.js';
import type {
  ProbePassResult,
  ProbeRequest,
  ProbeResult,
  ProbeTarget,
} from '../../../src/dom/paint/probe-types.js';
import type { PixelProbe } from '../../../src/dom/paint/resolve-pending.js';

// Test helper: the probe of a page, without a browser. A text that is drawn is shown as black stripes on white, a
// text that is not drawn leaves the white background. Hiding a text removes it from the hidden picture, as the
// highlight does in the page. Texts are told apart by their boxes.

export interface SimulatedOptions {
  // Whether the text in this box is drawn on the page (visible to the reader).
  readonly isTextVisible: (textBox: Box) => boolean;
  // The page as it is read again when the probe finds the texts moved.
  readonly collect: () => CollectedFrames;
  // The first this many probes find the texts moved.
  readonly movedProbes?: number;
  // The texts in these boxes are animated: their last picture differs from the first one in many pixels.
  readonly isAnimatedTextBox?: (textBox: Box) => boolean;
  // The texts in these boxes are never where they were read: their place is reported as not found on every probe.
  readonly isAlwaysMovingTextBox?: (textBox: Box) => boolean;
  // The page moved while the pictures of the texts in these boxes were taken: the pictures are not settled.
  readonly isUnsettledTextBox?: (textBox: Box) => boolean;
  // Words of the texts that another element covers on the page: their ink is not drawn. The word index is in the order
  // of the words of the text.
  readonly isWordCovered?: (textBox: Box, wordIndex: number) => boolean;
}

export interface SimulatedProbe extends PixelProbe {
  readonly probeCount: () => number;
  readonly requests: () => readonly ProbeRequest[];
}

// Splits a text box into one box per word, side by side. The page would report the real word boxes.
function wordBoxesOf(text: string, box: Box): Box[] {
  const wordCount = text.trim().split(/\s+/).length;
  const width = box.width / wordCount;
  return Array.from({ length: wordCount }, (_, index) => ({
    x: box.x + index * width,
    y: box.y,
    width,
    height: box.height,
  }));
}

// The pixels of one capture box: white, with black stripes where the drawn texts are.
function pixelsOf(
  captureBox: Box,
  drawnTexts: readonly ProbeTarget[],
  isWordCovered: (textBox: Box, wordIndex: number) => boolean,
): Buffer {
  const width = Math.round(captureBox.width);
  const height = Math.round(captureBox.height);
  const pixels = Buffer.alloc(width * height * 3, 255);
  for (const target of drawnTexts) {
    for (const [wordIndex, ink] of wordBoxesOf(target.text, target.box).entries()) {
      if (isWordCovered(target.box, wordIndex)) {
        continue;
      }
      const left = Math.floor(ink.x - captureBox.x);
      const right = Math.ceil(ink.x + ink.width - captureBox.x);
      const top = Math.floor(ink.y - captureBox.y);
      const bottom = Math.ceil(ink.y + ink.height - captureBox.y);
      // Every third column of the word's box is ink: a drawn word has stripes, which pass the share of columns that
      // a word needs, while the background stays the most common color of the text box.
      for (let column = Math.max(0, left); column < Math.min(width, right); column += 3) {
        for (let row = Math.max(0, top); row < Math.min(height, bottom); row++) {
          const offset = (row * width + column) * 3;
          pixels.fill(0, offset, offset + 3);
        }
      }
    }
  }
  return pixels;
}

// The pixels as PNG, as base64 text, the same form the page probe answers with.
async function pictureOf(pixels: Buffer, captureBox: Box): Promise<string> {
  const width = Math.round(captureBox.width);
  const height = Math.round(captureBox.height);
  const png = await sharp(pixels, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
  return png.toString('base64');
}

// The picture of the drawn texts, with every third pixel inside the animated texts gray: far more than the share
// that counts as a still page.
async function movingPictureOf(
  captureBox: Box,
  drawnTexts: readonly ProbeTarget[],
  animatedTexts: readonly ProbeTarget[],
  isWordCovered: (textBox: Box, wordIndex: number) => boolean,
): Promise<string> {
  const pixels = pixelsOf(captureBox, drawnTexts, isWordCovered);
  const width = Math.round(captureBox.width);
  const height = Math.round(captureBox.height);
  for (const text of animatedTexts) {
    const top = Math.max(0, Math.floor(text.box.y - captureBox.y));
    const bottom = Math.min(height, Math.ceil(text.box.y + text.box.height - captureBox.y));
    const left = Math.max(0, Math.floor(text.box.x - captureBox.x));
    const right = Math.min(width, Math.ceil(text.box.x + text.box.width - captureBox.x));
    for (let row = top; row < bottom; row++) {
      for (let column = left; column < right; column++) {
        if ((row + column) % 3 === 0) {
          const offset = (row * width + column) * 3;
          pixels.fill(128, offset, offset + 3);
        }
      }
    }
  }
  return pictureOf(pixels, captureBox);
}

function isInside(box: Box, container: Box): boolean {
  return (
    box.x >= container.x &&
    box.y >= container.y &&
    box.x + box.width <= container.x + container.width &&
    box.y + box.height <= container.y + container.height
  );
}

// All texts of the request, each once: the texts of the passes and the text nodes of the page check.
function pageTextsOf(request: ProbeRequest): ProbeTarget[] {
  const targets = [...request.passes.flatMap((pass) => pass.targets), ...request.placeTargets];
  return targets.filter(
    (target, index) => targets.findIndex((other) => other.box === target.box) === index,
  );
}

export function simulatedProbe(options: SimulatedOptions): SimulatedProbe {
  const isWordCovered = options.isWordCovered ?? (() => false);
  let probeCount = 0;
  const requests: ProbeRequest[] = [];

  // True when a text in the capture box is one that moved while the box was taken.
  const isUnsettledInside = (captureBox: Box, targets: readonly ProbeTarget[]): boolean =>
    targets.some(
      (target) =>
        isInside(target.box, captureBox) && options.isUnsettledTextBox?.(target.box) === true,
    );
  const probe = async (request: ProbeRequest): Promise<ProbeResult> => {
    probeCount++;
    requests.push(request);
    const isMoved = probeCount <= (options.movedProbes ?? 0);
    const pageTexts = pageTextsOf(request);
    // The texts that are drawn on the page, before the probe hides anything.
    const drawnTexts = pageTexts.filter((target) => options.isTextVisible(target.box));
    const passes: ProbePassResult[] = [];
    for (const pass of request.passes) {
      const passBoxes = new Set(pass.targets.map((target) => target.box));
      const beforeImages: string[] = [];
      const hiddenImages: string[] = [];
      const afterImages: string[] = [];
      for (const captureBox of pass.captureBoxes) {
        const inside = drawnTexts.filter((target) => isInside(target.box, captureBox));
        const withoutPass = inside.filter((target) => !passBoxes.has(target.box));
        beforeImages.push(await pictureOf(pixelsOf(captureBox, inside, isWordCovered), captureBox));
        hiddenImages.push(
          await pictureOf(pixelsOf(captureBox, withoutPass, isWordCovered), captureBox),
        );
        const animatedTexts = inside.filter(
          (target) => options.isAnimatedTextBox?.(target.box) === true,
        );
        afterImages.push(
          animatedTexts.length > 0
            ? await movingPictureOf(captureBox, inside, animatedTexts, isWordCovered)
            : await pictureOf(pixelsOf(captureBox, inside, isWordCovered), captureBox),
        );
      }
      passes.push({
        beforeImages,
        hiddenImages,
        afterImages,
        wordBoxes: pass.targets.map((target) => wordBoxesOf(target.text, target.box)),
        isSettled: pass.captureBoxes.map(
          (captureBox) => !isUnsettledInside(captureBox, pass.targets),
        ),
      });
    }
    const strokeImages: string[] = [];
    for (const captureBox of request.strokeCaptureBoxes) {
      const inside = drawnTexts.filter((target) => isInside(target.box, captureBox));
      strokeImages.push(await pictureOf(pixelsOf(captureBox, inside, isWordCovered), captureBox));
    }
    return {
      passes,
      strokeImages,
      strokeIsSettled: request.strokeCaptureBoxes.map(() => true),
      placesFound: request.placeTargets.map(
        (target) => !(isMoved || options.isAlwaysMovingTextBox?.(target.box) === true),
      ),
    };
  };

  return {
    reach: 'no-scroll',
    probe,
    collect: () => Promise.resolve(options.collect()),
    probeCount: () => probeCount,
    requests: () => requests,
  };
}
