import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertXrayOutputPath, writeXrayFile } from '../../src/xray/output.js';
import type { XrayAnimation } from '../../src/xray/types.js';

let workFolder: string;
let animation: XrayAnimation;

beforeAll(async () => {
  workFolder = await mkdtemp(join(tmpdir(), 'pixel-firewall-xray-output-'));
  const firstFrame = await sharp({
    create: { width: 40, height: 30, channels: 3, background: { r: 0, g: 0, b: 0 } },
  })
    .png()
    .toBuffer();
  const lastFrame = await sharp({
    create: { width: 40, height: 30, channels: 3, background: { r: 255, g: 255, b: 255 } },
  })
    .png()
    .toBuffer();
  animation = {
    frames: [
      { png: firstFrame, delayMilliseconds: 1000 },
      { png: lastFrame, delayMilliseconds: 3000 },
    ],
  };
});

afterAll(async () => {
  await rm(workFolder, { recursive: true, force: true });
});

describe('assertXrayOutputPath', () => {
  it('accepts .png and .gif names in any letter case', async () => {
    expect(await assertXrayOutputPath(join(workFolder, 'a.PNG'), false)).toBe('png');
    expect(await assertXrayOutputPath(join(workFolder, 'a.gif'), false)).toBe('gif');
  });

  it('refuses any other extension', async () => {
    await expect(assertXrayOutputPath(join(workFolder, 'a.jpg'), false)).rejects.toThrow(
      'must end in .png or .gif',
    );
  });

  it('refuses an existing file unless force is given', async () => {
    const existing = join(workFolder, 'existing.png');
    await writeFile(existing, 'old');
    await expect(assertXrayOutputPath(existing, false)).rejects.toThrow('already exists');
    expect(await assertXrayOutputPath(existing, true)).toBe('png');
  });
});

describe('writeXrayFile', () => {
  it('writes the last frame as a PNG', async () => {
    const output = join(workFolder, 'last-frame.png');
    await writeXrayFile(output, animation, 'png', false);
    expect((await readFile(output)).equals(animation.frames[1]?.png ?? Buffer.alloc(0))).toBe(true);
  });

  it('does not overwrite a file that appeared without force', async () => {
    const output = join(workFolder, 'appeared.gif');
    await writeFile(output, 'someone else');
    await expect(writeXrayFile(output, animation, 'gif', false)).rejects.toThrow();
    expect(await readFile(output, 'utf-8')).toBe('someone else');
  });
});
