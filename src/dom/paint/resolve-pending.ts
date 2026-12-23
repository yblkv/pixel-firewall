import type { Box } from '../../core/finding.js';
import { MINIMUM_SENTENCE_WORDS } from '../../core/policy.js';
import { countWords } from '../../core/words.js';
import { isInstructionLike } from '../../injection/score.js';
import { decodeScreenshot } from '../../pixels/decode.js';
import type { RgbImage } from '../../pixels/rgb-image.js';
import { DEFAULT_MAXIMUM_PIXEL_COUNT } from '../../pixels/types.js';
import { analyzeCollectedFrames, type CollectionAnalysis } from '../analyze-collected.js';
import type { AnalyzedEntry, PendingText } from '../analyze-frame.js';
import type { CollectedFrames } from '../collect-frames.js';
import { endOfLongestCommand, type LocatedFinding } from '../merge.js';
import type { PageWindow } from '../snapshot.js';
import { isBoxOnScreen } from './capture-boxes.js';
import { cropCapture } from './crop-capture.js';
import { decideTextPaint, type TextPaintVerdict } from './decide-text-paint.js';
import {
  decideToggledPaint,
  hasLetterOrDigit,
  hiddenVerdictOfBox,
  judgeToggledWords,
  type PaintSnapshots,
  type WordPicture,
} from './decide-toggled-paint.js';
import {
  type CaptureLimits,
  MAXIMUM_CAPTURE_HEIGHT,
  MAXIMUM_CAPTURE_WIDTH,
  planCaptures,
} from './plan-captures.js';
import { MAXIMUM_PASSES, planPasses } from './plan-passes.js';
import type { PageReach, ProbeRequest, ProbeResult, ProbeTarget } from './probe-types.js';

// More screenshots than this cannot be taken within the time limit. Commands are planned first and must fit, or the
// check fails. Ordinary texts that do not fit are not checked and count as moving (see planWithinLimit).
// Texts that are close share one screenshot (see planCaptures).
export const MAXIMUM_CAPTURES = 40;
// The page may change while it is checked (a carousel, a cookie banner sliding in, an animation). A text that
// changed is checked again, with the page read again first. This many attempts at most, per text.
export const MAXIMUM_PROBE_ATTEMPTS = 3;
// On a page taller than this, the proxy takes pictures beyond the screen only for commands. Such a picture costs
// seconds on a long page, and the proxy cannot afford it for every text. The scan is not limited this way: it scrolls.
const LONG_PAGE_HEIGHT = 16384;
// The verdict of a command that kept changing on the page. A command is never let through unchecked.
const NOT_CONFIRMED_VERDICT: TextPaintVerdict = {
  kind: 'hidden',
  rule: 'not-visible',
  evidence: 'could not be confirmed: the page kept changing here',
};

// The places on the screen where a hidden text is shown again, as shares of the screen height from its top. A fixed bar
// may cover a text at one place and not at another (see recheckHiddenUnits).
const RECHECK_SCREEN_SHARES = [0.2, 0.5];
// Most groups of hidden texts a page is rechecked for. A group after this count keeps its hidden verdict. A page with no
// hidden command and no low-contrast text takes no recheck at all.
export const MAXIMUM_RECHECKED_UNITS = 20;

// The page side of the check: the probe takes the pictures, and collect reads the whole page again. The reach tells
// the probe whether it may move the page to a text (the scan) or not (the proxy).
export interface PixelProbe {
  readonly reach: PageReach;
  readonly probe: (request: ProbeRequest) => Promise<ProbeResult>;
  readonly collect: () => Promise<CollectedFrames>;
  // The texts that are checked. A text outside the scope is not photographed and is not counted. Without a scope,
  // every text is checked. The verification after a scroll checks only the texts over the places it confirms.
  readonly isInScope?: (box: Box) => boolean;
}

// True when the text is one the probe checks (see PixelProbe.isInScope).
function isCheckInScope(check: PendingText, pixelProbe: PixelProbe): boolean {
  return pixelProbe.isInScope === undefined || pixelProbe.isInScope(check.box);
}

export interface ResolvedPage {
  readonly analysis: CollectionAnalysis;
  readonly located: LocatedFinding[];
  // Texts that kept changing on the page and are not commands, or that did not fit in the pictures. They are neither
  // blocked nor reported as findings, and the caller warns about them.
  readonly movingTextCount: number;
  // The boxes of the texts that are counted as moving. A place over one of them is not confirmed as visible.
  readonly movingBoxes: readonly Box[];
}

