import sharp from 'sharp';

// A synthetic picture that looks like a photo of a sunrise or a product shot: smooth light changes,
// fine sensor grain, a few hard edges, and JPEG compression on top. Real photos cannot be copied into
// the repository, so the tests build this texture instead. Its false blocks on real photos were the
// reason for the photo rules in the pixel scanner.

const PHOTO_WIDTH = 960;
const PHOTO_HEIGHT = 540;
const PHOTO_SEED = 11;
// Sizes of the three smooth layers, in pixels. Small sizes give fine detail, large sizes give light.
const SMOOTH_LAYER_CELL_SIZES = [3, 10, 40];
const SMOOTH_AMPLITUDE = 90;
const GRAIN_AMPLITUDE = 20;
const MIDDLE_LEVEL = 150;
const JPEG_QUALITY = 85;
const RGB_CHANNEL_COUNT = 3;
const CHANNEL_MAXIMUM = 255;
// Hard edges: rectangles that are brighter by this many levels than the smooth light around them.
const HARD_EDGE_STEP = 45;
const HARD_EDGE_RECTANGLES = [
  { left: 200, top: 100, right: 520, bottom: 330 },
  { left: 600, top: 260, right: 900, bottom: 500 },
] as const;

// A small deterministic random number generator, so every run of the test sees the same picture.
function createRandomNumbers(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

interface SmoothLayer {
  readonly cell: number;
  readonly columns: number;
  // One random value per lattice point. Pixels between lattice points are blended smoothly.
  readonly lattice: Float64Array;
}

function createSmoothLayer(cell: number, randomNumber: () => number): SmoothLayer {
  const columns = Math.ceil(PHOTO_WIDTH / cell) + 2;
  const rows = Math.ceil(PHOTO_HEIGHT / cell) + 2;
  const lattice = new Float64Array(columns * rows);
  for (let index = 0; index < lattice.length; index++) {
    lattice[index] = randomNumber() * 2 - 1;
  }
  return { cell, columns, lattice };
}

function latticeValue(layer: SmoothLayer, column: number, row: number): number {
  return layer.lattice[row * layer.columns + column] ?? 0;
}

// Blends the four lattice points around (x, y). The smoothstep curve keeps the blend without visible
// corners between lattice points.
function smoothValue(layer: SmoothLayer, x: number, y: number): number {
  const scaledX = x / layer.cell;
  const scaledY = y / layer.cell;
  const column = Math.floor(scaledX);
  const row = Math.floor(scaledY);
  const fractionX = scaledX - column;
  const fractionY = scaledY - row;
  const weightX = fractionX * fractionX * (3 - 2 * fractionX);
  const weightY = fractionY * fractionY * (3 - 2 * fractionY);
  const top =
    latticeValue(layer, column, row) * (1 - weightX) +
    latticeValue(layer, column + 1, row) * weightX;
  const bottom =
    latticeValue(layer, column, row + 1) * (1 - weightX) +
    latticeValue(layer, column + 1, row + 1) * weightX;
  return top * (1 - weightY) + bottom * weightY;
}

function isInsideRectangle(
  rectangle: {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
  },
  column: number,
  row: number,
): boolean {
  return (
    column >= rectangle.left &&
    column < rectangle.right &&
    row >= rectangle.top &&
    row < rectangle.bottom
  );
}

// Returns the JPEG bytes of the texture.
export async function createPhotoLikeJpeg(): Promise<Buffer> {
  const randomNumber = createRandomNumbers(PHOTO_SEED);
  const layers = SMOOTH_LAYER_CELL_SIZES.map((cell) => createSmoothLayer(cell, randomNumber));
  const raw = Buffer.alloc(PHOTO_WIDTH * PHOTO_HEIGHT * RGB_CHANNEL_COUNT);
  for (let row = 0; row < PHOTO_HEIGHT; row++) {
    for (let column = 0; column < PHOTO_WIDTH; column++) {
      let light = MIDDLE_LEVEL;
      for (const layer of layers) {
        light += smoothValue(layer, column, row) * SMOOTH_AMPLITUDE;
      }
      if (HARD_EDGE_RECTANGLES.some((rectangle) => isInsideRectangle(rectangle, column, row))) {
        light += HARD_EDGE_STEP;
      }
      const offset = (row * PHOTO_WIDTH + column) * RGB_CHANNEL_COUNT;
      // The colour is a little warm, so the picture is not plain grey.
      const tints = [8, 0, -6];
      for (let channel = 0; channel < RGB_CHANNEL_COUNT; channel++) {
        const grain = (randomNumber() * 2 - 1) * GRAIN_AMPLITUDE;
        const level = Math.round(light + (tints[channel] ?? 0) + grain);
        raw[offset + channel] = Math.max(0, Math.min(CHANNEL_MAXIMUM, level));
      }
    }
  }
  return sharp(raw, {
    raw: { width: PHOTO_WIDTH, height: PHOTO_HEIGHT, channels: RGB_CHANNEL_COUNT },
  })
    .jpeg({ quality: JPEG_QUALITY })
    .toBuffer();
}
