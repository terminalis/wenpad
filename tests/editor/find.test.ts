import { vi } from 'vitest';
import { FindRequests, literalMatches, type FindSnapshot } from '../../src/editor/find';
describe('literal current-document search', () => {
  it('treats regex punctuation literally and preserves UTF-16 offsets', () => {
    expect(literalMatches('😀 a.* A.*', 'a.*', false)).toEqual([
      { from: 3, to: 6 },
      { from: 7, to: 10 },
    ]);
  });
  it('does not lose offsets to case-fold expansions', () => {
    expect(literalMatches('İ AX', 'ax', false)).toEqual([{ from: 2, to: 4 }]);
  });
  it('returns complete non-overlapping matches and handles empty queries', () => {
    expect(literalMatches('aaaa', 'aa', true)).toEqual([
      { from: 0, to: 2 },
      { from: 2, to: 4 },
    ]);
    expect(literalMatches('text', '', false)).toEqual([]);
  });
});

it('rejects excessive matches without returning a partial set', () => {
  expect(() => literalMatches('a'.repeat(10001), 'a', true)).toThrow(
    'Narrow your search'
  );
  expect(literalMatches('a'.repeat(10000), 'a', true)).toHaveLength(10000);
});

describe('regular expression requests', () => {
  /** Stands in for the find worker: runs its real handler on demand, or replies as told. */
  class StandInWorker {
    static all: StandInWorker[] = [];
    onmessage?: (event: { data: unknown }) => void;
    onerror?: () => void;
    terminated = false;
    request?: unknown;
    constructor() { StandInWorker.all.push(this); }
    postMessage(data: unknown) { this.request = data; }
    terminate() { this.terminated = true; }
    reply(data: unknown) { this.onmessage?.({ data }); }
    run() {
      scope.postMessage = data => this.reply(data);
      scope.onmessage!({ data: this.request });
    }
  }
  const scope: { onmessage?: (event: { data: unknown }) => void; postMessage: (data: unknown) => void } =
    { postMessage: () => {} };
  const snapshot = (text: string, revision = 0, id = 'doc'): FindSnapshot => Object.freeze({
    id, revision, mode: 'markdown', text, starts: Object.freeze([]) as unknown as number[],
    ends: Object.freeze([]) as unknown as number[], editable: true,
  });
  beforeAll(async () => {
    vi.stubGlobal('self', scope);
    await import('../../src/editor/find-worker');
  });
  beforeEach(() => {
    StandInWorker.all = [];
    vi.stubGlobal('Worker', StandInWorker);
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());
  afterAll(() => vi.unstubAllGlobals());

  it('an invalid regular expression reports itself and changes nothing', async () => {
    const requests = new FindRequests(), text = snapshot('a [b] c');
    const search = requests.search(text, '[', false, true);
    const [worker] = StandInWorker.all;
    worker.run();
    await expect(search).rejects.toThrow(/^Invalid regular expression: /);
    expect(worker.terminated).toBe(true);
    expect(text).toEqual(snapshot('a [b] c'));
  });

  it('a search that runs past one second is stopped and changes nothing', async () => {
    const requests = new FindRequests(), text = snapshot('unchanged text');
    const search = requests.search(text, 'unchanged', false, true);
    const failed = expect(search).rejects.toThrow(
      'Search took longer than one second. Simplify the regular expression. Your document is unchanged.');
    const [worker] = StandInWorker.all;
    vi.advanceTimersByTime(999);
    expect(worker.terminated).toBe(false);
    vi.advanceTimersByTime(1);
    await failed;
    expect(worker.terminated).toBe(true);
    worker.run();
    expect(text).toEqual(snapshot('unchanged text'));
  });

  it('a result for an older revision or another document is dropped', async () => {
    const requests = new FindRequests();
    const older = requests.search(snapshot('aaa!'), 'a', false, true);
    const newer = requests.search(snapshot('revised', 1), 'e', false, true);
    const [olderWorker, newerWorker] = StandInWorker.all;
    expect(olderWorker.terminated).toBe(true);
    olderWorker.run();
    await expect(older).resolves.toBeNull();
    // Another document's open invalidates the pending search.
    requests.invalidate();
    expect(newerWorker.terminated).toBe(true);
    newerWorker.run();
    await expect(newer).resolves.toBeNull();
    const current = requests.search(snapshot('untouched', 0, 'other'), 'ch', false, true);
    StandInWorker.all[2].run();
    await expect(current).resolves.toEqual([{ from: 5, to: 7 }]);
  });
});
