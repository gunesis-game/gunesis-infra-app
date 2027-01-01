import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Fixtures } from './fixtures.ts';
import { Page } from './page.ts';
import { Samples } from './samples.ts';

const good = `const said = process.argv[2];
if (said === 'stay') { process.stdin.resume(); process.stdin.on('end', () => process.exit(0)); setInterval(() => {}, 1000); }
else if (said === 'deaf') setInterval(() => {}, 1000);
else console.log('all right');`;
const tests = (...more: object[]): string => JSON.stringify([{ name: 'says it', program: 'tool.exe', options: ['{release}/tool.mjs'], says: ['all right'], seconds: 10 }, ...more]);

const state = (folder: string): any => { try { return JSON.parse(readFileSync(join(folder, 'state.json'), 'utf8')); } catch { return {}; } };
const releases = (folder: string): string[] => existsSync(join(folder, 'releases')) ? readdirSync(join(folder, 'releases')) : [];

test('a change becomes a release, a mistake is refused, and going back builds nothing', async (t) => {
  const fixtures = new Fixtures(t), data = fixtures.temporaryDir(), work = fixtures.work(data, 'sample-core');
  fixtures.write(work, { 'files/core.txt': 'one' });
  const { origin, close } = await fixtures.run([await new Samples(fixtures).core()], data), page = new Page(origin, 'sample-core');
  assert.match(await (await fetch(`${origin}/sample-core/`)).text(), /<title>sample-core<\/title>/);
  const first = (await fixtures.until(() => state(work), ({ current }) => current !== undefined)).current;
  await fixtures.until(() => page.text(), (text) => text.includes('class="status">Ready<'), 5);
  assert.equal(readFileSync(join(work, 'releases', first, 'files/public/core.txt'), 'utf8'), 'one');

  fixtures.write(work, { 'files/core.txt': 'broken' });
  await fixtures.until(() => page.text(), (text) => /Refused\. The build failed/.test(text) && text.includes('core.txt, line 1: error: it is broken'));
  assert.equal(state(work).current, first, 'the last release stays');

  fixtures.write(work, { 'files/core.txt': 'two' });
  const second = (await fixtures.until(() => state(work), ({ current }) => current !== first)).current;
  assert.equal(state(work).refused, undefined);

  const made = JSON.parse(readFileSync(join(work, 'releases', first, 'release.json'), 'utf8')).madeAt;
  fixtures.write(work, { 'files/core.txt': 'one' });
  await fixtures.until(() => state(work), ({ current }) => current === first);
  assert.equal(JSON.parse(readFileSync(join(work, 'releases', first, 'release.json'), 'utf8')).madeAt, made, 'it was not built again');
  assert.deepEqual(releases(work).sort(), [first, second].sort());

  // What changes while the app is closed is noticed at the start.
  await close();
  fixtures.write(work, { 'files/core.txt': 'three' });
  const again = await fixtures.run([await new Samples(fixtures).core()], data);
  await fetch(`${again.origin}/sample-core/`);
  await fixtures.until(() => state(work), ({ current }) => current !== first && current !== second);
});

test('a pause holds builds back', async (t) => {
  const fixtures = new Fixtures(t), data = fixtures.temporaryDir(), work = fixtures.work(data, 'sample-core');
  fixtures.write(work, { 'files/core.txt': 'one' });
  const { origin } = await fixtures.run([await new Samples(fixtures).core()], data), page = new Page(origin, 'sample-core');
  await page.text();
  const { current } = await fixtures.until(() => state(work), (found) => found.current !== undefined);
  assert.equal(await page.press('pause', { 'sec-fetch-site': 'cross-site' }), 403);
  assert.equal(await page.press('pause'), 303);
  fixtures.write(work, { 'files/core.txt': 'two' });
  await fixtures.until(() => page.text(), (text) => text.includes('A change is waiting'));
  assert.equal(state(work).current, current);
  await page.press('resume');
  await fixtures.until(() => state(work), (found) => found.current !== current);
});

