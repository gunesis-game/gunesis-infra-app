import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FileHistory } from '../src/shared/file-history.ts';
import { FileListChecker } from '../src/shared/file-list-checker.ts';
import { FilePlacer } from '../src/shared/file-placer.ts';
import { FileSelection } from '../src/shared/file-selection.ts';
import { FileTree } from '../src/shared/file-tree.ts';
import { JsonFile } from '../src/shared/json-file.ts';
import { KeptFiles } from '../src/shared/kept-files.ts';
import { Patience } from '../src/shared/patience.ts';
import { PrivateBackup } from '../src/shared/private-backup.ts';
import { ReleaseGiver } from '../src/shared/release-giver.ts';
import { ReleaseStore } from '../src/shared/release-store.ts';
import { Several } from '../src/shared/several.ts';
import { UsedReleases } from '../src/shared/used-releases.ts';
import { VersionAges } from '../src/shared/version-ages.ts';
import { VersionStore } from '../src/shared/version-store.ts';
import { Fixtures } from './fixtures.ts';
import { SharedFiles } from './shared-files.ts';

const day = 86_400_000, by = { user: 'ann', email: 'ann@example.test' };

/** The history of one PC. */
async function place(fixtures: Fixtures, shared = new SharedFiles(), days = 7, bytes = 1e9) {
  const dir = fixtures.temporaryDir(), files = join(dir, 'files'), tree = new FileTree(), kept = new KeptFiles(join(dir, 'kept'), tree), checker = new FileListChecker();
  const history = new FileHistory(files, ['.cache'], join(dir, 'states'), tree, kept, days, bytes);
  await history.load();
  const plan = new JsonFile<{ files?: any }>(join(dir, 'plan.json'), {});
  const store = new VersionStore('app', shared as any, kept, checker, new VersionAges(7, 30, 183), new Patience(3, 1), new Several(4), new JsonFile(join(dir, 'unused.json'), { since: {} }), 2 * day);
  const share = async (number: number, user = 'ann') => {
    await history.keep();
    return store.share(shared.context(user), { app: 'app', number, at: '', base: number - 1, from: {}, files: history.newest!.files });
  };
  return { dir, files, tree, kept, history, plan, placer: new FilePlacer(files, ['.cache'], tree, kept, plan), store, share };
}

test('each state is kept, and any of them can come back', async (t) => {
  const fixtures = new Fixtures(t), { files, history, placer } = await place(fixtures);
  assert.equal(await history.keep(), false, 'an app without files has no history');
  fixtures.write(files, { 'a.txt': 'one', 'deep/b.txt': 'b', '.cache/x.txt': 'left out' });
  assert.equal(await history.keep(), true);
  assert.equal(await history.keep(), false, 'nothing has changed');
  const first = history.newest!;
  assert.deepEqual(first.files.map(({ path }) => path), ['a.txt', 'deep/b.txt']);
  fixtures.write(files, { 'a.txt': 'two', 'c.txt': 'new' });
  rmSync(join(files, 'deep/b.txt'));
  await history.keep();
  await placer.place(first.files);
  assert.deepEqual(['a.txt', 'deep/b.txt'].map((name) => readFileSync(join(files, name), 'utf8')), ['one', 'b']);
  assert.equal(existsSync(join(files, 'c.txt')), false);
  assert.ok(existsSync(join(files, '.cache/x.txt')), 'what is left out is not touched');
  await history.keep();
  assert.equal(history.newest!.id, first.id);
  assert.equal(history.states.length, 3);
});

test('changing the files is finished after a sudden stop', async (t) => {
  const fixtures = new Fixtures(t), { files, history, placer, plan, kept } = await place(fixtures);
  fixtures.write(files, { 'a.txt': 'one', 'b.txt': 'one' });
  await history.keep();
  const first = history.newest!.files;
  fixtures.write(files, { 'a.txt': 'two', 'b.txt': 'two' });
  await history.keep();
  // It stopped after the first file, and half way through the second.
  await plan.write({ files: first });
  fixtures.write(files, { 'a.txt': 'one', 'b.txt.partial': 'on' });
  assert.equal(await placer.finish(), true);
  assert.deepEqual(readdirSync(files).map((name) => [name, readFileSync(join(files, name), 'utf8')]), [['a.txt', 'one'], ['b.txt', 'one']]);
  assert.equal(await placer.finish(), false);
  // The plan is there while files are changed, and gone afterwards.
  const planned: boolean[] = [], place_ = kept.place.bind(kept);
  kept.place = async (file, target) => { planned.push((await plan.read()).files !== undefined); await place_(file, target); };
  fixtures.write(files, { 'a.txt': 'three' });
  await placer.place(first);
  assert.deepEqual(planned, [true]);
  assert.equal((await plan.read()).files, undefined);
  // Nothing is touched if something is missing.
  await assert.rejects(placer.place([{ path: 'a.txt', size: 1, hash: '0'.repeat(64) }]), /a\.txt is not there/);
  assert.equal(readFileSync(join(files, 'a.txt'), 'utf8'), 'one');
});