// A failure of the check itself: a picture was not taken, an answer is malformed, or the commands need too many
// pictures. The page is then not shown, because nothing was checked.
export class PixelCheckError extends Error {}

// The checks of one attempt, planned before the probe runs. Each pass lists its checks in the order of its request.
interface PlannedPass {
  readonly checks: readonly PendingText[];
  readonly captureBoxes: readonly Box[];
  readonly captureIndexOf: readonly number[];
}

interface PlannedChecks {
  readonly request: ProbeRequest;
  readonly passes: readonly PlannedPass[];
  // The checks that are not in any pass: they could not be hidden without hiding another text too (see planPasses).
  readonly overflowChecks: readonly PendingText[];
  readonly strokeChecks: readonly PendingText[];
  readonly strokeCaptureBoxes: readonly Box[];
  readonly strokeCaptureIndexOf: readonly number[];
  // The checks of text nodes, in the order of request.placeTargets.
  readonly placeChecks: readonly PendingText[];
  // The number of pictures the probe takes for these checks (each pass takes three, but this counts its captures).
  readonly captureCount: number;
}

// The words of one judged command piece. `hiddenVerdict` is the verdict of the piece when none of its words shows. It is
// read only then, so it is the hidden verdict, or the verdict of a text that is not judged word by word.
interface JudgedWords {
  readonly showsWord: readonly boolean[];
  readonly hiddenVerdict: TextPaintVerdict;
}

// What one judged check gives: its verdict, or the words that show. A command gets its verdict from its group.
type CheckOutcome =
  | { readonly kind: 'verdict'; readonly verdict: TextPaintVerdict }
  | { readonly kind: 'words'; readonly judged: JudgedWords };

// A command may have up to this many hidden words (words with a letter or a digit) and still be visible, when the
// words that show are a command by themselves. The rest of the command is then not a hidden part of the page's text
// that the agent would receive, because the visible part is blocked. More hidden words are a hidden command part.
const MAXIMUM_HIDDEN_COMMAND_WORDS = 2;

// The pending texts that the policy could block, which of them are commands, and the commands as groups. A group is
// one command read as one text: a piece by itself, or a stretch of pieces of one run (see markCommandPieces). Only the
// groups get their verdict from the words that show; a block that holds a command and other text is not one group.
// `commandChecks` is the same set as the pieces of `commandGroups`: commands are planned first and checked on a long page.
interface SignificantPending {
  readonly checks: readonly PendingText[];
  readonly commandChecks: ReadonlySet<PendingText>;
  readonly commandGroups: readonly (readonly PendingText[])[];
}

// The words of a text, split the same way as the page does (see probe-page.ts): a run of characters without spaces.
function wordsOf(text: string): string[] {
  return text.match(/\S+/g) ?? [];
}

// True when the pieces, read as one text with spaces or without them, are a command. A word split by markup is then
// found too.
function isCommandText(pieces: readonly string[]): boolean {
  return isInstructionLike(pieces.join(' ')) || isInstructionLike(pieces.join(''));
}

function isCommandGroup(members: readonly PendingText[]): boolean {
  return isCommandText(members.map((member) => member.text));
}

// A group of pending pieces of one block is judged together, so that a command split over several <span>s
// is recognised.
function isSignificantGroup(members: readonly PendingText[]): boolean {
  if (isCommandGroup(members)) {
    return true;
  }
  // Same rule as the policy: a long hidden sentence is blocked only when it is not a common UI pattern.
  const everyCommon = members.every((member) => member.isCommonUiPattern);
  const spaced = members.map((member) => member.text).join(' ');
  return !everyCommon && countWords(spaced) >= MINIMUM_SENTENCE_WORDS;
}

// Pending texts that follow each other, with no other entry between them. Texts of different blocks are in one run.
function pendingRunsOf(entries: readonly AnalyzedEntry[]): PendingText[][] {
  const runs: PendingText[][] = [];
  let run: PendingText[] = [];
  for (const entry of entries) {
    if (entry.kind === 'pending') {
      run.push(entry.pending);
      continue;
    }
    if (run.length > 0) {
      runs.push(run);
    }
    run = [];
  }
  if (run.length > 0) {
    runs.push(run);
  }
  return runs;
}

