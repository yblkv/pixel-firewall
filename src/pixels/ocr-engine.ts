import englishLanguageData from '@tesseract.js-data/eng';
import Tesseract from 'tesseract.js';

// Several workers let the OCR jobs of different regions run at the same time. Each worker holds the
// language model in memory, so the number stays small.
export const OCR_WORKER_COUNT = 2;

// A recognized word. Coordinates are in pixels of the image that was sent to OCR.
export interface OcrWord {
  readonly text: string;
  // Tesseract confidence from 0 to 100.
  readonly confidence: number;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface OcrEngine {
  // Reads the words of a PNG image.
  recognize(imagePng: Buffer): Promise<OcrWord[]>;
  // Stops the workers. Safe to call more than once.
  close(): Promise<void>;
}

// Tesseract returns words nested in blocks, paragraphs and lines. The analysis needs a flat list.
function flattenWords(blocks: Tesseract.Block[] | null): OcrWord[] {
  const words: OcrWord[] = [];
  for (const block of blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        for (const word of line.words) {
          words.push({
            text: word.text,
            confidence: word.confidence,
            left: word.bbox.x0,
            top: word.bbox.y0,
            right: word.bbox.x1,
            bottom: word.bbox.y1,
          });
        }
      }
    }
  }
  return words;
}

// Starts the workers. The language data comes from the npm package, and cacheMethod 'none' stops
// tesseract.js from copying it into the working folder. So OCR runs offline and leaves no files.
async function startScheduler(workerCount: number): Promise<Tesseract.Scheduler> {
  const scheduler = Tesseract.createScheduler();
  try {
    for (let workerIndex = 0; workerIndex < workerCount; workerIndex++) {
      const worker = await Tesseract.createWorker('eng', Tesseract.OEM.LSTM_ONLY, {
        langPath: englishLanguageData.langPath,
        gzip: englishLanguageData.gzip,
        cacheMethod: 'none',
      });
      // Tesseract prints its own warnings (for example about tiny regions) to stderr. Pointing its debug
      // file at /dev/null keeps them out of the terminal: measured on the reference pages, the messages
      // disappear and the words found stay the same. Nothing is written to disk.
      await worker.setParameters({ debug_file: '/dev/null' });
      scheduler.addWorker(worker);
    }
  } catch (error) {
    // A worker failed to start. Stop the ones that already started, so that nothing is left running.
    await scheduler.terminate();
    throw error;
  }
  return scheduler;
}

// The workers are started on the first recognize() call, not when the engine is created. A check
// that finds nothing to read never starts them.
export function createOcrEngine(workerCount: number = OCR_WORKER_COUNT): OcrEngine {
  let schedulerPromise: Promise<Tesseract.Scheduler> | null = null;
  let isClosed = false;

  return {
    async recognize(imagePng: Buffer): Promise<OcrWord[]> {
      if (isClosed) {
        throw new Error('The OCR engine is closed.');
      }
      schedulerPromise ??= startScheduler(workerCount);
      const scheduler = await schedulerPromise;
      // 'blocks: true' asks for the block structure. By default tesseract.js returns only plain text.
      const result = await scheduler.addJob('recognize', imagePng, {}, { blocks: true });
      return flattenWords(result.data.blocks);
    },
    async close(): Promise<void> {
      if (isClosed) {
        return;
      }
      isClosed = true;
      if (schedulerPromise === null) {
        return;
      }
      // If the workers failed to start, there is nothing to stop; the error was already reported
      // by recognize().
      const scheduler = await schedulerPromise.catch(() => null);
      await scheduler?.terminate();
    },
  };
}
