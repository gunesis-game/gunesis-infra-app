import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Fixtures } from './fixtures.ts';
import { Page } from './page.ts';
import { Samples } from './samples.ts';

const quiet = 0.01;
const file = (work: string, name: string): string | undefined => existsSync(join(work, 'files', name)) ? readFileSync(join(work, 'files', name), 'utf8') : undefined;
const shared = (data: string): string[] => readdirSync(data, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && /[\\/]\.shared-files[\\/]/.test(`${entry.parentPath}/`)).map(({ name }) => name);

test('what works is shared by itself, what does not is only backed up, and older versions come back', async (t) => {
  const fixtures = new Fixtures(t), data = fixtures.temporaryDir(), work = fixtures.work(data, 'sample-core');
  fixtures.write(work, { 'files/core.txt': 'one', 'files/note.md': 'n' });
  const dir = await new Samples(fixtures).core(quiet), { origin, close } = await fixtures.run([dir], data), page = new Page(origin, 'sample-core');
  await fixtures.until(() => page.text(), (text) => text.includes('Version 1, shared') && text.includes('Everything is shared'));

  fixtures.write(work, { 'files/core.txt': 'broken' });
  await fixtures.until(() => page.text(), (text) => /Not shared yet: these files have not passed all tests\. Backed up \d\d:\d\d/.test(text));
  assert.match(await page.text(), /Version 1, shared/);

  await page.press('hold');
  fixtures.write(work, { 'files/core.txt': 'two' });
  await fixtures.until(() => page.text(), (text) => text.includes('Not shared yet: you hold it back. Backed up'));
  await page.press('release-hold');
  await fixtures.until(() => page.text(), (text) => text.includes('Version 2, shared') && text.includes('Everything is shared'));

  assert.equal(await page.press('name?number=1', { 'content-type': 'application/x-www-form-urlencoded' }, 'text=The+%22first%22'), 303);
  assert.match(await (await fetch(`${origin}/sample-core/versions`)).text(), /value="The &quot;first&quot;"/);
  assert.match(await (await fetch(`${origin}/sample-core/versions?id=version-1`)).text(), /core\.txt<\/td><td>is different/);
  assert.equal((await fetch(`${origin}/sample-core/versions?id=version-9`)).status, 404);

  // One file, and then everything.
  fixtures.write(work, { 'files/note.md': 'changed' });
  await page.press('use?id=version-1&path=core.txt');
  assert.deepEqual([file(work, 'core.txt'), file(work, 'note.md')], ['one', 'changed']);
  await fixtures.until(() => page.text(), (text) => text.includes('Version 3, shared'));
  await page.press('use?id=version-2');
  assert.deepEqual([file(work, 'core.txt'), file(work, 'note.md')], ['two', 'n']);
  await fixtures.until(() => page.text(), (text) => text.includes('Version 4, shared') && text.includes('Everything is shared'));

  // After a restart nothing is shared twice.
  await close();
  const again = await fixtures.run([dir], data), other = new Page(again.origin, 'sample-core');
  await fixtures.until(() => other.text(), (text) => text.includes('Version 4, shared') && text.includes('Everything is shared'));
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.match(await other.text(), /Version 4, shared/);
});

test('files that no release is made from are shared without a build', async (t) => {
  const fixtures = new Fixtures(t), data = fixtures.temporaryDir(), work = fixtures.work(data, 'sample-core');
  fixtures.write(work, { 'files/core.txt': 'one', 'files/made/level.txt': 'a', 'files/made/tests.json': 'no tests' });
  const { origin } = await fixtures.run([await new Samples(fixtures).core(quiet, false, "  readonly builds = ['core.txt'];\n")], data), page = new Page(origin, 'sample-core');
  const current = (): string => JSON.parse(readFileSync(join(work, 'state.json'), 'utf8')).current;
  await fixtures.until(() => page.text(), (text) => text.includes('Version 1, shared') && text.includes('Everything is shared'));
  const release = current();
  assert.deepEqual(readdirSync(join(work, 'mirror')), ['core.txt']);

  fixtures.write(work, { 'files/made/level.txt': 'b' });
  await fixtures.until(() => page.text(), (text) => text.includes('Version 2, shared') && text.includes('Everything is shared'));
  assert.equal(current(), release);
  assert.deepEqual(readdirSync(join(work, 'releases')), [release]);

  // They still wait for the others, because a version is always everything.
  fixtures.write(work, { 'files/made/level.txt': 'c', 'files/core.txt': 'broken' });
  await fixtures.until(() => page.text(), (text) => /Not shared yet: these files have not passed all tests/.test(text));
  await page.press('use?id=version-1');
  await fixtures.until(() => page.text(), (text) => text.includes('Version 3, shared'));
  assert.deepEqual([file(work, 'made/level.txt'), current()], ['a', release]);
});

