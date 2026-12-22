// One picture of the X-ray animation. The delay is how long the picture stays on screen.
export interface XrayFrame {
  readonly png: Buffer;
  readonly delayMilliseconds: number;
}

export interface XrayAnimation {
  // The last frame is the result: it is what a PNG output contains.
  readonly frames: readonly XrayFrame[];
}