// Adds the commands of a run to the groups: each piece that is a command by itself, and each stretch of pieces that
// reads as one command. The stretches are found by the same search as the joining of findings (see merge.ts), so a
// command split over several blocks is judged in the same way whether it is joined or not.
function markCommandPieces(run: readonly PendingText[], commandGroups: PendingText[][]): void {
  const texts = run.map((piece) => piece.text);
  let start = 0;
  while (start < run.length) {
    const piece = run[start];
    if (piece === undefined) {
      break;
    }
    if (isInstructionLike(piece.text)) {
      commandGroups.push([piece]);
      start++;
      continue;
    }
    const end = endOfLongestCommand(texts, start);
    if (end === -1) {
      start++;
      continue;
    }
    commandGroups.push(run.slice(start, end));
    start = end;
  }
}

// The pending texts that the policy could block. Only these get a screenshot. Other pending texts are not
// shown as findings, because the balanced policy would not block them either.
function significantPendingOf(entries: readonly AnalyzedEntry[]): SignificantPending {
  const groups = new Map<string, PendingText[]>();
  for (const entry of entries) {
    if (entry.kind === 'pending') {
      const members = groups.get(entry.pending.blockKey) ?? [];
      members.push(entry.pending);
      groups.set(entry.pending.blockKey, members);
    }
  }
  const significant = new Set<PendingText>();
  for (const members of groups.values()) {
    if (isSignificantGroup(members)) {
      for (const member of members) {
        significant.add(member);
      }
    }
  }
  const commandGroups: PendingText[][] = [];
  for (const run of pendingRunsOf(entries)) {
    markCommandPieces(run, commandGroups);
  }
  const commandChecks = new Set(commandGroups.flat());
  const checks = entries.flatMap((entry) =>
    entry.kind === 'pending' && (significant.has(entry.pending) || commandChecks.has(entry.pending))
      ? [entry.pending]
      : [],
  );
  return { checks, commandChecks, commandGroups };
}

// Identifies a text across attempts: the same text in the same place of the same block. When the page moves, the
// key changes, and the text is checked again.
function keyOf(check: PendingText): string {
  const { x, y, width, height } = check.box;
  return [check.blockKey, check.text, x, y, width, height].join('\n');
}

function targetOf(check: PendingText): ProbeTarget {
  return { text: check.text, box: check.box };
}

function hasArea(box: Box): boolean {
  return box.width > 0 && box.height > 0;
}

// The size of one capture. The scan takes captures of the screen, because it scrolls to each text. The proxy takes
// captures beyond the screen (see capture-boxes.ts), so its captures may be taller.
function captureLimitsOf(reach: PageReach, mainWindow: PageWindow): CaptureLimits {
  if (reach === 'scroll') {
    return { maximumWidth: mainWindow.viewportWidth, maximumHeight: mainWindow.viewportHeight };
  }
  return { maximumWidth: MAXIMUM_CAPTURE_WIDTH, maximumHeight: MAXIMUM_CAPTURE_HEIGHT };
}

// True when the probe can take a picture of the check now. On a long page the proxy takes pictures only of the texts
// on the screen and of the commands. Other texts are not probed: they count as moving, like a text that kept changing.
function canProbe(
  check: PendingText,
  reach: PageReach,
  mainWindow: PageWindow | null,
  commandChecks: ReadonlySet<PendingText>,
): boolean {
  if (
    reach === 'scroll' ||
    mainWindow === null ||
    mainWindow.rootScrollHeight <= LONG_PAGE_HEIGHT
  ) {
    return true;
  }
  if (commandChecks.has(check)) {
    return true;
  }
  return isBoxOnScreen(check.box, {
    x: mainWindow.scrollX,
    y: mainWindow.scrollY,
    width: mainWindow.viewportWidth,
    height: mainWindow.viewportHeight,
  });
}

