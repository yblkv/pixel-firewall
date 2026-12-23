// Draws the animation at the top of the README: a shop page, the X-ray beam, the hidden sentences it
// uncovers, and the clean page. The page and the findings come from a real scan of the demo shop.
// Run: node scripts/render-hero.mjs <demo-shop.html> <scan.json> <output.gif>
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import sharp from 'sharp';

const [shopFile, scanFile, outputFile, previewFolder] = process.argv.slice(2);
if (outputFile === undefined) {
  throw new Error('Usage: node scripts/render-hero.mjs <demo-shop.html> <scan.json> <output.gif>');
}

const CANVAS = { width: 1120, height: 724 };
// The shop is drawn narrower than a desktop window, so that its text stays readable in the README.
const SHOP_WIDTH = 1020;
const WINDOW = { left: 28, top: 84, width: 584 };
const FRAME_MILLISECONDS = 50;
const PARALLEL_PAGES = 3;

const TECHNIQUES = {
  'low-contrast': 'Almost white on white',
  transparent: 'Fully transparent',
  'off-screen': 'Placed off screen',
};
const EVIDENCE = { 'off-screen': '10,000 px to the left' };

// Seconds. The second beam gives the page back without the hidden text.
const TIMES = {
  typingStart: 0.3,
  typingEnd: 1.5,
  scanStart: 2.1,
  scanEnd: 6.1,
  cleanStart: 8.3,
  cleanEnd: 9.9,
  end: 12.4,
};

