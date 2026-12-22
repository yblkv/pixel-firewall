import sharp from 'sharp';

// Two neighbouring grey levels further apart than this count as an edge. Letters and pictures have hard
// edges. A pale hidden text (contrast about 1.04:1) differs by about 10 levels, so it does not count.
const EDGE_THRESHOLD = 16;

// A map with one flag per pixel: true where the picture shows something a reader could see, such as the
// edge of a letter or a picture. The X-ray uses it to keep its frames off the visible text.
// The sums are a summed-area table: any rectangle is counted with four lookups, however large it is.
export interface BusyMap {
  readonly width: number;
  readonly height: number;
  readonly sums: Uint32Array;
}

// Builds the map from a function that says which pixels are busy. Used by readBusyMap and by tests.
export function buildBusyMap(
  width: number,
  height: number,
  isBusy: (x: number, y: number) => boolean,
): BusyMap {
  const stride = width + 1;
  const sums = new Uint32Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const busyValue = isBusy(x, y) ? 1 : 0;
      sums[(y + 1) * stride + (x + 1)] =
        busyValue +
        (sums[y * stride + (x + 1)] ?? 0) +
        (sums[(y + 1) * stride + x] ?? 0) -
        (sums[y * stride + x] ?? 0);
    }
  }
  return { width, height, sums };
}

// Counts the busy pixels inside a rectangle of the map. The rectangle may reach past the map; the part
// outside counts as not busy. The edges are rounded outwards: a frame with a fractional size touches
// every pixel it covers partly, and each of those pixels counts.
export function countBusyPixels(
  busyMap: BusyMap,
  left: number,
  top: number,
  width: number,
  height: number,
): number {
  const stride = busyMap.width + 1;
  const clampedLeft = Math.min(Math.max(Math.floor(left), 0), busyMap.width);
  const clampedRight = Math.min(Math.max(Math.ceil(left + width), 0), busyMap.width);
  const clampedTop = Math.min(Math.max(Math.floor(top), 0), busyMap.height);
  const clampedBottom = Math.min(Math.max(Math.ceil(top + height), 0), busyMap.height);
  const { sums } = busyMap;
  return (
    (sums[clampedBottom * stride + clampedRight] ?? 0) -
    (sums[clampedTop * stride + clampedRight] ?? 0) -
    (sums[clampedBottom * stride + clampedLeft] ?? 0) +
    (sums[clampedTop * stride + clampedLeft] ?? 0)
  );
}

// Reads a picture of the page, already at panel scale in its width, and marks its edges as busy. The map
// has the panel size; the part of it below the picture stays not busy, because it shows no page.
export async function readBusyMap(
  picturePng: Buffer,
  mapWidth: number,
  mapHeight: number,
): Promise<BusyMap> {
  const { data, info } = await sharp(picturePng)
    .resize({ width: mapWidth })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const grey = (x: number, y: number): number => data[(y * width + x) * channels] ?? 0;
  // A pixel is busy when it differs from its right or lower neighbour. The last column and row have no
  // neighbour there, so they compare with themselves and are not busy.
  return buildBusyMap(mapWidth, mapHeight, (x, y) => {
    if (x >= width || y >= height) {
      return false;
    }
    const current = grey(x, y);
    const rightNeighbour = x + 1 < width ? grey(x + 1, y) : current;
    const lowerNeighbour = y + 1 < height ? grey(x, y + 1) : current;
    return (
      Math.abs(current - rightNeighbour) > EDGE_THRESHOLD ||
      Math.abs(current - lowerNeighbour) > EDGE_THRESHOLD
    );
  });
}