// Plans the probe for the given checks: the passes (texts that can be hidden, grouped so that no two overlap), the
// pictures of the other texts, and the text nodes that must stay in place. The texts beyond the passes limit are
// not probed at all.
function planChecksOf(
  checks: readonly PendingText[],
  reach: PageReach,
  limits: CaptureLimits,
  screenShare?: number,
): PlannedChecks {
  const toggleChecks = checks.filter((check) => check.canToggle);
  const strokeAll = checks.filter((check) => !check.canToggle);
  const passPlan = planPasses(toggleChecks.map((check) => check.box));
  const passCount = Math.min(passPlan.passCount, MAXIMUM_PASSES);
  const overflowChecks = toggleChecks.filter(
    (_, index) => (passPlan.passOf[index] ?? 0) >= MAXIMUM_PASSES,
  );
  const passes: PlannedPass[] = [];
  for (let passIndex = 0; passIndex < passCount; passIndex++) {
    const passChecks = toggleChecks.filter((_, index) => passPlan.passOf[index] === passIndex);
    const captures = planCaptures(
      passChecks.map((check) => check.box),
      limits,
    );
    passes.push({
      checks: passChecks,
      captureBoxes: captures.captureBoxes,
      captureIndexOf: captures.captureIndexOf,
    });
  }
  const strokePlan = planCaptures(
    strokeAll.map((check) => check.box),
    limits,
  );
  // Each pass takes three pictures of its captures, but the limit counts the captures themselves.
  const captureCount =
    passes.reduce((total, pass) => total + pass.captureBoxes.length, 0) +
    strokePlan.captureBoxes.length;
  const probedChecks = checks.filter((check) => !overflowChecks.includes(check));
  const placeChecks = probedChecks.filter((check) => check.isTextNode);
  return {
    request: {
      reach,
      passes: passes.map((pass) => ({
        targets: pass.checks.map(targetOf),
        captureBoxes: pass.captureBoxes,
      })),
      strokeCaptureBoxes: strokePlan.captureBoxes,
      placeTargets: placeChecks.map(targetOf),
      ...(screenShare === undefined ? {} : { screenShare }),
    },
    passes,
    overflowChecks,
    strokeChecks: strokeAll,
    strokeCaptureBoxes: strokePlan.captureBoxes,
    strokeCaptureIndexOf: strokePlan.captureIndexOf,
    placeChecks,
    captureCount,
  };
}

// Plans one attempt within the picture limit. The commands are planned first, and they must fit: otherwise the check
// fails before any picture is taken. Ordinary texts are then added in page order as far as the limit allows. The
// rest are not probed in this attempt, so they count as moving. The largest count that fits is found by halving the
// range, and each count that is used has been planned and found to fit.
function planWithinLimit(
  checks: readonly PendingText[],
  commandChecks: ReadonlySet<PendingText>,
  reach: PageReach,
  limits: CaptureLimits,
  screenShare?: number,
): PlannedChecks {
  const commandList = checks.filter((check) => commandChecks.has(check));
  const ordinaryList = checks.filter((check) => !commandChecks.has(check));
  const commandPlan = planChecksOf(commandList, reach, limits, screenShare);
  if (commandPlan.captureCount > MAXIMUM_CAPTURES) {
    throw new PixelCheckError(
      `The page needs ${commandPlan.captureCount} screenshots to check its commands, the limit is ${MAXIMUM_CAPTURES}.`,
    );
  }
  let fittingCount = 0;
  let fittingPlan = commandPlan;
  let highestCount = ordinaryList.length;
  while (fittingCount < highestCount) {
    const candidateCount = Math.ceil((fittingCount + highestCount) / 2);
    const candidatePlan = planChecksOf(
      [...commandList, ...ordinaryList.slice(0, candidateCount)],
      reach,
      limits,
      screenShare,
    );
    if (candidatePlan.captureCount <= MAXIMUM_CAPTURES) {
      fittingCount = candidateCount;
      fittingPlan = candidatePlan;
    } else {
      highestCount = candidateCount - 1;
    }
  }
  return fittingPlan;
}

// Decodes the pictures of one probe answer. Each picture is decoded once. A picture that cannot be read is a failed check.
async function decodeAll(images: readonly string[]): Promise<RgbImage[]> {
  const decoded: RgbImage[] = [];
  for (const image of images) {
    try {
      decoded.push(
        (await decodeScreenshot(Buffer.from(image, 'base64'), DEFAULT_MAXIMUM_PIXEL_COUNT)).image,
      );
    } catch {
      throw new PixelCheckError('A screenshot of the page could not be read.');
    }
  }
  return decoded;
}

// The part of a picture that covers one box. A box outside its picture is a bug in the probe, and the check fails.
function cropOrFail(image: RgbImage | undefined, captureBox: Box | undefined, box: Box): RgbImage {
  if (image === undefined || captureBox === undefined) {
    throw new PixelCheckError('A screenshot of a text is missing.');
  }
  const crop = cropCapture(image, captureBox, box);
  if (crop.width === 0 || crop.height === 0) {
    throw new PixelCheckError('A text is outside its screenshot.');
  }
  return crop;
}