test('a new repo runs, and builds nothing', async (t) => {
  const fixtures = new Fixtures(t), data = fixtures.temporaryDir();
  const { origin } = await fixtures.run([await fixtures.configure(fixtures.repo())], data);
  assert.match(await fixtures.until(() => new Page(origin, '').text(), (text) => text.includes('Ready')), /All apps/);
  assert.deepEqual(releases(fixtures.work(data, 'sample')), []);
});

test('a new core reaches the app that uses it', async (t) => {
  const fixtures = new Fixtures(t), samples = new Samples(fixtures), data = fixtures.temporaryDir();
  const core = fixtures.work(data, 'sample-core'), tool = fixtures.work(data, 'sample-tool');
  fixtures.write(core, { 'files/core.txt': 'one' });
  fixtures.write(tool, { 'files/tool.mjs': good, 'files/tests.json': tests() });
  const dirs = [await samples.core(), await samples.tool()];

  // The core is not open yet.
  const alone = await fixtures.run([dirs[1]!], data);
  await fixtures.until(() => new Page(alone.origin, 'sample-tool').text(), (text) => text.includes('Waiting for sample-core, which is not open'));
  await alone.close();

  const { origin } = await fixtures.run(dirs, data), page = new Page(origin, 'sample-tool');
  await Promise.all([page.text(), new Page(origin, 'sample-core').text()]);
  const first = (await fixtures.until(() => state(tool), ({ current }) => current !== undefined)).current;
  const record = JSON.parse(readFileSync(join(tool, 'releases', first, 'release.json'), 'utf8'));
  assert.deepEqual(record.from, { 'sample-core': state(core).current });
  assert.deepEqual(readdirSync(join(tool, 'used/sample-core/releases', state(core).current, 'files')), ['public'], 'it only gets what is given');

  fixtures.write(core, { 'files/core.txt': 'two' });
  const second = (await fixtures.until(() => state(tool), ({ current }) => current !== first)).current;
  assert.equal(readFileSync(join(tool, 'releases', second, 'files/tool.txt'), 'utf8'), 'two');
  assert.match(await page.text(), /href="http:[^"]*\/sample-core\/"/);

  await page.press('do?name=ask');
  assert.doesNotMatch(await page.text(), /did not work/);
});

test('an app that builds nothing hears of each new release, and talks with its program', async (t) => {
  const fixtures = new Fixtures(t), samples = new Samples(fixtures), data = fixtures.temporaryDir(), core = fixtures.work(data, 'sample-core');
  fixtures.write(core, { 'files/core.txt': 'one' });
  const dirs = [await samples.core(), await samples.reader()];
  const alone = await fixtures.run([dirs[1]!], data);
  await fixtures.until(() => new Page(alone.origin, 'sample-reader').text(), (text) => text.includes('Waiting for sample-core, which is not open'));
  await alone.close();

  const { origin, close } = await fixtures.run(dirs, data), page = new Page(origin, 'sample-reader');
  await Promise.all([page.text(), new Page(origin, 'sample-core').text()]);
  const heard = async (text: string) => { await fixtures.until(() => page.text(), (found) => found.includes(text.replaceAll('"', '&quot;')) && found.includes('class="status">Ready<')); };
  await heard('heard "one\\n"');
  // Its own files change nothing about what it uses.
  fixtures.write(fixtures.work(data, 'sample-reader'), { 'files/own.txt': 'mine' });
  fixtures.write(core, { 'files/core.txt': 'two' });
  await heard('heard "one\\ntwo\\n"');
  fixtures.write(core, { 'files/core.txt': 'unreadable' });
  await fixtures.until(() => page.text(), (text) => text.includes('Something went wrong: nobody can read this'));
  assert.deepEqual(releases(fixtures.work(data, 'sample-reader')), []);
  await close();

  // What is here is used at the next start, also when the other app is not open.
  fixtures.write(core, { 'files/core.txt': 'three' });
  const again = await fixtures.run([dirs[1]!], data), other = new Page(again.origin, 'sample-reader');
  await fixtures.until(() => other.text(), (text) => text.includes('nobody can read this'));
});

