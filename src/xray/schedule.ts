// The timing of the animation. The beam crosses the panel in SWEEP_STEP_COUNT steps of 60 ms, about 16
// steps per second, which keeps the movement smooth. Before it, the plain view is shown for a second;
// after it, the result is held for three seconds. The whole animation lasts about 7.5 seconds.
const SWEEP_STEP_COUNT = 60;
const SWEEP_STEP_MILLISECONDS = 60;
const INITIAL_VIEW_MILLISECONDS = 1000;
const FINAL_HOLD_MILLISECONDS = 3000;

export interface XrayStep {
  // 0 is the view before the scan, 1 is the scan line at the bottom of the panel.
  readonly progress: number;
  readonly delayMilliseconds: number;
}

export function xraySchedule(): XrayStep[] {
  const steps: XrayStep[] = [{ progress: 0, delayMilliseconds: INITIAL_VIEW_MILLISECONDS }];
  for (let stepNumber = 1; stepNumber <= SWEEP_STEP_COUNT; stepNumber++) {
    const isLastStep = stepNumber === SWEEP_STEP_COUNT;
    steps.push({
      progress: stepNumber / SWEEP_STEP_COUNT,
      delayMilliseconds: isLastStep ? FINAL_HOLD_MILLISECONDS : SWEEP_STEP_MILLISECONDS,
    });
  }
  return steps;
}