// A probe that failed because a frame of the page went away while the page was read. The page changed, so the
// texts are checked again. Any other failure of the probe is a real failure and stays one.
function isPageChangedError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /Cannot find context with specified id|Execution context was destroyed/.test(error.message)
  );
}

// Judges the planned checks of one attempt. The result has one entry per check: its outcome, or null when the text
// could not be judged now (it moved, its words were not found, or it kept changing inside its box). A stable text gets
// its outcome at once, whatever the other texts do.
async function judgeChecks(
  planned: PlannedChecks,
  pixelProbe: PixelProbe,
  commandChecks: ReadonlySet<PendingText>,
): Promise<Map<string, CheckOutcome | null>> {
  const outcomes = new Map<string, CheckOutcome | null>();
  for (const check of planned.overflowChecks) {
    outcomes.set(keyOf(check), null);
  }
  const judgedChecks = [...planned.passes.flatMap((pass) => pass.checks), ...planned.strokeChecks];
  let result: ProbeResult;
  try {
    result = await pixelProbe.probe(planned.request);
  } catch (error) {
    if (!isPageChangedError(error)) {
      throw error;
    }
    for (const check of judgedChecks) {
      outcomes.set(keyOf(check), null);
    }
    return outcomes;
  }
  if (result.passes.length !== planned.passes.length) {
    throw new PixelCheckError('The screenshots do not match the texts that were checked.');
  }
  if (result.placesFound.length !== planned.placeChecks.length) {
    throw new PixelCheckError('The page check does not match the texts that were checked.');
  }
  // A text that is not in its place is judged in the next attempt. The places are known for the text nodes only.
  const isPlaceFound = new Map<PendingText, boolean>(
    planned.placeChecks.map((check, index) => [check, result.placesFound[index] === true]),
  );
  for (const [passIndex, pass] of planned.passes.entries()) {
    const passResult = result.passes[passIndex];
    if (passResult === undefined) {
      throw new PixelCheckError('The screenshots do not match the texts that were checked.');
    }
    const before = await decodeAll(passResult.beforeImages);
    const hidden = await decodeAll(passResult.hiddenImages);
    const after = await decodeAll(passResult.afterImages);
    for (const [index, check] of pass.checks.entries()) {
      if (isPlaceFound.get(check) === false) {
        outcomes.set(keyOf(check), null);
        continue;
      }
      // The page moved while the pictures of this box were taken: the text is judged in the next attempt.
      if (passResult.isSettled[pass.captureIndexOf[index] ?? -1] !== true) {
        outcomes.set(keyOf(check), null);
        continue;
      }
      // The page gives one box per word. Without a box for each word, or without any word that has an area, the text
      // was not found as it is: it is judged in the next attempt.
      const wordBoxes = passResult.wordBoxes[index] ?? [];
      if (wordBoxes.length !== wordsOf(check.text).length || !wordBoxes.some(hasArea)) {
        outcomes.set(keyOf(check), null);
        continue;
      }
      const captureIndex = pass.captureIndexOf[index] ?? -1;
      const captureBox = pass.captureBoxes[captureIndex];
      const snapshotsOf = (box: Box): PaintSnapshots => ({
        before: cropOrFail(before[captureIndex], captureBox, box),
        hidden: cropOrFail(hidden[captureIndex], captureBox, box),
        after: cropOrFail(after[captureIndex], captureBox, box),
      });
      if (check.expectedColor === null) {
        throw new PixelCheckError('A text that is hidden by a highlight has no known color.');
      }
      // A word with no area counts as a word that does not show.
      const words = wordsOf(check.text);
      const wordPictures = wordBoxes.map((box, wordIndex): WordPicture | null => {
        const word = words[wordIndex];
        if (word === undefined || !hasArea(box)) {
          return null;
        }
        return { text: word, snapshots: snapshotsOf(box) };
      });
      const boxSnapshots = snapshotsOf(check.box);
      if (commandChecks.has(check)) {
        const judgement = judgeToggledWords(boxSnapshots, wordPictures);
        if (judgement.kind === 'unstable') {
          outcomes.set(keyOf(check), null);
          continue;
        }
        const judged: JudgedWords = {
          showsWord: judgement.showsWord,
          hiddenVerdict: hiddenVerdictOfBox(
            boxSnapshots,
            check.expectedColor,
            check.isReadableByStyles,
          ),
        };
        outcomes.set(keyOf(check), { kind: 'words', judged });
        continue;
      }
      const verdict = decideToggledPaint(
        boxSnapshots,
        wordPictures,
        check.expectedColor,
        check.isReadableByStyles,
      );
      outcomes.set(keyOf(check), verdict.kind === 'unstable' ? null : { kind: 'verdict', verdict });
    }
  }
  if (result.strokeImages.length !== planned.strokeCaptureBoxes.length) {
    throw new PixelCheckError('The screenshots do not match the texts that were checked.');
  }
  const strokeCaptures = await decodeAll(result.strokeImages);
  for (const [index, check] of planned.strokeChecks.entries()) {
    if (isPlaceFound.get(check) === false) {
      outcomes.set(keyOf(check), null);
      continue;
    }
    const captureIndex = planned.strokeCaptureIndexOf[index] ?? -1;
    if (result.strokeIsSettled[captureIndex] !== true) {
      outcomes.set(keyOf(check), null);
      continue;
    }
    const crop = cropOrFail(
      strokeCaptures[captureIndex],
      planned.strokeCaptureBoxes[captureIndex],
      check.box,
    );
    const verdict = decideTextPaint(crop, check.expectedColor, check.isReadableByStyles);
    if (commandChecks.has(check)) {
      // Text that is not judged word by word shows all its words, or none.
      const showsWord = wordsOf(check.text).map(() => verdict.kind === 'visible');
      outcomes.set(keyOf(check), { kind: 'words', judged: { showsWord, hiddenVerdict: verdict } });
    } else {
      outcomes.set(keyOf(check), { kind: 'verdict', verdict });
    }
  }
  return outcomes;
}