test('old states on the PC are removed, by age and by size', async (t) => {
  const fixtures = new Fixtures(t);
  for (const [days, bytes, left] of [[7, 1e9, 2], [100, 25, 2]] as const) {
    const { dir, files, tree, kept, history } = await place(fixtures, new SharedFiles(), days, bytes);
    for (const text of ['1234567890', '2345678901', '3456789012']) {
      fixtures.write(files, { 'a.txt': text });
      await history.keep();
    }
    const states = readdirSync(join(dir, 'states')).sort();
    if (days === 7) {
      const path = join(dir, 'states', states[0]!), state = JSON.parse(readFileSync(path, 'utf8'));
      writeFileSync(path, JSON.stringify({ ...state, at: new Date(Date.now() - 8 * day).toISOString() }));
    }
    const again = new FileHistory(files, [], join(dir, 'states'), tree, kept, days, bytes);
    await again.load();
    fixtures.write(files, { 'a.txt': days === 7 ? '3456789012 ' : '4567890123' });
    await again.keep();
    assert.equal(again.states.length, left + (days === 7 ? 1 : 0));
    assert.equal(readdirSync(join(dir, 'states')).length, again.states.length);
    for (const state of again.states) for (const { hash } of state.files) assert.ok(await kept.has(hash));
    assert.equal(readdirSync(join(dir, 'kept'), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length, again.states.length);
  }
});

test('shared versions are thinned out by their age', () => {
  const now = Date.UTC(2026, 11, 31, 12), version = (number: number, age: number, name?: string) => ({ number, by, at: new Date(now - age * day), revision: '', ...name ? { name } : {} });
  const kept = (...versions: ReturnType<typeof version>[]) => [...new VersionAges(7, 30, 183).kept(versions, now)].sort((one, other) => one - other);
  assert.deepEqual(kept(version(1, 1), version(2, 0.9), version(3, 0.8)), [1, 2, 3]);
  assert.deepEqual(kept(version(1, 10.2), version(2, 10.1), version(3, 9), version(4, 0)), [2, 3, 4], 'the last of each day');
  // 2026-11-16 is a Monday.
  const monday = (now - Date.UTC(2026, 10, 16, 12)) / day;
  assert.deepEqual(kept(version(1, monday + 1), version(2, monday), version(3, monday - 6), version(4, 0)), [1, 3, 4], 'the last of each week');
  assert.deepEqual(kept(version(1, 400, 'before'), version(2, 300), version(3, 200)), [1, 3], 'a name, and the newest');
});

test('a version is complete or not there, and only one person gets a number', async (t) => {
  const fixtures = new Fixtures(t), shared = new SharedFiles(), ann = await place(fixtures, shared), ben = await place(fixtures, shared);
  fixtures.write(ann.files, { 'a_b.TXT': 'one', 'c.txt': 'c' });
  fixtures.write(ben.files, { 'a_b.TXT': 'two', 'c.txt': 'c' });
  shared.before = (path) => { if (path.endsWith('.json')) throw Object.assign(new Error('gone'), { reason: 'unavailable' }); };
  await assert.rejects(ann.share(1), /gone/);
  shared.files.clear();
  assert.deepEqual(await ben.store.list(shared.context('ben')), []);
  // When the list appears, everything in it is there already.
  let ready = 0;
  shared.before = (path) => { if (path.endsWith('.json')) ready = [...shared.files.keys()].filter((name) => name.includes('/files/')).length; };
  assert.equal(await ann.share(1), true);
  assert.equal(ready, 2);
  shared.before = () => {};
  assert.equal(await ben.share(1, 'ben'), false);
  const [entry] = await ben.store.list(shared.context('ben'));
  assert.equal(entry!.by.user, 'ann');
  const { files } = (await ben.store.read(shared.context('ben'), entry!))!;
  assert.deepEqual(await ben.store.fetch(shared.context('ben'), files), []);
  await ben.placer.place(files);
  assert.equal(readFileSync(join(ben.files, 'a_b.TXT'), 'utf8'), 'one');
});

test('one slow answer does not stop sharing, fetching or the backup', async (t) => {
  const fixtures = new Fixtures(t), shared = new SharedFiles(), ann = await place(fixtures, shared), ben = await place(fixtures, shared), context = shared.context('ben');
  const slow = () => Object.assign(new Error('too slow'), { reason: 'unavailable' });
  fixtures.write(ann.files, { 'a.txt': 'one', 'b.txt': 'two' });
  // Every second save fails, and the answer about the list is lost although it was saved.
  let count = 0;
  shared.before = (path) => { if (path.includes('/files/') && count++ % 2 === 0) throw slow(); };
  const write = shared.write.bind(shared);
  shared.write = async (...values) => { await write(...values); shared.write = write; throw slow(); };
  assert.equal(await ann.share(1), true);
  assert.equal(count, 4);
  const [entry] = await ben.store.list(context), { files } = (await ben.store.read(context, entry!))!, fetch = shared.fetch.bind(shared);
  shared.fetch = async (...values) => { if (count++ % 2 === 0) throw slow(); return fetch(...values); };
  assert.deepEqual(await ben.store.fetch(context, files), []);
  // What stays away is tried three times.
  let tries = 0;
  shared.before = (path) => { if (path.includes('/files/')) { tries++; throw slow(); } };
  fixtures.write(ann.files, { 'a.txt': 'three' });
  await assert.rejects(ann.share(2), /too slow/);
  assert.equal(tries, 3);
  // Another reason is not tried again.
  shared.before = () => { tries++; throw Object.assign(new Error('no space'), { reason: 'full' }); };
  await assert.rejects(ann.share(2), /no space/);
  assert.equal(tries, 4);

  // Private files have no revision, so what is read is only the text.
  const own = new SharedFiles(), plain = { read: async (...values: [unknown, string]) => (await own.read(...values))?.text, write: own.write.bind(own), save: own.save.bind(own), list: own.list.bind(own) };
  const backup = new PrivateBackup(plain as any, ann.kept, new FileListChecker(), new Patience(3, 1), new Several(4)), state = { at: 'now', place: 'here', files: ann.history.newest!.files };
  own.before = () => { if (count++ % 2 === 0) throw slow(); };
  await backup.save(context, state);
  assert.deepEqual(await backup.read(context), state);
});

test('files travel four at a time, equal ones once, and nothing new is begun after an error', async (t) => {
  const fixtures = new Fixtures(t), shared = new SharedFiles(), ann = await place(fixtures, shared), ben = await place(fixtures, shared), context = shared.context('ben');
  let now = 0, most = 0, all = 0;
  const count = <T extends (...values: any[]) => Promise<any>>(work: T) => async (...values: Parameters<T>) => {
    all++;
    most = Math.max(most, ++now);
    await new Promise((resolve) => setTimeout(resolve, 20));
    return work(...values).finally(() => now--);
  };
  const save = shared.save.bind(shared);
  shared.save = count(save) as any;
  shared.fetch = count(shared.fetch.bind(shared)) as any;
  fixtures.write(ann.files, { ...Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`${index}.txt`, `text ${index}`])), 'same.txt': 'text 1' });
  assert.equal(await ann.share(1), true);
  assert.deepEqual([most, all], [4, 10]);
  const [entry] = await ben.store.list(context), { files } = (await ben.store.read(context, entry!))!;
  [most, all] = [0, 0];
  const lost = [...shared.files.keys()].find((path) => path.includes('/files/') && files.some(({ path: name, hash }) => name === 'same.txt' && path.endsWith(hash.slice(32))))!, contents = shared.files.get(lost)!;
  shared.files.delete(lost);
  assert.deepEqual((await ben.store.fetch(context, files)).sort(), ['1.txt', 'same.txt']);
  assert.deepEqual([most, all], [4, 10]);
  shared.files.set(lost, contents);
  assert.deepEqual(await ben.store.fetch(context, files), []);
  assert.equal(all, 11);

  all = 0;
  shared.save = count(async () => { throw Object.assign(new Error('no space'), { reason: 'full' }); }) as any;
  fixtures.write(ann.files, Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`${index}.txt`, `new ${index}`])));
  await assert.rejects(ann.share(2), /no space/);
  assert.deepEqual([now, all], [0, 4]);
});

