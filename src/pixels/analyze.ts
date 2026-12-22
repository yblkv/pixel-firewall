import type { Box, Finding } from '../core/finding.js';
import { decide } from '../core/policy.js';
import { isConvincingBlock } from './block-evidence.js';
import { decodeScreenshot } from './decode.js';
import { enhanceFaintContent } from './enhance.js';
import { findHiddenWords } from './hidden-words.js';
import type { OcrEngine } from './ocr-engine.js';
import { createOcrEngine } from './ocr-engine.js';
import type { RegionReading } from './ocr-regions.js';
import { readRegionsWithOcr } from './ocr-regions.js';
import { paintAreasForFinding } from './paint-areas.js';
import { buildOcrAreas } from './region-split.js';
import type { Rect, RgbImage } from './rgb-image.js';
import { rectHeight, rectWidth } from './rgb-image.js';
import { findRulingPixels } from './rulings.js';
import type { TextGroup } from './text-groups.js';
import { groupWordsIntoBlocks } from './text-groups.js';
import type { TileBackgrounds } from './tile-backgrounds.js';
import { createTileBackgrounds } from './tile-backgrounds.js';
import type {
  ReviewedFinding,
  ScreenshotFormat,
  ScreenshotInput,
  ScreenshotOptions,
} from './types.js';
import {
  DEFAULT_MAXIMUM_PIXEL_COUNT,
  DEFAULT_OCR_TIMEOUT_MILLISECONDS,
  DEFAULT_SCREENSHOT_MODE,
} from './types.js';
import { findTileGroups, findWeakRegions } from './weak-regions.js';

// Everything the scan learns about one screenshot. Scanning and cleaning both start from here.
export interface ScreenshotAnalysis {
  readonly format: ScreenshotFormat;
  readonly image: RgbImage;
  readonly backgrounds: TileBackgrounds;
  readonly findings: readonly ReviewedFinding[];
  // Pixel areas of the findings the policy blocks, including the faint pixels of their lines.
  // 'balanced' mode paints over exactly these.
  readonly blockedAreas: readonly Rect[];
  readonly isComplete: boolean;
  readonly incompleteReason: string | null;
  // Picture areas (photos, busy patterns) whose faint content was not read as text. Shown to the user.
  readonly textureAreas: readonly Box[];
}

// Texture areas smaller than this in both directions are noise, such as one stray tile, and are not listed.
const MINIMUM_LISTED_TEXTURE_AREA_SIZE = 32;

function rectToBox(rect: Rect): Box {
  return {
    x: rect.left,
    y: rect.top,
    width: rectWidth(rect),
    height: rectHeight(rect),
  };
}

function toFinding(group: TextGroup): Finding {
  return {
    channel: 'pixels',
    rule: 'low-contrast',
    text: group.text,
    isCommonUiPattern: false,
    evidence: `contrast ${group.contrastRatio.toFixed(2)}:1`,
    box: {
      x: group.rect.left,
      y: group.rect.top,
      width: rectWidth(group.rect),
      height: rectHeight(group.rect),
    },
  };
}

// Uses the engine the caller gave, or creates one for this call and always closes it, even when OCR
// fails. The engine is not created at all when there is nothing to read.
async function readWithEngine(
  providedEngine: OcrEngine | undefined,
  read: (engine: OcrEngine) => Promise<RegionReading>,
): Promise<RegionReading> {
  if (providedEngine !== undefined) {
    return read(providedEngine);
  }
  const engine = createOcrEngine();
  try {
    return await read(engine);
  } finally {
    await engine.close();
  }
}

// Runs the whole search: decode, find faint tiles, read them with OCR, check every word on the
// original pixels, group the words and apply the policy.
export async function analyzeScreenshot(
  input: ScreenshotInput,
  options: ScreenshotOptions,
): Promise<ScreenshotAnalysis> {
  const mode = options.mode ?? DEFAULT_SCREENSHOT_MODE;
  const timeoutMilliseconds = options.ocrTimeoutMilliseconds ?? DEFAULT_OCR_TIMEOUT_MILLISECONDS;
  const { format, image } = await decodeScreenshot(
    input,
    options.maximumPixelCount ?? DEFAULT_MAXIMUM_PIXEL_COUNT,
  );
  const backgrounds = createTileBackgrounds(image);
  const enhancement = await enhanceFaintContent(image, backgrounds);
  // Tiles whose faint content is not on paper were already left out of the regions by enhancement.
  const regions = findWeakRegions(enhancement.weakTiles, image.width, image.height);
  // Long straight lines (borders, rules) can join the whole page into one tall OCR area that one worker
  // reads alone. The OCR areas are rebuilt for such areas only; the paint areas keep the regions above.
  const rulingPixels = findRulingPixels(enhancement.image);
  const ocrAreas = buildOcrAreas(enhancement, rulingPixels, regions, image.width, image.height);
  const textureAreas = findTileGroups(enhancement.texturedTiles, image.width, image.height)
    .filter(
      (area) =>
        rectWidth(area) >= MINIMUM_LISTED_TEXTURE_AREA_SIZE ||
        rectHeight(area) >= MINIMUM_LISTED_TEXTURE_AREA_SIZE,
    )
    .map(rectToBox);

  // Fast path: without OCR areas (no faint text, only rulings) there is nothing to read, so the engine is not started.
  let reading: RegionReading = { words: [], incompleteReason: null };
  if (ocrAreas.length > 0) {
    reading = await readWithEngine(options.ocrEngine, (engine) =>
      readRegionsWithOcr(enhancement.image, ocrAreas, rulingPixels, engine, timeoutMilliseconds),
    );
  }

  const hiddenWords = findHiddenWords(image, reading.words, enhancement.erasedPixels);
  // A block is reported when one of its words is on paper, or when it holds several real words.
  const reviewedGroups = groupWordsIntoBlocks(hiddenWords)
    .filter((group) => isConvincingBlock(group.words))
    .map((group) => {
      const finding = toFinding(group);
      return { reviewed: { finding, decision: decide(finding, mode) }, area: group.rect };
    });

  return {
    format,
    image,
    backgrounds,
    findings: reviewedGroups.map((entry) => entry.reviewed),
    blockedAreas: reviewedGroups
      .filter((entry) => entry.reviewed.decision.action === 'block')
      .flatMap((entry) => paintAreasForFinding(entry.area, regions)),
    isComplete: reading.incompleteReason === null,
    incompleteReason: reading.incompleteReason,
    textureAreas,
  };
}