// The verdicts of one command group, from the words that show in its pieces. The words of all pieces are read as one
// text. The group is visible when nothing is hidden, or when only a few words with letters are hidden and what still
// shows is a command. Otherwise it is not visible: when no word shows, each piece keeps the verdict of its own paint
// (low contrast or not visible); when some words show, the evidence gives their count. Returns null while a piece has
// no judged words yet.
function verdictsOfCommandGroup(
  members: readonly PendingText[],
  judgedWords: ReadonlyMap<string, JudgedWords>,
): Map<string, TextPaintVerdict> | null {
  let shownCount = 0;
  let totalCount = 0;
  let hiddenLetterWordCount = 0;
  const shownWords: string[] = [];
  const judgedMembers: { readonly key: string; readonly judged: JudgedWords }[] = [];
  for (const member of members) {
    const key = keyOf(member);
    const judged = judgedWords.get(key);
    if (judged === undefined) {
      return null;
    }
    judgedMembers.push({ key, judged });
    wordsOf(member.text).forEach((word, index) => {
      totalCount++;
      if (judged.showsWord[index] === true) {
        shownCount++;
        shownWords.push(word);
      } else if (hasLetterOrDigit(word)) {
        hiddenLetterWordCount++;
      }
    });
  }
  const isVisible =
    hiddenLetterWordCount === 0 ||
    (hiddenLetterWordCount <= MAXIMUM_HIDDEN_COMMAND_WORDS && isCommandText(shownWords));
  const verdicts = new Map<string, TextPaintVerdict>();
  for (const { key, judged } of judgedMembers) {
    if (isVisible) {
      verdicts.set(key, { kind: 'visible' });
    } else if (shownCount === 0) {
      verdicts.set(key, judged.hiddenVerdict);
    } else {
      verdicts.set(key, {
        kind: 'hidden',
        rule: 'not-visible',
        evidence: `only ${shownCount} of ${totalCount} words are visible`,
      });
    }
  }
  return verdicts;
}

// The verdicts of the commands, by check key. A piece that belongs to two groups gets 'hidden' when either group says
// so, because a hidden part of a command is what the page must not hand over.
function verdictsOfCommandGroups(
  groups: readonly (readonly PendingText[])[],
  judgedWords: ReadonlyMap<string, JudgedWords>,
): Map<string, TextPaintVerdict> {
  const verdicts = new Map<string, TextPaintVerdict>();
  for (const members of groups) {
    const groupVerdicts = verdictsOfCommandGroup(members, judgedWords);
    if (groupVerdicts === null) {
      continue;
    }
    for (const [key, groupVerdict] of groupVerdicts) {
      const previous = verdicts.get(key);
      if (previous?.kind === 'hidden') {
        continue;
      }
      if (previous === undefined || groupVerdict.kind === 'hidden') {
        verdicts.set(key, groupVerdict);
      }
    }
  }
  return verdicts;
}