test('states are kept and shared by a person also while builds are paused or nothing is quiet yet', async (t) => {
  const fixtures = new Fixtures(t), data = fixtures.temporaryDir(), work = fixtures.work(data, 'sample-core');
  fixtures.write(work, { 'files/core.txt': 'one' });
  fixtures.write(work, { 'files/tests.json': JSON.stringify([{ name: 'slow', program: 'wait.exe', options: ['-e', 'setTimeout(() => console.log("over"), 1500)'], says: ['over'], seconds: 20 }]) });
  const { origin } = await fixtures.run([await new Samples(fixtures).core(10, true)], data), page = new Page(origin, 'sample-core');
  await fixtures.until(() => page.text(), (text) => text.includes('class="status">Ready<'));
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.match(await page.text(), /Nothing is shared with the team yet/);
  await page.press('share');
  await fixtures.until(() => page.text(), (text) => text.includes('Version 1, shared'), 10);

  // The button also works while something is tested.
  fixtures.write(work, { 'files/core.txt': 'one and a half' });
  await fixtures.until(() => page.text(), (text) => text.includes('Testing, 1 of 1'), 10);
  await page.press('share');
  await fixtures.until(() => page.text(), (text) => text.includes('It is shared as soon as all tests have passed'), 5);
  await fixtures.until(() => page.text(), (text) => text.includes('Version 2, shared'), 10);

  await page.press('pause');
  fixtures.write(work, { 'files/core.txt': 'two' });
  await fixtures.until(() => readdirSync(join(work, 'history/states')), (names) => names.length === 3, 10);
  await page.press('share');
  await fixtures.until(() => page.text(), (text) => /Not shared yet: these files have not passed all tests\. Backed up/.test(text), 10);
});

test('a new PC gets everything, and a colleague takes over what others changed', async (t) => {
  const fixtures = new Fixtures(t), here = fixtures.temporaryDir(), dir = await new Samples(fixtures).core(quiet), ann = fixtures.work(here, 'sample-core');
  fixtures.write(ann, { 'files/core.txt': 'one', 'files/a.md': 'a', 'files/b.md': 'b', 'files/c.md': 'c' });
  const first = await fixtures.run([dir], here, 'ann');
  await fixtures.until(() => new Page(first.origin, 'sample-core').text(), (text) => text.includes('Version 1, shared'));
  await first.close();

  const there = fixtures.otherPc(here), ben = fixtures.work(there, 'sample-core'), second = await fixtures.run([dir], there, 'ben'), bens = new Page(second.origin, 'sample-core');
  await fixtures.until(() => bens.text(), (text) => text.includes('Everything is shared') && text.includes('class="status">Ready<'));
  assert.deepEqual([file(ben, 'core.txt'), file(ben, 'c.md')], ['one', 'c']);
  fixtures.write(ben, { 'files/core.txt': 'two', 'files/b.md': 'bens', 'files/new.md': 'new' });
  rmSync(join(ben, 'files/c.md'));
  await fixtures.until(() => bens.text(), (text) => text.includes('Version 2, shared'));
  assert.match(await bens.text(), /by ben@example\.test/);
  await second.close();

  // Ann has changed something too, and one of the same files.
  fixtures.otherPc(there, here);
  fixtures.write(ann, { 'files/a.md': 'anns', 'files/b.md': 'anns' });
  const third = await fixtures.run([dir], here, 'ann'), anns = new Page(third.origin, 'sample-core');
  const seen = await fixtures.until(() => anns.text(), (text) => text.includes('Not shared yet: version 2 has to be taken over first. Backed up'));
  assert.match(seen, /ben@example\.test has shared version 2\. It changes 4 files: b\.md, c\.md, core\.txt, new\.md/);
  assert.equal(file(ann, 'core.txt'), 'one', 'nothing changes by itself');
  await anns.press('take?number=2');
  assert.deepEqual(['core.txt', 'a.md', 'b.md', 'c.md', 'new.md'].map((name) => file(ann, name)), ['two', 'anns', 'anns', undefined, 'new']);
  assert.equal(readFileSync(join(ann, 'theirs/b.md'), 'utf8'), 'bens');
  await fixtures.until(() => anns.text(), (text) => text.includes('have to be brought together first'));
  fixtures.write(ann, { 'files/b.md': 'both' });
  await anns.press('solved');
  await fixtures.until(() => anns.text(), (text) => text.includes('Version 3, shared') && text.includes('Everything is shared'));
  assert.equal(file(ann, 'b.md'), 'both');
  assert.equal(existsSync(join(ann, 'theirs/b.md')), false);
});