test('files go from one app to another, and only what has changed', async (t) => {
  const fixtures = new Fixtures(t), samples = new Samples(fixtures), data = fixtures.temporaryDir();
  const giver = fixtures.work(data, 'sample-giver'), taker = fixtures.work(data, 'sample-taker'), folder = join(taker, 'files/from-giver');
  const inside = () => Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => [one.name, readFileSync(join(one.parentPath, one.name), 'utf8')]).sort());
  const dirs = [await samples.giver(), await samples.taker()];
  fixtures.write(giver, { 'files/One thing.txt': 'one', 'files/below/two.txt': 'two' });
  fixtures.write(taker, { 'files/own.txt': 'own', 'files/from-giver/old.txt': 'old' });

  // The other one is not open yet. It asks by itself when it starts.
  const { origin } = await fixtures.run(dirs, data), from = new Page(origin, 'sample-giver'), to = new Page(origin, 'sample-taker');
  await fixtures.until(() => from.text(), (text) => text.includes('<p>nobody</p>'));
  await fixtures.until(() => to.text(), (text) => text.includes('took One thing.txt and below/two.txt') && text.includes('class="status">Ready<'));
  assert.deepEqual(inside(), { 'One thing.txt': 'one', 'two.txt': 'two' });
  const before = releases(taker);
  assert.equal(before.length, 1);

  fixtures.write(giver, { 'files/below/two.txt': 'three' });
  await fixtures.until(() => to.text(), (text) => text.includes('<p>took below/two.txt</p>'));
  await fixtures.until(() => from.text(), (text) => text.includes('<p>the taker</p>'));
  rmSync(join(giver, 'files/One thing.txt'));
  await fixtures.until(() => inside(), (files) => Object.keys(files).length === 1);
  assert.deepEqual(inside(), { 'two.txt': 'three' });

  // It was not a change of the app's own files.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.match(await to.text(), /<p>changed 1</);
  assert.deepEqual(releases(taker), before);
  fixtures.write(taker, { 'files/own.txt': 'mine' });
  await fixtures.until(() => to.text(), (text) => text.includes('<p>changed 2<'));

  fixtures.write(giver, { 'files/bad.txt': '' });
  await fixtures.until(() => from.text(), (text) => text.includes('What changed could not be used: this must not be given'));
});

test('a build waits until the releases that it uses were made from the same ones', async (t) => {
  const fixtures = new Fixtures(t), samples = new Samples(fixtures), data = fixtures.temporaryDir();
  const core = fixtures.work(data, 'sample-core'), tool = fixtures.work(data, 'sample-tool'), last = fixtures.work(data, 'sample-last');
  fixtures.write(core, { 'files/core.txt': 'one' });
  for (const work of [tool, last]) fixtures.write(work, { 'files/tool.mjs': good });
  const dirs = [await samples.core(), await samples.tool(), await samples.tool('sample-last', '', `['sample-core', 'sample-tool']`)] as const;
  const all = await fixtures.run([...dirs], data);
  for (const name of ['sample-last', 'sample-tool', 'sample-core']) await new Page(all.origin, name).text();
  const first = (await fixtures.until(() => state(last), ({ current }) => current !== undefined)).current;
  await all.close();

  // The app in the middle is closed when the core changes.
  fixtures.write(core, { 'files/core.txt': 'two' });
  const some = await fixtures.run([dirs[0], dirs[2]], data);
  for (const name of ['sample-last', 'sample-core']) await new Page(some.origin, name).text();
  await fixtures.until(() => new Page(some.origin, 'sample-last').text(), (text) => text.includes('A new sample-core is ready. Waiting for sample-tool, which is not open'));
  assert.equal(state(last).current, first);
  await some.close();

  const again = await fixtures.run([...dirs], data);
  for (const name of ['sample-last', 'sample-core', 'sample-tool']) await new Page(again.origin, name).text();
  await fixtures.until(() => state(last), ({ current }) => current !== first);
  const { from } = JSON.parse(readFileSync(join(last, 'releases', state(last).current, 'release.json'), 'utf8'));
  assert.deepEqual(from, { 'sample-core': state(core).current, 'sample-tool': state(tool).current });
});