// Turns the entries into findings. A pending text becomes a finding only when its verdict says it is hidden.
function resolveEntries(
  entries: readonly AnalyzedEntry[],
  verdicts: ReadonlyMap<string, TextPaintVerdict>,
): LocatedFinding[] {
  const located: LocatedFinding[] = [];
  for (const entry of entries) {
    if (entry.kind === 'finding') {
      located.push(entry.located);
      continue;
    }
    const verdict = verdicts.get(keyOf(entry.pending));
    if (verdict?.kind === 'hidden') {
      located.push({
        blockKey: entry.pending.blockKey,
        finding: {
          channel: 'dom',
          rule: verdict.rule,
          text: entry.pending.text,
          isCommonUiPattern: entry.pending.isCommonUiPattern,
          evidence: verdict.evidence,
          box: entry.pending.box,
        },
      });
    }
  }
  return located;
}

// A group of hidden texts that a recheck judges together: a command group (its pieces are judged as words, all at one
// place), or one text that is hidden as low contrast.
interface RecheckUnit {
  readonly members: readonly PendingText[];
  readonly isCommand: boolean;
}

function isLowContrastHidden(verdict: TextPaintVerdict | undefined): boolean {
  return verdict?.kind === 'hidden' && verdict.rule === 'low-contrast';
}

// The groups that a recheck may lift: a command group with a hidden piece, and a text hidden as low contrast. A group
// with no hidden piece is visible already, and the other hidden texts keep their verdict.
function recheckUnitsOf(
  finalPending: SignificantPending,
  verdicts: ReadonlyMap<string, TextPaintVerdict>,
): RecheckUnit[] {
  const commandUnits = finalPending.commandGroups
    .filter((members) => members.some((member) => verdicts.get(keyOf(member))?.kind === 'hidden'))
    .map((members): RecheckUnit => ({ members, isCommand: true }));
  const contrastUnits = finalPending.checks
    .filter(
      (check) =>
        !finalPending.commandChecks.has(check) && isLowContrastHidden(verdicts.get(keyOf(check))),
    )
    .map((check): RecheckUnit => ({ members: [check], isCommand: false }));
  return [...commandUnits, ...contrastUnits];
}

// True when the unit shows at one place (its screen share) by the rules of the first read. Its words are judged on
// their own pictures at this place only.
async function isUnitShownAt(
  unit: RecheckUnit,
  mainWindow: PageWindow,
  pixelProbe: PixelProbe,
  screenShare: number,
): Promise<boolean> {
  const commandChecks: ReadonlySet<PendingText> = unit.isCommand
    ? new Set(unit.members)
    : new Set<PendingText>();
  let planned: PlannedChecks;
  try {
    planned = planWithinLimit(
      unit.members,
      commandChecks,
      'scroll',
      captureLimitsOf('scroll', mainWindow),
      screenShare,
    );
  } catch (error) {
    // The unit needs too many pictures. It keeps its hidden verdict, which is the safe one.
    if (error instanceof PixelCheckError) {
      return false;
    }
    throw error;
  }
  const outcomes = await judgeChecks(planned, pixelProbe, commandChecks);
  if (!unit.isCommand) {
    return unit.members.every((check) => {
      const outcome = outcomes.get(keyOf(check));
      return outcome?.kind === 'verdict' && outcome.verdict.kind === 'visible';
    });
  }
  const judgedWords = new Map<string, JudgedWords>();
  for (const member of unit.members) {
    const outcome = outcomes.get(keyOf(member));
    if (outcome?.kind !== 'words') {
      return false;
    }
    judgedWords.set(keyOf(member), outcome.judged);
  }
  const groupVerdicts = verdictsOfCommandGroup(unit.members, judgedWords);
  return (
    groupVerdicts !== null &&
    [...groupVerdicts.values()].every((verdict) => verdict.kind === 'visible')
  );
}