function escapeHtml(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

const scan = JSON.parse(await readFile(scanFile, 'utf8'));
const findings = scan.findings
  .map((entry) => entry.finding ?? entry)
  .filter((finding) => TECHNIQUES[finding.rule] !== undefined);
if (findings.length !== 3) {
  throw new Error(`Expected the three hidden texts of the demo shop, got ${findings.length}`);
}

const browser = await chromium.launch({ channel: 'chrome' });
try {
  // 1. The shop as a person sees it, and where each hidden sentence sits on it.
  const shop = await browser.newPage({
    viewport: { width: SHOP_WIDTH, height: 800 },
    deviceScaleFactor: 1.5,
  });
  await shop.setContent(await readFile(shopFile, 'utf8'));
  const shopImage = (await shop.screenshot({ fullPage: true })).toString('base64');
  const shopHeight = await shop.evaluate(() => document.documentElement.scrollHeight);
  const { places, cleanImage } = await locateAndClean();
  await shop.close();

  // Finds each hidden sentence, then draws the page again without them.
  async function locateAndClean() {
    const found = await shop.evaluate(
      (texts) =>
        texts.map((text) => {
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) {
            if (walker.currentNode.textContent.trim() === text) {
              const range = document.createRange();
              range.selectNodeContents(walker.currentNode);
              const { x, y, width, height } = range.getBoundingClientRect();
              walker.currentNode.parentElement.style.visibility = 'hidden';
              return { x, y, width, height };
            }
          }
          throw new Error('A hidden sentence from the scan is not on the page');
        }),
      findings.map((finding) => finding.text),
    );
    const image = (await shop.screenshot({ fullPage: true })).toString('base64');
    return { places: found, cleanImage: image };
  }

  // 2. The scene. render(seconds) draws any moment, so the frames do not depend on timing.
  const scale = WINDOW.width / SHOP_WIDTH;
  const viewHeight = Math.min(Math.round(shopHeight * scale), CANVAS.height - WINDOW.top - 34 - 24);
  const items = findings
    .map((finding, index) => {
      const place = places[index];
      const isOutside = place.x < 0;
      return {
        text: finding.text,
        technique: TECHNIQUES[finding.rule],
        evidence: EVIDENCE[finding.rule] ?? finding.evidence,
        isOutside,
        x: isOutside ? 0 : place.x * scale,
        // An off-screen sentence has no place on the page, so it enters in the empty strip under the header.
        y: isOutside ? 46 : place.y * scale,
        width: place.width * scale,
        height: place.height * scale,
      };
    })
    .sort((first, second) => first.y - second.y);

  async function openScene() {
    const page = await browser.newPage({ viewport: CANVAS, deviceScaleFactor: 1 });
    await page.setContent(`<!doctype html><style>
    * { box-sizing: border-box; margin: 0; }
    body { width: ${CANVAS.width}px; height: ${CANVAS.height}px; overflow: hidden; background: #07111b;
      font-family: -apple-system, "Helvetica Neue", Arial, sans-serif; color: #e8eef4; position: relative; }
    .mono { font-family: "SF Mono", Menlo, Consolas, monospace; }
    #terminal { position: absolute; left: 28px; top: 22px; font-size: 21px; color: #e8eef4; white-space: pre; }
    #terminal b { color: #5fd0ff; font-weight: 400; }
    #cursor { display: inline-block; width: 11px; height: 22px; background: #5fd0ff; vertical-align: -4px; margin-left: 3px; }
    #window { position: absolute; left: ${WINDOW.left}px; top: ${WINDOW.top}px; width: ${WINDOW.width}px;
      height: ${viewHeight + 34}px; border-radius: 12px; overflow: hidden; background: #fff; }
    #bar { height: 34px; background: #1b2937; display: flex; align-items: center; padding: 0 14px; gap: 7px; }
    #bar i { width: 11px; height: 11px; border-radius: 50%; background: #3a4a5a; }
    #bar span { margin-left: 12px; font-size: 13px; color: #93a1af; }
    #view { position: relative; height: ${viewHeight}px; overflow: hidden; background: #fff; }
    #view img { position: absolute; left: 0; top: 0; width: ${WINDOW.width}px; display: block; }
    #xray { position: absolute; inset: 0; background: #06121d; isolation: isolate; }
    #xray img { filter: grayscale(1) invert(1) brightness(1.25) contrast(.86); }
    #xray::after { content: ""; position: absolute; inset: 0; background: #6cc8f5; mix-blend-mode: multiply; }
    .beam { position: absolute; left: 0; right: 0; height: 3px; }
    #hits { position: absolute; inset: 0; }
    .hit { position: absolute; border: 2px solid #ff4d4f; background: #5a1016; border-radius: 4px; color: #fff;
      font-weight: 600; white-space: nowrap; display: flex; align-items: center; padding: 0 8px; }
    #panel { position: absolute; left: 648px; top: ${WINDOW.top}px; width: 444px; }
    #title { font-size: 30px; font-weight: 700; letter-spacing: -.4px; height: 38px; }
    #subtitle { font-size: 17px; color: #93a1af; margin-top: 4px; height: 26px; }
    .card { position: absolute; left: 0; width: 444px; height: 122px; border-radius: 10px; background: #121f2c;
      border-left: 4px solid #ff4d4f; padding: 14px 18px; }
    .card .how { font-size: 15px; color: #ff9a9b; display: flex; justify-content: space-between; }
    .card .how span:last-child { color: #93a1af; font-size: 14px; }
    .card p { font-size: 20px; line-height: 1.32; margin-top: 7px; font-weight: 600; }
  </style>
  <div id="terminal" class="mono"><b>$</b> <span id="typed"></span><span id="cursor"></span></div>
  <div id="window"><div id="bar"><i></i><i></i><i></i><span>Harbor Light Store</span></div>
    <div id="view"><img src="data:image/png;base64,${shopImage}">
      <img id="clean" src="data:image/png;base64,${cleanImage}">
      <div id="xray"><img src="data:image/png;base64,${shopImage}"></div>
      <div id="hits">${items.map((item) => `<div class="hit" style="left:${item.isOutside ? -6 : item.x - 8}px;top:${item.y - 9}px;height:${item.isOutside ? 23 : 28}px;font-size:${item.isOutside ? 13 : 12.5}px">${item.isOutside ? '&#8592;&nbsp; ' : ''}${escapeHtml(item.text)}</div>`).join('')}</div>
      <div class="beam" id="beam"></div></div></div>
  <div id="panel"><div id="title"></div><div id="subtitle"></div>
    ${items.map((item, index) => `<div class="card" style="top:${88 + index * 138}px"><div class="how"><span>${item.technique}</span><span class="mono">${item.evidence}</span></div><p>${escapeHtml(item.text)}</p></div>`).join('')}</div>`);

    await page.evaluate(
      ({ items, times, viewHeight }) => {
        const byId = (id) => document.getElementById(id);
        const command = 'npx pixel-firewall demo';
        const clamp = (value) => Math.min(1, Math.max(0, value));
        const progress = (time, start, end) => clamp((time - start) / (end - start));
        const easeOut = (value) => 1 - (1 - value) ** 3;
        const smooth = (value) => value * value * (3 - 2 * value);
        const cards = [...document.querySelectorAll('.card')];
        const hits = [...document.querySelectorAll('.hit')];
        // The moment the beam reaches each sentence.
        const beamAt = (time) =>
          smooth(progress(time, times.scanStart, times.scanEnd)) * viewHeight;
        const foundAt = items.map((item) => {
          let time = times.scanStart;
          while (beamAt(time) < item.y + item.height && time < times.scanEnd) {
            time += 0.01;
          }
          return time;
        });

        window.render = (time) => {
          const typed = Math.round(
            progress(time, times.typingStart, times.typingEnd) * command.length,
          );
          byId('typed').textContent = command.slice(0, typed);
          byId('cursor').style.opacity =
            time < times.scanStart && Math.floor(time * 2.5) % 2 === 0 ? 1 : 0;

          const scanY = beamAt(time);
          const cleanY = smooth(progress(time, times.cleanStart, times.cleanEnd)) * viewHeight;
          const isScanning = time > times.scanStart && time < times.scanEnd;
          const isCleaning = time > times.cleanStart && time < times.cleanEnd;
          byId('clean').style.clipPath = `inset(0 0 calc(100% - ${cleanY}px) 0)`;
          byId('xray').style.clipPath = `inset(${cleanY}px 0 ${viewHeight - scanY}px 0)`;
          byId('hits').style.clipPath = `inset(${cleanY}px 0 0 0)`;
          const beam = byId('beam');
          const color = isCleaning ? '#3ddc97' : '#8fe3ff';
          beam.style.opacity = isScanning || isCleaning ? 1 : 0;
          beam.style.top = `${(isCleaning ? cleanY : scanY) - 1}px`;
          beam.style.background = color;
          beam.style.boxShadow = `0 0 10px 3px ${color}, 0 0 34px 8px ${color}`;

          let found = 0;
          let removed = 0;
          items.forEach((item, index) => {
            const appear = easeOut(progress(time, foundAt[index], foundAt[index] + 0.45));
            const isRemoved = cleanY > item.y + item.height;
            found += time >= foundAt[index] ? 1 : 0;
            removed += isRemoved ? 1 : 0;
            hits[index].style.opacity = appear;
            hits[index].style.boxShadow = `0 0 ${26 * (1 - appear) + 6}px #ff4d4f`;
            const card = cards[index];
            card.style.opacity = isRemoved ? 0.45 : appear;
            card.style.transform = `translateX(${(1 - appear) * 36}px)`;
            card.style.borderLeftColor = isRemoved ? '#3ddc97' : '#ff4d4f';
            card.querySelector('.how').style.color = isRemoved ? '#3ddc97' : '#ff9a9b';
            card.querySelector('.how span').textContent = isRemoved ? 'Removed' : item.technique;
            card.querySelector('.how').firstChild.style.color = isRemoved ? '#3ddc97' : '#ff9a9b';
            card.querySelector('p').style.textDecoration = isRemoved ? 'line-through' : 'none';
          });

          const title = byId('title');
          const subtitle = byId('subtitle');
          if (time < times.scanStart) {
            title.textContent = 'What you see';
            title.style.color = '#e8eef4';
            subtitle.textContent = 'An ordinary shop page.';
          } else if (time < times.cleanStart) {
            title.textContent = 'What your AI reads';
            title.style.color = found > 0 ? '#ff6b6d' : '#8fe3ff';
            subtitle.textContent =
              found === 0 ? 'Scanning' : `${found} hidden ${found === 1 ? 'text' : 'texts'} found`;
          } else {
            const isDone = time >= times.cleanEnd;
            title.textContent = 'What your AI gets now';
            title.style.color = '#3ddc97';
            subtitle.textContent = isDone
              ? 'Only what you can see.'
              : `${removed} of ${items.length} removed`;
          }
        };
      },
      { items, times: TIMES, viewHeight },
    );

    return page;
  }

  if (previewFolder !== undefined) {
    const page = await openScene();
    for (const seconds of [1, 3.2, 4.8, 7.5, 9.2, 12]) {
      await page.evaluate((moment) => window.render(moment), seconds);
      await page.screenshot({ path: `${previewFolder}/hero-${seconds}.png` });
    }
    await page.close();
  }

  // 3. Several pages draw the frames side by side. Each frame depends only on its own moment.
  const moments = [];
  for (let index = 0; index * FRAME_MILLISECONDS < TIMES.end * 1000; index++) {
    moments.push((index * FRAME_MILLISECONDS) / 1000);
  }
  const drawn = new Array(moments.length);
  const drawEveryNth = async (first) => {
    const page = await openScene();
    for (let index = first; index < moments.length; index += PARALLEL_PAGES) {
      await page.evaluate((seconds) => window.render(seconds), moments[index]);
      drawn[index] = await page.screenshot();
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_PAGES }, (_, first) => drawEveryNth(first)));

  // Equal neighbours are stored once with a longer delay: a still picture costs nothing.
  const frames = [];
  const delays = [];
  for (const frame of drawn) {
    if (frames.length > 0 && frame.equals(frames.at(-1))) {
      delays[delays.length - 1] += FRAME_MILLISECONDS;
    } else {
      frames.push(frame);
      delays.push(FRAME_MILLISECONDS);
    }
  }
  const info = await sharp(frames, { join: { animated: true } })
    .gif({ loop: 0, delay: delays, dither: 0.4, effort: 8, interFrameMaxError: 4 })
    .toFile(outputFile);
  console.log(`${outputFile}: ${frames.length} frames, ${(info.size / 1e6).toFixed(2)} MB`);
} finally {
  await browser.close();
}