test('a failed test refuses, and a failed longer test only marks the release', async (t) => {
  const fixtures = new Fixtures(t), samples = new Samples(fixtures), data = fixtures.temporaryDir(), tool = fixtures.work(data, 'sample-tool');
  fixtures.write(fixtures.work(data, 'sample-core'), { 'files/core.txt': 'one' });
  fixtures.write(tool, { 'files/tool.mjs': good, 'files/part/tests.json': tests({ name: 'long one', program: 'tool.exe', options: ['{release}/tool.mjs'], says: ['something else'], seconds: 10, long: true }) });
  const { origin } = await fixtures.run([await samples.core(), await samples.tool()], data), page = new Page(origin, 'sample-tool');
  await Promise.all([page.text(), new Page(origin, 'sample-core').text()]);
  const text = await fixtures.until(() => page.text(), (found) => found.includes('This release is not for others') && found.includes('class="status">Ready<'));
  assert.match(text, /long one: it did not say &quot;something else&quot;/);
  const { current } = state(tool);

  for (const [script, why] of [['console.log("no")', 'it did not say &quot;all right&quot;'], ['process.exit(3)', 'it ended with 3']] as const) {
    fixtures.write(tool, { 'files/tool.mjs': script });
    await fixtures.until(() => page.text(), (found) => found.includes('The test &quot;says it&quot; failed') && found.includes(why));
    assert.equal(state(tool).current, current);
  }
  fixtures.write(tool, { 'files/tool.mjs': good, 'files/part/tests.json': '[{ "name": "no program" }]' });
  await fixtures.until(() => page.text(), (found) => found.includes('is not described correctly'));
  assert.deepEqual(releases(tool), [current]);
  await fixtures.until(() => readdirSync(join(tool, 'candidates')), (left) => left.length === 0, 5);
});

test('tests get what they need from another app, and wait until it is there', async (t) => {
  const fixtures = new Fixtures(t), samples = new Samples(fixtures), data = fixtures.temporaryDir(), tool = fixtures.work(data, 'sample-tool');
  fixtures.write(fixtures.work(data, 'sample-core'), { 'files/core.txt': 'one' });
  fixtures.write(tool, {
    'files/away': '', 'files/tool.mjs': 'console.log("got", ...process.argv.slice(2))',
    'files/tests.json': JSON.stringify([false, true].map((long) => ({ name: `asks ${long}`, program: 'tool.exe', options: ['{release}/tool.mjs', 'at={doubled}'], says: ['got at=42'], seconds: 10, long }))),
  });
  const prepare = `
  async prepareTests(place: AppPlace): Promise<Record<string, string>> {
    if ((await readdir(place.files)).includes('away')) throw new Error('nobody is there');
    return { doubled: String(await place.query('sample-core', 'double', 21)) };
  }
`;
  const { origin } = await fixtures.run([await samples.core(), await samples.tool('sample-tool', prepare)], data), page = new Page(origin, 'sample-tool');
  await Promise.all([page.text(), new Page(origin, 'sample-core').text()]);
  await fixtures.until(() => page.text(), (text) => text.includes('The tests have to wait: nobody is there'));
  assert.deepEqual([state(tool).refused, state(tool).current], [undefined, undefined]);
  rmSync(join(tool, 'files/away'));
  const { current, long } = await fixtures.until(() => state(tool), (found) => Object.keys(found.long ?? {}).length > 0);
  assert.equal(long[current][0].ok, true);
});