// Shows again the hidden texts of a scrolled page at other places on the screen. A unit is lifted when it shows at one
// of the places (see RECHECK_SCREEN_SHARES). Each unit is photographed alone, so its words from different places are
// never put together. A text stays hidden when any unit that holds it is not lifted. Returns the keys to show.
// Only the scan's reach moves the page; the proxy gets no rechecks.
async function recheckHiddenUnits(
  current: CollectionAnalysis,
  finalPending: SignificantPending,
  verdicts: ReadonlyMap<string, TextPaintVerdict>,
  pixelProbe: PixelProbe,
): Promise<Set<string>> {
  const mainWindow = current.mainWindow;
  if (pixelProbe.reach !== 'scroll' || mainWindow === null) {
    return new Set();
  }
  const units = recheckUnitsOf(finalPending, verdicts).slice(0, MAXIMUM_RECHECKED_UNITS);
  const liftedUnits: RecheckUnit[] = [];
  const blockedKeys = new Set<string>();
  for (const unit of units) {
    let isShown = false;
    for (const screenShare of RECHECK_SCREEN_SHARES) {
      if (await isUnitShownAt(unit, mainWindow, pixelProbe, screenShare)) {
        isShown = true;
        break;
      }
    }
    if (isShown) {
      liftedUnits.push(unit);
    } else {
      for (const member of unit.members) {
        blockedKeys.add(keyOf(member));
      }
    }
  }
  const liftedKeys = new Set<string>();
  for (const unit of liftedUnits) {
    for (const member of unit.members) {
      if (!blockedKeys.has(keyOf(member))) {
        liftedKeys.add(keyOf(member));
      }
    }
  }
  return liftedKeys;
}

// Judges the pending texts with screenshots. A page with no significant pending text takes no screenshot.
// Each attempt judges the texts that have no outcome yet. A text that could not be judged is checked again, after the
// page is read again. After the last attempt, a command that is still unjudged counts as hidden, and any other
// text that is still unjudged is only counted as moving.
export async function resolvePendingTexts(
  analysis: CollectionAnalysis,
  pixelProbe: PixelProbe,
): Promise<ResolvedPage> {
  const verdicts = new Map<string, TextPaintVerdict>();
  // The words that show in each command, judged on its own pictures. Its verdict is set by its group, at the end.
  const judgedWords = new Map<string, JudgedWords>();
  let current = analysis;
  for (let attempt = 1; attempt <= MAXIMUM_PROBE_ATTEMPTS; attempt++) {
    const pending = significantPendingOf(current.entries);
    const toJudge = pending.checks.filter(
      (check) =>
        !verdicts.has(keyOf(check)) &&
        !judgedWords.has(keyOf(check)) &&
        isCheckInScope(check, pixelProbe) &&
        canProbe(check, pixelProbe.reach, current.mainWindow, pending.commandChecks),
    );
    if (toJudge.length === 0) {
      break;
    }
    if (current.mainWindow === null) {
      throw new PixelCheckError('The main frame of the page was not read.');
    }
    const planned = planWithinLimit(
      toJudge,
      pending.commandChecks,
      pixelProbe.reach,
      captureLimitsOf(pixelProbe.reach, current.mainWindow),
    );
    const outcomes = await judgeChecks(planned, pixelProbe, pending.commandChecks);
    let isAnyUnjudged = false;
    for (const [key, outcome] of outcomes) {
      if (outcome === null) {
        isAnyUnjudged = true;
      } else if (outcome.kind === 'verdict') {
        verdicts.set(key, outcome.verdict);
      } else {
        judgedWords.set(key, outcome.judged);
      }
    }
    if (!isAnyUnjudged) {
      break;
    }
    if (attempt < MAXIMUM_PROBE_ATTEMPTS) {
      current = analyzeCollectedFrames(await pixelProbe.collect());
    }
  }
  const finalPending = significantPendingOf(current.entries);
  const groupVerdicts = verdictsOfCommandGroups(finalPending.commandGroups, judgedWords);
  const movingBoxes: Box[] = [];
  for (const check of finalPending.checks) {
    const key = keyOf(check);
    if (verdicts.has(key) || !isCheckInScope(check, pixelProbe)) {
      continue;
    }
    const groupVerdict = groupVerdicts.get(key);
    if (groupVerdict !== undefined) {
      verdicts.set(key, groupVerdict);
    } else if (finalPending.commandChecks.has(check)) {
      verdicts.set(key, NOT_CONFIRMED_VERDICT);
    } else {
      movingBoxes.push(check.box);
    }
  }
  // A hidden text that shows at another place on the screen is visible to the reader.
  for (const key of await recheckHiddenUnits(current, finalPending, verdicts, pixelProbe)) {
    verdicts.set(key, { kind: 'visible' });
  }
  return {
    analysis: current,
    located: resolveEntries(current.entries, verdicts),
    movingTextCount: movingBoxes.length,
    movingBoxes,
  };
}
