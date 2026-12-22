import type { XrayPlan } from './plan.js';

// The beam starts above the panel and ends below it. So a finding at the very top edge is crossed by a
// beam that is already moving, and it is not revealed in the first frame.
export const BEAM_LEAD_PIXELS = 24;
// A frame flashes for this distance after the beam crosses its top edge: about three animation steps.
export const FLASH_DISTANCE_PIXELS = 22;

// What one frame shows. The page gets this object, so no timing constant is read inside the page.
export interface XrayFrameState {
  // 0 is the view before the scan, 1 is the beam below the panel.
  readonly progress: number;
  readonly beamLeadPixels: number;
  readonly flashDistancePixels: number;
}

// The static part of the X-ray page: the styles and an empty stage. All text and pictures come later,
// from the plan, so this string never contains anything found on a page.
// Two fonts only: one monospace for hidden text, evidence and numbers, and the system sans for titles.
export const XRAY_SHELL_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; padding: 0; background: #06080b; overflow: hidden; }
  #stage {
    position: relative;
    overflow: hidden;
    color: #d7dde4;
    font-family: -apple-system, "Helvetica Neue", Arial, sans-serif;
  }
  .mono { font-family: ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", monospace; }
  .heading { position: absolute; top: 14px; font-size: 16px; font-weight: 600; letter-spacing: 0.12em; white-space: pre; }
  .panel { position: absolute; overflow: hidden; }
  .shot { position: absolute; left: 0; top: 0; display: block; }
  /* The X-ray layer is the page inverted: white paper becomes dark, text and outlines become light. The
     tint then lifts the dark paper to a steel blue, and "screen" keeps the light parts light. */
  .xray-layer { position: absolute; left: 0; top: 0; overflow: hidden; }
  .xray-picture { filter: invert(1); }
  .xray-tint { position: absolute; left: 0; top: 0; background: #0a1420; mix-blend-mode: screen; }
  .beam {
    position: absolute; left: 0; height: 2px; background: #e6fbff;
    box-shadow: 0 0 6px 2px rgba(140, 235, 255, 0.8), 0 0 28px 8px rgba(80, 200, 255, 0.35); z-index: 3;
  }
  .annotation { position: absolute; z-index: 2; }
  .annotation.flash .frame { box-shadow: 0 0 18px 6px rgba(255, 70, 70, 0.9); }
  .frame {
    position: absolute; left: 0; top: 0; box-sizing: border-box; overflow: hidden;
    display: flex; flex-direction: column;
    border: 2px solid #ff3b3b; background: #5c0a10;
  }
  .frame-text {
    padding: 6px 8px; font-size: 17px; line-height: 22px; font-weight: 700; color: #ffffff; white-space: pre;
  }
  .frame-evidence {
    margin-top: auto; padding: 0 8px; font-size: 14px; line-height: 20px; color: #ffb4b4;
    background: rgba(6, 8, 11, 0.9); white-space: pre; overflow: hidden;
  }
  .footer { position: absolute; left: 0; overflow: hidden; background: #06080b; border-top: 1px solid #1d2a36; }
  .footer-row { position: absolute; left: 16px; right: 16px; top: 10px; display: flex; align-items: baseline; gap: 28px; white-space: pre; overflow: hidden; }
  .scan-state { font-size: 26px; font-weight: 700; letter-spacing: 0.08em; color: #8fe3ff; }
  .scan-count { font-size: 18px; color: #9fb3c4; }
  .result-state { font-size: 26px; font-weight: 700; letter-spacing: 0.08em; }
  .result-state.blocked { color: #ff3b3b; }
  .result-state.clear { color: #9fb3c4; }
  .result-evidence { font-size: 18px; color: #ff9a9a; overflow: hidden; }
  .notes { position: absolute; left: 16px; right: 16px; top: 42px; display: flex; gap: 24px; white-space: pre; overflow: hidden; font-size: 13px; line-height: 16px; }
  .warning { color: #e7b84a; overflow: hidden; }
  .detail { color: #9fb3c4; overflow: hidden; }
</style>
</head>
<body><div id="stage"></div></body>
</html>`;

// Draws the whole X-ray into the stage. It runs in the page, so it is sent as a function and must not
// use anything from this file. Text goes in with textContent only, and pictures with a src property.
// The pictures are decoded before the function returns, so the first frame never shows an empty panel.
export async function renderXrayStage(plan: XrayPlan): Promise<void> {
  const stage = document.getElementById('stage');
  if (stage === null) {
    throw new Error('The X-ray page has no stage element');
  }
  const layout = plan.layout;
  const pictures: HTMLImageElement[] = [];

  function addBox(
    parent: HTMLElement,
    className: string,
    left: number,
    top: number,
    width: number,
    height: number,
  ): HTMLDivElement {
    const box = document.createElement('div');
    box.className = className;
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
    box.style.width = `${width}px`;
    box.style.height = `${height}px`;
    parent.appendChild(box);
    return box;
  }

  function addText(parent: HTMLElement, className: string, text: string): HTMLDivElement {
    const element = document.createElement('div');
    element.className = className;
    element.textContent = text;
    parent.appendChild(element);
    return element;
  }

  // A row is positioned by its CSS class alone, so it gets no size of its own.
  function addRow(parent: HTMLElement, className: string, id: string | null): HTMLDivElement {
    const row = document.createElement('div');
    row.className = className;
    if (id !== null) {
      row.id = id;
    }
    parent.appendChild(row);
    return row;
  }

  function addPicture(parent: HTMLElement, className: string): HTMLImageElement {
    const picture = document.createElement('img');
    picture.className = className;
    picture.src = plan.screenshotDataUrl;
    picture.style.width = `${layout.panelWidth}px`;
    picture.style.height = `${layout.screenshotHeight}px`;
    parent.appendChild(picture);
    pictures.push(picture);
    return picture;
  }

  stage.style.width = `${layout.width}px`;
  stage.style.height = `${layout.height}px`;
  addText(stage, 'heading', 'WHAT YOU SEE').style.left = '16px';
  const aiHeading = addText(stage, 'heading', 'WHAT AI SEES');
  aiHeading.style.left = `${layout.panelWidth + 16}px`;
  aiHeading.style.color = '#8fe3ff';

  const leftPanel = addBox(
    stage,
    'panel',
    0,
    layout.headerHeight,
    layout.panelWidth,
    layout.panelHeight,
  );
  addPicture(leftPanel, 'shot');

  // The right panel starts as the same plain page as the left one. The X-ray layer is drawn over it
  // and clipped to the part the beam has passed, so the page turns into an X-ray from the top down.
  const rightPanel = addBox(
    stage,
    'panel',
    layout.panelWidth,
    layout.headerHeight,
    layout.panelWidth,
    layout.panelHeight,
  );
  rightPanel.id = 'right-panel';
  addPicture(rightPanel, 'shot');

  const xrayLayer = addBox(rightPanel, 'xray-layer', 0, 0, layout.panelWidth, layout.panelHeight);
  xrayLayer.id = 'xray-layer';
  addPicture(xrayLayer, 'xray-picture');
  addBox(xrayLayer, 'xray-tint', 0, 0, layout.panelWidth, layout.panelHeight);

  const beam = addBox(rightPanel, 'beam', 0, 0, layout.panelWidth, 2);
  beam.id = 'beam';

  for (const annotation of plan.annotations) {
    const container = addBox(
      rightPanel,
      'annotation',
      annotation.frame.x,
      annotation.frame.y,
      annotation.frame.width,
      annotation.frame.height,
    );
    // showXrayProgress reads these two values to clip the frame to the part the beam has passed.
    container.dataset.frameTop = String(annotation.frame.y);
    container.dataset.frameHeight = String(annotation.frame.height);
    const frame = addBox(container, 'frame', 0, 0, annotation.frame.width, annotation.frame.height);
    addText(frame, 'frame-text', annotation.lines.join('\n'));
    addText(frame, 'frame-evidence', annotation.evidenceText);
  }

  const footer = addBox(
    stage,
    'footer',
    0,
    layout.headerHeight + layout.panelHeight,
    layout.width,
    layout.height - layout.headerHeight - layout.panelHeight,
  );
  const scanRow = addRow(footer, 'footer-row', 'scan-row');
  addText(scanRow, 'scan-state', 'SCANNING');
  const scanCount = addText(scanRow, 'scan-count', 'found 0');
  scanCount.id = 'scan-count';

  const resultRow = addRow(footer, 'footer-row', 'result-row');
  resultRow.style.display = 'none';
  addText(
    resultRow,
    plan.isBlocked ? 'result-state blocked' : 'result-state clear',
    plan.resultLabel,
  );
  addText(resultRow, 'result-evidence', plan.evidenceSummary);

  const notesRow = addRow(footer, 'notes', null);
  if (plan.warningLine !== null) {
    addText(notesRow, 'warning', plan.warningLine);
  }
  if (plan.detailLine !== '') {
    addText(notesRow, 'detail', plan.detailLine);
  }

  await Promise.all(pictures.map((picture) => picture.decode()));
}

// Shows the picture for one frame state. Only the numbers and classes change: there are no timers and
// no CSS animations, so every frame can be drawn again and gives the same picture.
export function showXrayProgress(state: XrayFrameState): void {
  const panel = document.getElementById('right-panel');
  const beam = document.getElementById('beam');
  const xrayLayer = document.getElementById('xray-layer');
  const scanRow = document.getElementById('scan-row');
  const resultRow = document.getElementById('result-row');
  const scanCount = document.getElementById('scan-count');
  if (
    panel === null ||
    beam === null ||
    xrayLayer === null ||
    scanRow === null ||
    resultRow === null ||
    scanCount === null
  ) {
    throw new Error('The X-ray page is not ready');
  }
  const panelHeight = panel.clientHeight;
  // The beam runs from above the top edge to below the bottom edge, see BEAM_LEAD_PIXELS.
  const lineY = -state.beamLeadPixels + state.progress * (panelHeight + 2 * state.beamLeadPixels);
  beam.style.top = `${lineY}px`;
  beam.style.display = state.progress > 0 && state.progress < 1 ? 'block' : 'none';

  // The X-ray shows only the part above the beam: that part has been read.
  const scannedHeight = Math.min(Math.max(lineY, 0), panelHeight);
  xrayLayer.style.clipPath = `inset(0px 0px ${panelHeight - scannedHeight}px 0px)`;

  let revealedCount = 0;
  for (const annotation of document.querySelectorAll<HTMLElement>('[data-frame-top]')) {
    const frameTop = Number(annotation.dataset.frameTop);
    const frameHeight = Number(annotation.dataset.frameHeight);
    // A frame appears as the beam crosses it, from its top edge down.
    const visibleHeight = Math.min(Math.max(lineY - frameTop, 0), frameHeight);
    annotation.style.clipPath = `inset(0px 0px ${frameHeight - visibleHeight}px 0px)`;
    if (lineY >= frameTop) {
      revealedCount++;
    }
    annotation.classList.toggle(
      'flash',
      lineY >= frameTop && lineY < frameTop + state.flashDistancePixels,
    );
  }

  const isScanning = state.progress < 1;
  scanRow.style.display = isScanning ? 'flex' : 'none';
  resultRow.style.display = isScanning ? 'none' : 'flex';
  scanCount.textContent = `found ${revealedCount}`;
}