test('the files of a release travel four at a time, and only those that are given', async (t) => {
  const fixtures = new Fixtures(t), dir = fixtures.temporaryDir(), tree = new FileTree(), shared = new SharedFiles(), several = new Several(4), context = shared.context('ann');
  let now = 0, most = 0, all = 0, number = '1'.repeat(16);
  const count = <T extends (...values: any[]) => Promise<any>>(work: T) => async (...values: Parameters<T>) => {
    all++;
    most = Math.max(most, ++now);
    await new Promise((resolve) => setTimeout(resolve, 20));
    return work(...values).finally(() => now--);
  };
  shared.save = count(shared.save.bind(shared)) as any;
  shared.fetch = count(shared.fetch.bind(shared)) as any;
  const store = new ReleaseStore(join(dir, 'releases'), tree), giver = new ReleaseGiver(shared as any, store, new FileSelection(['code/']), new JsonFile(join(dir, 'given.json'), { given: [] }), 5000, several);
  const messages = { ask: async () => ({ data: await giver.offer(context, await store.find(number), () => {}) }) };
  const used = new UsedReleases(['app'], join(dir, 'used'), tree, messages as any, shared as any, giver, several, new JsonFile(join(dir, 'used.json'), {}));
  const release = async (files: Record<string, string>) => {
    const made = join(dir, 'made');
    fixtures.write(join(made, 'files'), files);
    await store.add(made, { app: 'app', number, madeAt: '', from: {}, files: await tree.describe(join(made, 'files')) });
    await used.refresh(context, 'app');
    assert.deepEqual(used.waiting(), []);
  };
  const files = { ...Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`code/${index}.cpp`, `text ${index}`])), 'program.exe': 'large' };
  await release(files);
  assert.deepEqual([most, all], [4, 20]);
  assert.deepEqual(await tree.list(used.files('app')), Object.keys(files).slice(0, -1));

  // Of the next one only what is new is fetched.
  number = '2'.repeat(16);
  all = 0;
  await release({ ...files, 'code/3.cpp': 'new' });
  assert.equal(all, 11);
  assert.equal(readFileSync(join(used.files('app'), 'code/3.cpp'), 'utf8'), 'new');
});

