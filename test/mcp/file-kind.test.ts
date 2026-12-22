import { describe, expect, it } from 'vitest';
import { fileKindOf } from '../../src/mcp/file-kind.js';

// The kind of a file is decided by its content, never by its name: a file can be named anything.
describe('fileKindOf', () => {
  it('recognizes a PNG by its signature', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    expect(fileKindOf(png)).toBe('png');
  });

  it('recognizes a JPEG by its signature', () => {
    expect(fileKindOf(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]))).toBe('jpeg');
  });

  it('recognizes a WebP by its RIFF header', () => {
    const webp = Buffer.concat([
      Buffer.from('RIFF'),
      Buffer.from([0x24, 0x00, 0x00, 0x00]),
      Buffer.from('WEBP'),
      Buffer.from('VP8 '),
    ]);
    expect(fileKindOf(webp)).toBe('webp');
  });

  it('treats valid UTF-8 without zero bytes as text, including Cyrillic and an empty file', () => {
    expect(fileKindOf(Buffer.from('- heading "Lámpara 灯" [ref=e2]', 'utf8'))).toBe('text');
    expect(fileKindOf(Buffer.alloc(0))).toBe('text');
  });

  it('treats a PDF as unknown even when its bytes are plain text', () => {
    expect(fileKindOf(Buffer.from('%PDF-1.4\n1 0 obj\n'))).toBe('unknown');
  });

  it('treats data with zero bytes as unknown', () => {
    expect(fileKindOf(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]))).toBe('unknown');
  });

  it('treats bytes that are not valid UTF-8 as unknown', () => {
    expect(fileKindOf(Buffer.from([0x61, 0xff, 0xfe, 0x62]))).toBe('unknown');
  });
});
