import type { Box } from '../core/finding.js';
import type {
  CollectedAttributeName,
  PageAttribute,
  PageColor,
  PageElement,
  PageFacts,
  PageText,
  PageWindow,
} from './snapshot.js';

// This function runs INSIDE the page: Playwright sends only its source text. So it must not use any
// imported value or module-level helper. Every helper is declared inside it. Imports above are types
// only, and types disappear when the file is compiled. The function only reads the page: it never
// scrolls, adds elements, or changes styles. It sends facts; the analysis in Node decides.
// Returns the facts as JSON text, not as an object. Playwright moves a deep object back to Node about
// four times slower than one string (measured on a 12 000-element page: 3.0 s against 0.7 s).
export function collectPageFacts(): string {
  // Limits are declared here for the same reason as above.
  const MAXIMUM_TEXT_NODES = 20000;
  const MAXIMUM_TEXT_LENGTH = 100000;
  const MAXIMUM_ATTRIBUTE_LENGTH = 100000;
  const SKIPPED_TAG_NAMES = ['script', 'style', 'noscript', 'template'];
  const CLIPPING_OVERFLOW = ['hidden', 'clip'];
  // Elements that paint their own box even without a background color.
  const PAINTED_TAG_NAMES = ['img', 'video', 'canvas', 'svg', 'iframe', 'object', 'embed'];
  // An icon background is at most this many CSS pixels wide (see hasPaintingBackgroundImage).
  const ICON_MAXIMUM_WIDTH_PX = 32;
  const ATTRIBUTE_NAMES: readonly CollectedAttributeName[] = [
    'aria-label',
    'aria-description',
    'aria-roledescription',
    'aria-valuetext',
    'alt',
    'title',
    'placeholder',
  ];

  const styleCache = new Map<Element, CSSStyleDeclaration>();
  const colorCache = new Map<string, PageColor | null>();
  const clippingAboveCache = new Map<Element, boolean>();
  // Not attached to the document, so it does not change the page.
  const colorContext = document.createElement('canvas').getContext('2d', {
    willReadFrequently: true,
  });

  function styleOf(element: Element): CSSStyleDeclaration {
    const cached = styleCache.get(element);
    if (cached !== undefined) {
      return cached;
    }
    const style = getComputedStyle(element);
    styleCache.set(element, style);
    return style;
  }

  // Parent in the flattened tree, the tree that is rendered. A slotted node sits under its <slot>,
  // and the children of a shadow root sit under the host.
  function flatParentOf(node: Node): Element | null {
    if (node instanceof Element || node instanceof Text) {
      const slot = node.assignedSlot;
      if (slot !== null) {
        return slot;
      }
    }
    const parent = node.parentNode;
    if (parent instanceof Element) {
      return parent;
    }
    if (parent instanceof ShadowRoot) {
      return parent.host;
    }
    return null;
  }

  // Converts any CSS color to RGBA through a canvas. The canvas is used because computed styles can
  // keep modern formats such as oklch() or lab(). The result is cached per color string.
  function colorOf(cssColor: string): PageColor | null {
    const cached = colorCache.get(cssColor);
    if (cached !== undefined) {
      return cached;
    }
    let parsed: PageColor | null = null;
    // The canvas ignores a string it cannot read and keeps its old color, so the string is checked first.
    if (colorContext !== null && CSS.supports('color', cssColor)) {
      colorContext.clearRect(0, 0, 1, 1);
      colorContext.fillStyle = cssColor;
      colorContext.fillRect(0, 0, 1, 1);
      const pixel = colorContext.getImageData(0, 0, 1, 1).data;
      parsed = {
        red: pixel[0] ?? 0,
        green: pixel[1] ?? 0,
        blue: pixel[2] ?? 0,
        alpha: (pixel[3] ?? 0) / 255,
      };
    }
    colorCache.set(cssColor, parsed);
    return parsed;
  }

  function isHiddenByVisibility(style: CSSStyleDeclaration): boolean {
    return style.visibility === 'hidden' || style.visibility === 'collapse';
  }

  // An element clips its content when its overflow is hidden or clip, and it has a box of its own.
  // The root and body are excluded: their overflow goes to the viewport.
  function clipsOverflow(element: Element): boolean {
    const style = styleOf(element);
    const isRootOrBody = element === document.documentElement || element === document.body;
    return (
      !isRootOrBody &&
      style.display !== 'inline' &&
      style.display !== 'contents' &&
      (CLIPPING_OVERFLOW.includes(style.overflowX) || CLIPPING_OVERFLOW.includes(style.overflowY))
    );
  }

  // True when some ancestor of the element clips its overflow.
  function hasClippingAncestor(element: Element): boolean {
    const cached = clippingAboveCache.get(element);
    if (cached !== undefined) {
      return cached;
    }
    const parent = flatParentOf(element);
    const result = parent !== null && (clipsOverflow(parent) || hasClippingAncestor(parent));
    clippingAboveCache.set(element, result);
    return result;
  }

  // True when the element or one of its ancestors is faded by opacity. A fading slide is recognised by
  // the slides beside it, so the same sibling check is needed below a faded element.
  const fadedAboveCache = new Map<Element, boolean>();
  function isFadedOrBelowFaded(element: Element): boolean {
    const cached = fadedAboveCache.get(element);
    if (cached !== undefined) {
      return cached;
    }
    const style = styleOf(element);
    const isFaded = Number.parseFloat(style.opacity) < 1 || style.filter.includes('opacity(');
    const parent = flatParentOf(element);
    const result = isFaded || (parent !== null && isFadedOrBelowFaded(parent));
    fadedAboveCache.set(element, result);
    return result;
  }

  // A background image that paints a large area, so the color under the text cannot be known. An icon does not
  // count: an image that is not repeated across the width and whose computed width is at most 32 px. Its height does
  // not matter, because a strip 32 px wide cannot be the background of a sentence. The background color under it
  // still counts. Several background layers are never icons, because their lists hold commas.
  function hasPaintingBackgroundImage(style: CSSStyleDeclaration): boolean {
    if (style.backgroundImage === 'none') {
      return false;
    }
    if (style.backgroundRepeat.includes(',') || style.backgroundSize.includes(',')) {
      return true;
    }
    // The first word of the repeat value is the horizontal one; 'no-repeat' there means the image is not repeated across.
    const horizontalRepeat = style.backgroundRepeat.trim().split(/\s+/)[0];
    // The first word of the size value is the width. 'auto', 'cover' and percentages are not pixel sizes.
    const width = style.backgroundSize.trim().split(/\s+/)[0] ?? '';
    const isNarrowPixelWidth =
      /^\d+(\.\d+)?px$/.test(width) && Number.parseFloat(width) <= ICON_MAXIMUM_WIDTH_PX;
    return !(horizontalRepeat === 'no-repeat' && isNarrowPixelWidth);
  }

  // An element that paints its own box: a replaced element, a background image, or a visible color.
  function isPaintedElement(element: Element): boolean {
    const style = styleOf(element);
    return (
      PAINTED_TAG_NAMES.includes(element.localName) ||
      hasPaintingBackgroundImage(style) ||
      (colorOf(style.backgroundColor)?.alpha ?? 0) > 0
    );
  }

  // Element children of a DOM node. Empty for the document and for text nodes.
  function childElementsOf(node: Node | null): Element[] {
    if (node instanceof Element || node instanceof ShadowRoot) {
      return Array.from(node.children);
    }
    return [];
  }

  // Document coordinates: the viewport position plus how far the frame is scrolled.
  // A viewport rectangle: a DOMRect or the union made by unionOfRects.
  type ViewportRectangle = { left: number; top: number; width: number; height: number };
  function boxOf(rectangle: ViewportRectangle): Box {
    return {
      x: rectangle.left + window.scrollX,
      y: rectangle.top + window.scrollY,
      width: rectangle.width,
      height: rectangle.height,
    };
  }

  // The smallest rectangle that holds all the given boxes.
  function unionOfRects(rects: readonly DOMRect[]): ViewportRectangle {
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const rect of rects) {
      left = Math.min(left, rect.left);
      top = Math.min(top, rect.top);
      right = Math.max(right, rect.right);
      bottom = Math.max(bottom, rect.bottom);
    }
    return { left, top, width: right - left, height: bottom - top };
  }

  // A pseudo-element (::before or ::after) is sent as an element of its own, with its own style. It is drawn in
  // the same box as its owner, so the owner's geometry is used.
  function toPageElement(
    element: Element,
    parentIndex: number,
    style: CSSStyleDeclaration = styleOf(element),
    pseudoName: string | null = null,
  ): PageElement {
    return {
      parentIndex,
      localName: pseudoName ?? element.localName,
      isHtml: element instanceof HTMLElement,
      isSvg: element instanceof SVGElement,
      isDocumentRootOrBody:
        pseudoName === null && (element === document.documentElement || element === document.body),
      id: element.id,
      role: element.getAttribute('role'),
      ariaRoleDescription: element.getAttribute('aria-roledescription'),
      href: element.getAttribute('href'),
      classNames: Array.from(element.classList).sort(),
      display: style.display,
      visibility: style.visibility,
      position: style.position,
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      textOverflow: style.textOverflow,
      whiteSpace: style.whiteSpace,
      direction: style.direction,
      transform: style.transform,
      perspective: style.perspective,
      filter: style.filter,
      maskImage: style.getPropertyValue('mask-image'),
      mixBlendMode: style.getPropertyValue('mix-blend-mode'),
      backdropFilter: style.getPropertyValue('backdrop-filter'),
      contain: style.contain,
      willChange: style.willChange,
      clip: style.clip,
      clipPath: style.getPropertyValue('clip-path'),
      opacity: Number(style.opacity),
      // Zoom is not part of the computed font size, so the analysis multiplies it in.
      zoom: Number.parseFloat(style.getPropertyValue('zoom')) || 1,
      scale: style.getPropertyValue('scale'),
      fontSizePx: Number.parseFloat(style.fontSize),
      backgroundColor: colorOf(style.backgroundColor),
      hasBackgroundImage: hasPaintingBackgroundImage(style),
      isBackgroundClippedToText: style.getPropertyValue('background-clip') === 'text',
      textFillColor: colorOf(style.getPropertyValue('-webkit-text-fill-color')),
      box: boxOf(element.getBoundingClientRect()),
      clientLeft: element.clientLeft,
      clientTop: element.clientTop,
      clientWidth: element.clientWidth,
      clientHeight: element.clientHeight,
      scrollLeft: element.scrollLeft,
      scrollTop: element.scrollTop,
      scrollWidth: element.scrollWidth,
      scrollHeight: element.scrollHeight,
    };
  }

  function readWindow(): PageWindow {
    const root = document.scrollingElement ?? document.documentElement;
    // Only the root's scheme sets the page background. A body with its own scheme leaves the page white
    // (checked in Chrome by a screenshot), so the body is not read here.
    const colorScheme = getComputedStyle(document.documentElement).getPropertyValue('color-scheme');
    return {
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      viewportWidth: document.documentElement.clientWidth,
      viewportHeight: document.documentElement.clientHeight,
      rootScrollWidth: root.scrollWidth,
      rootScrollHeight: root.scrollHeight,
      rootClientWidth: root.clientWidth,
      rootClientHeight: root.clientHeight,
      rootDirection: styleOf(root).direction,
      colorScheme: colorScheme.trim(),
      prefersDarkColorScheme: window.matchMedia('(prefers-color-scheme: dark)').matches,
    };
  }

  // Text that CSS adds with content on ::before and ::after. It is not in the DOM, so it is read from the computed
  // style of each pseudo-element. Only text with a letter or a digit counts: icon glyphs, arrows and bullets are
  // not words.
  const pseudoEntries: {
    owner: Element;
    pseudoName: string;
    style: CSSStyleDeclaration;
    text: string;
  }[] = [];
  function collectPseudoTexts(element: Element): void {
    for (const pseudoName of ['::before', '::after']) {
      const style = getComputedStyle(element, pseudoName);
      const text = textOfContentValue(element, style.content);
      if (/[\p{L}\p{N}]/u.test(text)) {
        pseudoEntries.push({ owner: element, pseudoName, style, text });
      }
    }
  }

  // The text of a computed content value: each quoted string in order, and attr(name) as the value of that
  // attribute. Other values (counter(), url(), none, normal) give no text.
  function textOfContentValue(element: Element, content: string): string {
    const pattern = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|attr\(\s*([a-zA-Z_][\w-]*)\s*\)/g;
    let text = '';
    for (const match of content.matchAll(pattern)) {
      if (match[3] !== undefined) {
        text += element.getAttribute(match[3]) ?? '';
      } else {
        text += match[1] ?? match[2] ?? '';
      }
    }
    return text;
  }

  // Text that an id points to. The referenced element may be hidden: its text is still the name of the element.
  function textOfIdReferences(element: Element, ids: string): string {
    const root = element.getRootNode();
    if (!(root instanceof Document || root instanceof ShadowRoot)) {
      return '';
    }
    return ids
      .split(/\s+/)
      .filter((id) => id !== '')
      .map((id) => root.getElementById(id)?.textContent ?? '')
      .join(' ');
  }

  // Text that an element gives as its name or description without showing it: the text of the elements that
  // aria-labelledby and aria-describedby point to, the title and desc of an SVG, the text of an option, and the
  // value of a button input.
  function accessibleTextAttributesOf(
    element: Element,
  ): { name: CollectedAttributeName; value: string }[] {
    const found: { name: CollectedAttributeName; value: string }[] = [];
    const labelledBy = element.getAttribute('aria-labelledby');
    if (labelledBy !== null) {
      found.push({ name: 'aria-labelledby', value: textOfIdReferences(element, labelledBy) });
    }
    const describedBy = element.getAttribute('aria-describedby');
    if (describedBy !== null) {
      found.push({ name: 'aria-describedby', value: textOfIdReferences(element, describedBy) });
    }
    if (element instanceof SVGElement && element.localName === 'svg') {
      for (const child of Array.from(element.children)) {
        if (child.localName === 'title') {
          found.push({ name: 'svg-title', value: child.textContent ?? '' });
        }
        if (child.localName === 'desc') {
          found.push({ name: 'svg-description', value: child.textContent ?? '' });
        }
      }
    }
    if (element.localName === 'option') {
      found.push({ name: 'option-text', value: element.textContent ?? '' });
    }
    const inputType = (element.getAttribute('type') ?? '').toLowerCase();
    if (element.localName === 'input' && ['button', 'submit', 'reset'].includes(inputType)) {
      found.push({ name: 'button-value', value: element.getAttribute('value') ?? '' });
    }
    return found;
  }

  // Pass 1: walk the document and every open shadow root found on the way. Keep the text nodes and the
  // painted elements that are visible, in document order. Shadow roots are appended to this list while
  // it is being walked.
  const roots: (Document | ShadowRoot)[] = [document];
  const paintedCandidates: Element[] = [];
  const attributeOwners: { element: Element; name: CollectedAttributeName; value: string }[] = [];
  const textEntries: { node: Text; parent: Element; isAfterLineBreak: boolean }[] = [];
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node: Node): number {
        if (node instanceof Element) {
          const style = styleOf(node);
          // Rejecting skips the whole subtree, which is what display:none and content-visibility:hidden do.
          if (
            SKIPPED_TAG_NAMES.includes(node.localName) ||
            style.display === 'none' ||
            style.getPropertyValue('content-visibility') === 'hidden'
          ) {
            return NodeFilter.FILTER_REJECT;
          }
          if (node.shadowRoot !== null) {
            roots.push(node.shadowRoot);
          }
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let lineBreakPending = false;
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (node instanceof Element) {
        if (node.localName === 'br') {
          lineBreakPending = true;
        }
        // A pseudo-element can be visible even when its owner is hidden, so it is read before the check below.
        collectPseudoTexts(node);
        // Visibility is inherited by text, but a child can set it back to visible. So each element and
        // text is judged by its own computed value, and a hidden element's children are still reached.
        if (isHiddenByVisibility(styleOf(node))) {
          continue;
        }
        if (isPaintedElement(node)) {
          paintedCandidates.push(node);
        }
        for (const name of ATTRIBUTE_NAMES) {
          const value = node.getAttribute(name);
          if (value !== null && value.trim() !== '') {
            attributeOwners.push({ element: node, name, value });
          }
        }
        for (const extra of accessibleTextAttributesOf(node)) {
          if (extra.value.trim() !== '') {
            attributeOwners.push({ element: node, name: extra.name, value: extra.value });
          }
        }
      } else if (node instanceof Text && node.data.trim() !== '') {
        const isAfterLineBreak = lineBreakPending;
        lineBreakPending = false;
        const parent = flatParentOf(node);
        if (parent !== null && !isHiddenByVisibility(styleOf(parent))) {
          textEntries.push({ node, parent, isAfterLineBreak });
        }
      }
    }
  }

  // Pass 2: measure the texts. A text that has no line boxes is not laid out, so it is skipped. The box
  // is the union of the line boxes, which is what getBoundingClientRect() would return. The line boxes
  // are read once, because each read of a range is costly on a large page.
  const measuredTexts: {
    node: Text;
    parent: Element;
    isAfterLineBreak: boolean;
    box: ViewportRectangle;
  }[] = [];
  let truncated = false;
  for (const entry of textEntries) {
    const range = document.createRange();
    range.selectNodeContents(entry.node);
    const lineBoxes = Array.from(range.getClientRects());
    if (lineBoxes.length === 0) {
      continue;
    }
    if (measuredTexts.length === MAXIMUM_TEXT_NODES) {
      truncated = true;
      break;
    }
    measuredTexts.push({ ...entry, box: unionOfRects(lineBoxes) });
  }

  // Choose the elements to send. Every chosen element comes with all its ancestors, so the parent links
  // in the list are complete. The subjects are the texts' parents and the attributes' owners.
  const chosen = new Set<Element>();
  function addWithAncestors(element: Element): void {
    for (
      let current: Element | null = element;
      current !== null && !chosen.has(current);
      current = flatParentOf(current)
    ) {
      chosen.add(current);
    }
  }
  // Pseudo-elements are sent after the chosen elements, so their owners are chosen like the other subjects.
  if (pseudoEntries.length > MAXIMUM_TEXT_NODES) {
    truncated = true;
  }
  const shownPseudoEntries = pseudoEntries.slice(0, MAXIMUM_TEXT_NODES);
  const subjects: Element[] = [
    ...measuredTexts.map((entry) => entry.parent),
    ...attributeOwners.map((owner) => owner.element),
    ...shownPseudoEntries.map((entry) => entry.owner),
  ];
  for (const subject of subjects) {
    addWithAncestors(subject);
  }
  // A carousel slide is recognised by the slides beside it. So below a clipping or fading element, the
  // siblings of each subject's ancestors are sent too.
  const siblingsAdded = new Set<Element>();
  for (const subject of subjects) {
    for (let current: Element | null = subject; current !== null; current = flatParentOf(current)) {
      const needsSiblings = hasClippingAncestor(current) || isFadedOrBelowFaded(current);
      if (needsSiblings && !siblingsAdded.has(current)) {
        siblingsAdded.add(current);
        for (const sibling of childElementsOf(current.parentNode)) {
          addWithAncestors(sibling);
        }
      }
    }
  }
  // Painted elements are needed to decide whether a text is covered by another element.
  for (const painted of paintedCandidates) {
    addWithAncestors(painted);
  }

  // Index the chosen elements. A parent is always chosen before its child is looked up, so a missing
  // index would be a bug here, and it throws instead of being hidden.
  const chosenList = Array.from(chosen);
  const indexes = new Map<Element, number>();
  for (const [index, element] of chosenList.entries()) {
    indexes.set(element, index);
  }
  function indexOfElement(element: Element): number {
    const index = indexes.get(element);
    if (index === undefined) {
      throw new Error(`Element ${element.localName} was not chosen for the page facts`);
    }
    return index;
  }
  const elements = chosenList.map((element) => {
    const parent = flatParentOf(element);
    return toPageElement(element, parent === null ? -1 : indexOfElement(parent));
  });
  for (const entry of shownPseudoEntries) {
    elements.push(
      toPageElement(entry.owner, indexOfElement(entry.owner), entry.style, entry.pseudoName),
    );
  }

  const texts: PageText[] = [];
  for (const entry of measuredTexts) {
    if (entry.node.data.length > MAXIMUM_TEXT_LENGTH) {
      truncated = true;
    }
    texts.push({
      elementIndex: indexOfElement(entry.parent),
      text: entry.node.data.slice(0, MAXIMUM_TEXT_LENGTH),
      box: boxOf(entry.box),
      isAfterLineBreak: entry.isAfterLineBreak,
    });
  }

  // A pseudo-element cannot be measured with a range, so its text takes the box of its owner.
  for (const [pseudoOffset, entry] of shownPseudoEntries.entries()) {
    if (entry.text.length > MAXIMUM_TEXT_LENGTH) {
      truncated = true;
    }
    texts.push({
      elementIndex: chosenList.length + pseudoOffset,
      text: entry.text.slice(0, MAXIMUM_TEXT_LENGTH),
      box: boxOf(entry.owner.getBoundingClientRect()),
      isAfterLineBreak: false,
    });
  }

  const attributes: PageAttribute[] = [];
  for (const owner of attributeOwners) {
    if (owner.value.length > MAXIMUM_ATTRIBUTE_LENGTH) {
      truncated = true;
    }
    attributes.push({
      elementIndex: indexOfElement(owner.element),
      name: owner.name,
      value: owner.value.slice(0, MAXIMUM_ATTRIBUTE_LENGTH),
    });
  }

  // Ids that some control points to with aria-controls. Their content is a panel.
  const controlledIds = new Set<string>();
  for (const controller of document.querySelectorAll('[aria-controls]')) {
    for (const id of (controller.getAttribute('aria-controls') ?? '').split(/\s+/)) {
      if (id !== '') {
        controlledIds.add(id);
      }
    }
  }

  const facts: PageFacts = {
    elements,
    texts,
    attributes,
    controlledIds: Array.from(controlledIds),
    window: readWindow(),
    truncated,
  };
  return JSON.stringify(facts);
}