test('a damaged file and a dangerous list are not used', async (t) => {
  const fixtures = new Fixtures(t), shared = new SharedFiles(), ann = await place(fixtures, shared), ben = await place(fixtures, shared), context = shared.context('ben');
  fixtures.write(ann.files, { 'a.txt': 'one' });
  await ann.share(1);
  const [entry] = await ben.store.list(context), { files } = (await ben.store.read(context, entry!))!;
  const [path, file] = [...shared.files].find(([name]) => name.includes('/files/'))!;
  shared.files.set(path, { ...file, content: Buffer.from('bad') });
  await assert.rejects(async () => { if ((await ben.store.fetch(context, files)).length > 0) throw new Error('not used'); }, /not used/);
  assert.equal(await ben.kept.has(files[0]!.hash), false);
  const good = { size: 1, hash: 'a'.repeat(64) }, checker = new FileListChecker();
  for (const bad of ['../a.txt', '/a.txt', 'a/../../b', 'C:/a.txt', 'a\\b', 'a//b', 'con.txt', 'a.', 'a:b', './a', '']) assert.throws(() => checker.check([{ ...good, path: bad }]), /not allowed/, bad);
  assert.throws(() => checker.check([{ ...good, path: 'a.txt' }, { ...good, path: 'A.txt' }]), /twice/);
  assert.throws(() => checker.check([{ ...good, path: 'a.txt', hash: '../x' }]), /not described/);
});

test('cleaning up removes only what nobody needs, and only the own files', async (t) => {
  const fixtures = new Fixtures(t), shared = new SharedFiles(), ann = await place(fixtures, shared), context = shared.context('ann'), real = Date.now();
  const files = () => [...shared.files.keys()].filter((path) => path.startsWith('app/files/')).length;
  t.mock.timers.enable({ apis: ['Date'], now: real - 400 * day });
  for (const [number, age, text] of [[1, 400, 'one'], [2, 390, 'two'], [3, 380, 'three']] as const) {
    shared.now = real - age * day;
    fixtures.write(ann.files, { 'a.txt': text, 'same.txt': 'same' });
    await ann.share(number, number === 2 ? 'ben' : 'ann');
  }
  t.mock.timers.setTime(real);
  await ann.store.name(context, 3, 'a name');
  shared.now = real;
  fixtures.write(ann.files, { 'a.txt': 'four' });
  await ann.share(4);
  assert.equal(files(), 5);
  await ann.store.clean(context);
  assert.deepEqual((await ann.store.list(context)).map(({ number, name }) => [number, name]), [[2, undefined], [3, 'a name'], [4, undefined]]);
  assert.equal(files(), 5, 'the files wait for two days');
  t.mock.timers.setTime(real + 3 * day);
  await ann.store.clean(context);
  assert.equal(files(), 4, 'only the one of version 1 is gone');
  for (const entry of await ann.store.list(context)) for (const { hash } of (await ann.store.read(context, entry))!.files) assert.ok(shared.files.has(`app/files/${hash.slice(0, 32)}/${hash.slice(32)}`));
});