test('programs are asked to finish, and none is left', async (t) => {
  const fixtures = new Fixtures(t), samples = new Samples(fixtures), data = fixtures.temporaryDir(), tool = fixtures.work(data, 'sample-tool');
  fixtures.write(fixtures.work(data, 'sample-core'), { 'files/core.txt': 'one' });
  fixtures.write(tool, { 'files/tool.mjs': good, 'files/tests.json': tests() });
  const { origin, close } = await fixtures.run([await samples.core(), await samples.tool()], data), page = new Page(origin, 'sample-tool');
  await Promise.all([page.text(), new Page(origin, 'sample-core').text()]);
  const { current } = await fixtures.until(() => state(tool), (found) => found.current !== undefined);

  await page.press('do?name=stay');
  const id = /end\?id=(\d+)/.exec(await fixtures.until(() => page.text(), (text) => text.includes('Running programs')))![1];
  await page.press(`end?id=${id}`);
  await fixtures.until(() => page.text(), (text) => !text.includes('Running programs'), 5);

  // This one does not listen, so it is ended by force when the app stops.
  await page.press('do?name=deaf');
  await fixtures.until(() => page.text(), (text) => text.includes('Running programs'));
  const began = Date.now();
  await close();
  const took = Date.now() - began;
  assert.ok(took > 3000 && took < 7900, `it took ${took} ms`);
  // Windows does not let anybody remove a program that still runs.
  rmSync(join(tool, 'releases', current, 'files/tool.exe'));
});

test('what was refused is tried once more at the next start', async (t) => {
  const fixtures = new Fixtures(t), data = fixtures.temporaryDir(), work = fixtures.work(data, 'sample-core'), dirs = [await new Samples(fixtures).core()];
  // Such as a PC that is shut down: the files are good, but the build fails.
  fixtures.write(work, { 'files/core.txt': 'one', 'build/outside': '' });
  const first = await fixtures.run(dirs, data);
  await new Page(first.origin, 'sample-core').text();
  const { refused } = await fixtures.until(() => state(work), (found) => found.refused !== undefined);
  assert.match(refused.why, /ended from outside/);
  await first.close();

  rmSync(join(work, 'build/outside'));
  const again = await fixtures.run(dirs, data);
  await new Page(again.origin, 'sample-core').text();
  const { current, refused: left } = await fixtures.until(() => state(work), (found) => found.current !== undefined);
  assert.equal(current, refused.number, 'made from the same files');
  assert.equal(left, undefined);
});

test('an app that stops during a build ends it, and builds again at the next start', async (t) => {
  const fixtures = new Fixtures(t), samples = new Samples(fixtures), data = fixtures.temporaryDir(), tool = fixtures.work(data, 'sample-tool');
  fixtures.write(fixtures.work(data, 'sample-core'), { 'files/core.txt': 'one' });
  fixtures.write(tool, { 'files/tool.mjs': good, 'files/tests.json': JSON.stringify([{ name: 'slow', program: 'tool.exe', options: ['{release}/tool.mjs', 'stay'], seconds: 60 }]) });
  const dirs = [await samples.core(), await samples.tool()], first = await fixtures.run(dirs, data);
  await Promise.all(['sample-core', 'sample-tool'].map((name) => new Page(first.origin, name).text()));
  await fixtures.until(() => new Page(first.origin, 'sample-tool').text(), (text) => text.includes('Testing, 1 of 1'));
  const began = Date.now();
  await first.close();
  assert.ok(Date.now() - began < 3000, 'the test that ran was asked to finish');
  assert.equal(state(tool).current, undefined);
  assert.equal(state(tool).refused, undefined, 'a stop says nothing about the files');

  fixtures.write(tool, { 'files/tests.json': tests() });
  const again = await fixtures.run(dirs, data);
  await Promise.all(['sample-core', 'sample-tool'].map((name) => new Page(again.origin, name).text()));
  await fixtures.until(() => state(tool), ({ current }) => current !== undefined);
});
