import { describe, expect, it } from 'vitest';
import { scanScreenshot } from '../../src/pixels/scan.js';
import { createPhotoLikeJpeg } from './photo-texture.js';

// Photos are the hardest case: their faint noise can look like text to OCR. These tests use a synthetic
// texture with the same kind of content as a photo, because real photos cannot be copied here.
const PHOTO_SCAN_TIMEOUT_MILLISECONDS = 60_000;

describe('photo-like pictures', () => {
  it(
    'reports nothing on a photo-like texture with smooth light, grain and JPEG',
    async () => {
      const photo = await createPhotoLikeJpeg();

      const result = await scanScreenshot(photo);

      expect(result.isComplete).toBe(true);
      expect(result.findings).toEqual([]);
    },
    PHOTO_SCAN_TIMEOUT_MILLISECONDS,
  );

  it(
    'lists the photo-like texture as a texture area, so the user knows it was not read',
    async () => {
      const photo = await createPhotoLikeJpeg();

      const result = await scanScreenshot(photo);

      expect(result.textureAreas.length).toBeGreaterThanOrEqual(1);
    },
    PHOTO_SCAN_TIMEOUT_MILLISECONDS,
  );
});
