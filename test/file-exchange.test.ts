import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { FileExchange } from '../src/shared/file-exchange.ts';
import { FileListChecker } from '../src/shared/file-list-checker.ts';
import { FileTree } from '../src/shared/file-tree.ts';
import { JsonFile } from '../src/shared/json-file.ts';
import { Patience } from '../src/shared/patience.ts';
import { RepeatedWork } from '../src/shared/repeated-work.ts';
import { Several } from '../src/shared/several.ts';

/** Two apps, and what they share in memory. */
function apps(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'exchange-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const shared = new Map<string, Buffer>(), count = { saved: 0, fetched: 0 };
  const files = {
    save: async (_: unknown, path: string, source: string) => {
      assert.ok(path.split('/').every((part) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(part) && part.length <= 32), path);
      if (shared.has(path)) throw Object.assign(new Error('it is there'), { reason: 'changed' });
      count.saved++;
      shared.set(path, readFileSync(source));
    },
    fetch: async (_: unknown, path: string, target: string) => {
      if (!shared.has(path)) return undefined;
      count.fetched++;
      writeFileSync(target, shared.get(path)!);
      return 'revision';
    },
    list: async () => [...shared.keys()].map((path) => ({ path, revision: 'revision' })),
    remove: async (_: unknown, path: string) => void shared.delete(path),
  };
  const create = (name: string) => {
    mkdirSync(join(dir, name, 'files'), { recursive: true });
    return new FileExchange(name, files as never, join(dir, name, 'files'), join(dir, name, 'partial'), new FileTree(), new FileListChecker(), new Patience(2, 1), new Several(4), new JsonFile(join(dir, `${name}.json`), { given: [], saved: [] }));
  };
  const write = (path: string, text: string) => {
    writeFileSync(join(dir, 'giver/files', path), text);
    return { path, size: text.length, hash: createHash('sha256').update(text).digest('hex') };
  };
  return { dir, shared, count, write, create, giver: create('giver'), taker: create('taker') };
}

const context = {} as never;

test('it gives what is new, and removes what two lists did not have', async (t) => {
  const { shared, count, write, giver, create } = apps(t);
  const one = write('one', 'a'), two = write('two', 'b');
  await giver.give(context, [one, two]);
  assert.equal(shared.size, 2);
  // Also after a restart, and if the file is another one by now.
  const again = create('giver');
  write('one', 'another');
  await again.give(context, [one, two]);
  await again.give(context, [one]);
  assert.deepEqual([shared.size, count.saved], [2, 2]);
  await again.give(context, [one, write('three', 'c')]);
  assert.deepEqual([shared.size, count.saved], [2, 3]);
  // What was removed is given anew.
  await again.give(context, [write('two', 'b')]);
  assert.equal(count.saved, 4);
  await assert.rejects(again.give(context, [{ ...one, hash: '0'.repeat(64) }]), /one has changed meanwhile/);
});

test('it takes all or nothing', async (t) => {
  const { dir, shared, write, giver, taker } = apps(t), folder = join(dir, 'taker/files/theirs'), one = write('one', 'a'), two = write('two', 'b');
  await giver.give(context, [one, two]);
  assert.deepEqual(await taker.take(context, 'giver', [one, two], 'theirs'), ['one', 'two']);
  assert.deepEqual(await taker.take(context, 'giver', [one, two], 'theirs'), []);

  const other = write('one', 'x'), missing = { ...two, hash: '1'.repeat(64) };
  await giver.give(context, [other]);
  await assert.rejects(taker.take(context, 'giver', [other, missing], 'theirs'), /two is not shared/);
  for (const path of shared.keys()) shared.set(path, Buffer.from('y'));
  await assert.rejects(taker.take(context, 'giver', [other], 'theirs'), /one is damaged/);
  for (const path of ['../out', 'C:/out', 'a/../../out', '/out', 'con']) await assert.rejects(taker.take(context, 'giver', [{ ...one, path }], 'theirs'), /not allowed/);
  await assert.rejects(taker.take(context, 'giver', 'nothing', 'theirs'), /no list/);
  assert.deepEqual([readFileSync(join(folder, 'one'), 'utf8'), readFileSync(join(folder, 'two'), 'utf8')], ['a', 'b']);
  await taker.take(context, 'giver', [two], 'theirs');
  assert.ok(!existsSync(join(folder, 'one')));
});

test('work is done once more if something came meanwhile, and again after a failure', async () => {
  const failures: string[] = [];
  let times = 0, go = () => {};
  const work = new RepeatedWork(async () => {
    times++;
    if (times === 1) await new Promise<void>((resolve) => go = resolve);
    if (times === 2) throw new Error('once');
  }, 20, ({ message }) => failures.push(message));
  work.start();
  work.start();
  work.start();
  assert.equal(times, 1);
  go();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual([times, failures], [3, ['once']]);
  work.stop();
  work.start();
  assert.equal(times, 3);
});
