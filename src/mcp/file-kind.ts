// What a file holds, decided from its first bytes and content. The name is not used: a file can be named
// anything, and the server writes a screenshot as .jpg or a page as .html if the agent asks for it.
export type FileKind = 'png' | 'jpeg' | 'webp' | 'text' | 'unknown';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PDF_SIGNATURE = '%PDF-';

// Strict decoder: invalid UTF-8 throws. The byte order mark is kept, so the text can be written back unchanged.
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function fileKindOf(content: Buffer): FileKind {
  if (content.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    return 'png';
  }
  if (content.length >= 3 && content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff) {
    return 'jpeg';
  }
  // A WebP file starts with "RIFF", a size, then "WEBP".
  if (
    content.length >= 12 &&
    content.toString('latin1', 0, 4) === 'RIFF' &&
    content.toString('latin1', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  // A PDF can look like text, but its content is not checked as text.
  if (content.toString('latin1', 0, PDF_SIGNATURE.length) === PDF_SIGNATURE) {
    return 'unknown';
  }
  // Zero bytes do not appear in text files, so they mark binary data.
  if (content.includes(0)) {
    return 'unknown';
  }
  try {
    STRICT_UTF8.decode(content);
    return 'text';
  } catch {
    return 'unknown';
  }
}