test('a new PC that could not get a file goes on later', async (t) => {
  const fixtures = new Fixtures(t), here = fixtures.temporaryDir(), dir = await new Samples(fixtures).core(quiet), ann = fixtures.work(here, 'sample-core');
  fixtures.write(ann, { 'files/core.txt': 'one', 'files/a.md': 'a' });
  const first = await fixtures.run([dir], here);
  await fixtures.until(() => new Page(first.origin, 'sample-core').text(), (text) => text.includes('Version 1, shared'));
  await first.close();
  const there = fixtures.otherPc(here), work = fixtures.work(there, 'sample-core');
  const lost = readdirSync(join(there, '.shared-files'), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).filter((path) => readFileSync(path, 'utf8') === 'a');
  assert.equal(lost.length, 1);
  for (const path of lost) renameSync(path, `${path}.away`);
  const second = await fixtures.run([dir], there), page = new Page(second.origin, 'sample-core');
  await fixtures.until(() => page.text(), (text) => text.includes('class="bad"') && text.includes('Nothing is shared with the team yet') === false, 20);
  assert.equal(file(work, 'core.txt'), undefined, 'half a version is not put in place');
  for (const path of lost) renameSync(`${path}.away`, path);
  await page.press('share');
  await fixtures.until(() => page.text(), (text) => text.includes('Everything is shared'), 20);
  assert.deepEqual([file(work, 'core.txt'), file(work, 'a.md')], ['one', 'a']);
});

test('after a PC broke, the private backup is offered on another one', async (t) => {
  const fixtures = new Fixtures(t), here = fixtures.temporaryDir(), dir = await new Samples(fixtures).core(quiet), old = fixtures.work(here, 'sample-core');
  fixtures.write(old, { 'files/core.txt': 'one' });
  const first = await fixtures.run([dir], here), page = new Page(first.origin, 'sample-core');
  await fixtures.until(() => page.text(), (text) => text.includes('Version 1, shared'));
  fixtures.write(old, { 'files/core.txt': 'broken, but a day of work' });
  await fixtures.until(() => page.text(), (text) => text.includes('Backed up'));
  await first.close();

  const there = fixtures.otherPc(here), work = fixtures.work(there, 'sample-core'), second = await fixtures.run([dir], there), next = new Page(second.origin, 'sample-core');
  await fixtures.until(() => next.text(), (text) => text.includes('You have a backup from another PC') && text.includes('class="status">Ready<'));
  assert.equal(file(work, 'core.txt'), 'one');
  // What is changed before the person decides does not replace the backup.
  fixtures.write(work, { 'files/core.txt': 'broken here' });
  await fixtures.until(() => next.text(), (text) => /Not shared yet: these files have not passed all tests</.test(text));
  await next.press('backup-use');
  assert.equal(file(work, 'core.txt'), 'broken, but a day of work');
  fixtures.write(work, { 'files/core.txt': 'finished' });
  await fixtures.until(() => next.text(), (text) => text.includes('Version 2, shared') && !text.includes('backup from another PC'));
  assert.deepEqual(readdirSync(there, { recursive: true }).filter((path) => String(path).includes('newest')), []);
});

test('an app shares after the ones that it was made with', async (t) => {
  const fixtures = new Fixtures(t), samples = new Samples(fixtures), data = fixtures.temporaryDir();
  fixtures.write(fixtures.work(data, 'sample-core'), { 'files/core.txt': 'one' });
  fixtures.write(fixtures.work(data, 'sample-tool'), { 'files/tool.mjs': 'console.log("all right")' });
  const { origin } = await fixtures.run([await samples.core(10), await samples.tool()], data), core = new Page(origin, 'sample-core'), tool = new Page(origin, 'sample-tool');
  await Promise.all([core.text(), tool.text()]);
  await fixtures.until(() => tool.text(), (text) => text.includes('Not shared yet: sample-core has not shared yet what this was made with. Backed up'));
  await core.press('share');
  await fixtures.until(() => tool.text(), (text) => text.includes('Version 1, shared'));
  assert.ok(shared(data).length > 0);
});
