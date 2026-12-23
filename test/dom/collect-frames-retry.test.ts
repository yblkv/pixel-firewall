import type { Frame, Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { collectFramesInPage, type PageScripts } from '../../src/dom/collect-frames.js';

// These tests use a fake page instead of a browser. A real child frame cannot be made to fail the same way on every
// read, so the retry is checked here with a frame tree that the test changes between reads.
// Only the parts of Playwright that collectFramesInPage uses are imitated.

const CHILD_URL = 'https://child.example-other.test/';
const SCRIPTS: PageScripts = { pageFacts: '() => "{}"', frameOrigin: '() => ({ x: 0, y: 0 })' };

interface TreeNode {
  readonly frame: { readonly id: string; readonly parentId?: string; readonly url: string };
  readonly childFrames?: readonly TreeNode[];
}

interface FakeFrame extends Frame {
  readonly frameId: string;
}

function fakeFrame(frameId: string, url: string): FakeFrame {
  return {
    frameId,
    url: () => url,
    isDetached: () => false,
  } as unknown as FakeFrame;
}

// A page whose main frame holds one child frame. The child's isolated world cannot be created, which is what
// happens to a child frame that a script keeps replacing. `onFrameTreeRead` runs after each read of the frame tree,
// so a test can remove or replace the child in the middle of the scan.
class FakeBrowserPage {
  readonly mainFrameObject = fakeFrame('main', 'https://parent.example.test/');
  framesOnPage: FakeFrame[] = [];
  tree: TreeNode;
  frameTreeReads = 0;
  onFrameTreeRead: () => void = () => undefined;

  constructor(childFrame: FakeFrame | null) {
    this.framesOnPage = childFrame === null ? [] : [childFrame];
    this.tree = treeWith(childFrame);
  }

  // The page object that collectFramesInPage receives.
  asPage(): Page {
    const fake = this;
    const mainSession = {
      async send(method: string, parameters?: { frameId?: string }): Promise<unknown> {
        if (method === 'Page.getFrameTree') {
          fake.frameTreeReads += 1;
          const copy = JSON.parse(JSON.stringify(fake.tree)) as TreeNode;
          fake.onFrameTreeRead();
          return { frameTree: copy };
        }
        if (method === 'Page.createIsolatedWorld') {
          if (parameters?.frameId === 'child') {
            throw new Error('The child frame world cannot be created');
          }
          return { executionContextId: parameters?.frameId === 'main' ? 1 : 2 };
        }
        if (method === 'Runtime.evaluate') {
          return { result: { value: '{}' } };
        }
        return {};
      },
      async detach(): Promise<void> {
        return undefined;
      },
    };
    const page = {
      context: () => ({
        async newCDPSession(target: unknown): Promise<unknown> {
          // The main page has the session that owns the whole tree. A child frame in the same process has no
          // session of its own, and the scan ignores that case.
          if (target === page) {
            return mainSession;
          }
          throw new Error('Frame does not have a separate CDP session');
        },
      }),
      mainFrame: () => fake.mainFrameObject,
      frames: () => [fake.mainFrameObject, ...fake.framesOnPage],
    };
    return page as unknown as Page;
  }
}

function treeWith(childFrame: FakeFrame | null): TreeNode {
  const children: TreeNode[] =
    childFrame === null
      ? []
      : [{ frame: { id: childFrame.frameId, parentId: 'main', url: CHILD_URL } }];
  return { frame: { id: 'main', url: 'https://parent.example.test/' }, childFrames: children };
}

describe('collectFramesInPage with a child frame that cannot be read', () => {
  it('reads a page without any problem only once', async () => {
    const fake = new FakeBrowserPage(null);
    const page = fake.asPage();

    const collected = await collectFramesInPage(page, [fake.mainFrameObject], SCRIPTS);

    expect(collected.skippedFrames).toEqual([]);
    expect(collected.units).toHaveLength(1);
    expect(fake.frameTreeReads).toBe(1);
  });

  it('does not list a child frame that the page removed while the scan read it', async () => {
    const child = fakeFrame('child', CHILD_URL);
    const fake = new FakeBrowserPage(child);
    fake.onFrameTreeRead = (): void => {
      // The page removes its frame on the first read, so the second read has no frame to skip.
      if (fake.frameTreeReads === 1) {
        fake.tree = treeWith(null);
        fake.framesOnPage = [];
      }
    };

    const collected = await collectFramesInPage(
      fake.asPage(),
      [fake.mainFrameObject, child],
      SCRIPTS,
    );

    expect(collected.skippedFrames).toEqual([]);
    expect(fake.frameTreeReads).toBe(2);
  });

  it('lists a child frame that is recreated on every read, and stops after two reads', async () => {
    const child = fakeFrame('child', CHILD_URL);
    const fake = new FakeBrowserPage(child);
    fake.onFrameTreeRead = (): void => {
      // The page replaces its frame with a new one, with a new id, after every read.
      const replacement = fakeFrame('child', CHILD_URL);
      fake.tree = treeWith(replacement);
      fake.framesOnPage = [replacement];
    };

    const collected = await collectFramesInPage(
      fake.asPage(),
      [fake.mainFrameObject, child],
      SCRIPTS,
    );

    expect(collected.skippedFrames).toHaveLength(1);
    expect(collected.skippedFrames[0]?.url).toBe(CHILD_URL);
    // The same frame is skipped with the same reason twice in a row, so a third read is not made.
    expect(fake.frameTreeReads).toBe(2);
  });
});
