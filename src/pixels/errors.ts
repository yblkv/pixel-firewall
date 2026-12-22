// Thrown when the input image cannot be used: broken or empty file, unsupported format, animation,
// or too many pixels. The message is written for the person who runs the tool, so it is shown as is.
export class ScreenshotInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScreenshotInputError';
  }
}

// Library errors are not always Error objects, so the text is taken with a fallback.
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
