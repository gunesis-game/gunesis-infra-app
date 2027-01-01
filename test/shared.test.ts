import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FileMirror } from '../src/shared/file-mirror.ts';
import { FileSelection } from '../src/shared/file-selection.ts';
import { FileTree } from '../src/shared/file-tree.ts';
import { JsonFile } from '../src/shared/json-file.ts';
import { PackageFolders } from '../src/shared/package-folders.ts';
import { ProjectContexts } from '../src/shared/project-contexts.ts';
import { ProjectMessages } from '../src/shared/project-messages.ts';
import { RepeatedWork } from '../src/shared/repeated-work.ts';
import { Fixtures } from './fixtures.ts';

const from = (user: string): any => ({ identity: { user, email: `${user}@example.test` } });

test('only the user at this PC counts, also while the page is opened for the first time', async (t) => {
  const file = join(new Fixtures(t).temporaryDir(), 'user'), contexts = new ProjectContexts(file);
  assert.equal(await contexts.accepts(from('ann')), false, 'nobody has opened the page yet');
  const early = contexts.accepts(from('ann'));
  await contexts.opened(from('ann'));
  await early;
  assert.equal(await contexts.accepts(from('ann')), true);
  assert.equal(await contexts.accepts(from('ben')), false);
  assert.equal(await new ProjectContexts(file).accepts(from('ann')), true, 'also after a restart');
});

test('messages of others, and with another form, are not acted on', async (t) => {
  const contexts = new ProjectContexts(join(new Fixtures(t).temporaryDir(), 'user'));
  await contexts.opened(from('ann'));
  let state: unknown;
  const messages = new ProjectMessages('one', { consume: async () => state === undefined ? undefined : JSON.stringify(state) }, { produce: async () => undefined }, contexts);
  assert.equal(await messages.receive(from('ann')), undefined);
  state = { form: 1, from: 'two', to: 'three', kind: 'release' };
  await assert.rejects(messages.receive(from('ann')), /not for this app/);
  // What the app says to all, it hears too. That is no error, also not from the same app of somebody else.
  state = { form: 1, from: 'one', kind: 'state' };
  assert.equal((await messages.receive(from('ben')))?.from, 'one');
  state = { form: 1, from: 'one', kind: 'command' };
  await assert.rejects(messages.receive(from('ben')), /not for this app/);
  state = { form: 1, from: 'two', kind: 'state' };
  await assert.rejects(messages.receive(from('ben')), /not from the user/);
  assert.equal(messages.understands((await messages.receive(from('ann')))!), true);
  state = { form: 2, from: 'two', kind: 'state' };
  assert.equal(messages.understands((await messages.receive(from('ann')))!), false);
  assert.match(messages.misunderstandings()[0]!, /^one has to be updated/);
});

test('the copy of the files only gets what changed, and leaves out what a program writes', async (t) => {
  const fixtures = new Fixtures(t), dir = fixtures.temporaryDir(), tree = new FileTree();
  const mirror = new FileMirror(tree, join(dir, 'files'), join(dir, 'mirror'), ['.cache'], new FileSelection(undefined), new JsonFile(join(dir, 'mirror.json'), { files: {} }));
  fixtures.write(dir, { 'files/a.txt': 'a', 'files/deep/b.txt': 'b', 'files/deep/.cache/x': 'x' });
  const first = await mirror.update();
  assert.deepEqual(first.map(({ path }) => path), ['a.txt', 'deep/b.txt']);
  // Only a copy that is not made again keeps this.
  writeFileSync(join(dir, 'mirror/a.txt'), 'mark');
  fixtures.write(dir, { 'files/deep/b.txt': 'bb', 'files/c.txt': 'c' });
  const second = await mirror.update();
  assert.equal(readFileSync(join(dir, 'mirror/a.txt'), 'utf8'), 'mark');
  assert.equal(readFileSync(join(dir, 'mirror/deep/b.txt'), 'utf8'), 'bb');
  assert.equal(second[0]!.hash, first[0]!.hash);
  await tree.remove(join(dir, 'files/deep'));
  writeFileSync(join(dir, 'files/deep'), 'now a file');
  assert.deepEqual((await mirror.update()).map(({ path }) => path), ['a.txt', 'c.txt', 'deep']);
  assert.equal(readFileSync(join(dir, 'mirror/deep'), 'utf8'), 'now a file');
  // If an app chooses less than before, the rest goes.
  const fewer = new FileMirror(tree, join(dir, 'files'), join(dir, 'mirror'), [], new FileSelection(['code/', 'a.txt']), new JsonFile(join(dir, 'mirror.json'), { files: {} }));
  fixtures.write(dir, { 'files/code/d.txt': 'd', 'files/code.txt': 'e', 'files/more/a.txt': 'f' });
  assert.deepEqual((await fewer.update()).map(({ path }) => path), ['a.txt', 'code/d.txt']);
  assert.deepEqual(await tree.list(join(dir, 'mirror')), ['a.txt', 'code/d.txt']);
});

test('two changes at the same instant are both noticed', async (t) => {
  const fixtures = new Fixtures(t), dir = fixtures.temporaryDir(), tree = new FileTree();
  for (let round = 0; round < 200; round++) {
    const text = String(1000 + round);
    writeFileSync(join(dir, 'a.txt'), text);
    const [file] = await tree.describe(dir);
    assert.equal(file!.hash, await tree.hash(join(dir, 'a.txt')), text);
  }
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

test('packages that come in pieces are put together, once', async (t) => {
  const fixtures = new Fixtures(t), dir = fixtures.temporaryDir();
  const dependencies = { '@x/big': '1.0.0', '@x/other': '1.0.0' };
  fixtures.write(dir, {
    'package.json': JSON.stringify({ name: '@x/app', version: '0.0.1', dependencies }),
    'node_modules/@x/other/package.json': '{}', 'node_modules/@x/big/package.json': JSON.stringify({ dependencies: { '@x/big-1': '1.0.0', '@x/big-2': '1.0.0', '@x/big-help': '1.0.0' } }),
    // Where only the package itself finds them, as with pnpm.
    ...Object.fromEntries([1, 2].map((number) => [`node_modules/@x/big/node_modules/@x/big-${number}/package.json`, '{}'])),
    'node_modules/@x/big/node_modules/@x/big-1/src/lib/file.bin.part1of2': 'one,', 'node_modules/@x/big/node_modules/@x/big-1/src/a.txt': 'a',
    'node_modules/@x/big/node_modules/@x/big-2/src/lib/file.bin.part2of2': 'two', 'node_modules/@x/other/src/c.txt': 'c',
  });
  // Left by an earlier version: one tool under a longer name.
  fixtures.write(dir, { 'packages/x-big/a.txt': 'old', 'packages.json': JSON.stringify({ 'x-big': 'old' }) });
  const packages = new PackageFolders(join(dir, 'package.json'), join(dir, 'packages'), new FileTree(), new JsonFile(join(dir, 'packages.json'), {}));
  // Two can ask at the same moment.
  const [folder, same] = await Promise.all([packages.joined('@x/big'), packages.joined('@x/big')]);
  assert.equal(same, folder);
  assert.equal(readFileSync(join(folder, 'lib/file.bin'), 'utf8'), 'one,two');
  assert.deepEqual(await new FileTree().list(folder), ['a.txt', 'lib/file.bin']);
  assert.deepEqual([folder, readdirSync(join(dir, 'packages')), Object.keys(JSON.parse(fixtures.read(dir, 'packages.json')))], [join(dir, 'packages/big'), ['big'], ['big']]);
  writeFileSync(join(folder, 'mark'), '');
  assert.equal(await packages.joined('@x/big'), folder);
  assert.ok(existsSync(join(folder, 'mark')));
  await assert.rejects(packages.joined('@x/none'), /not in the dependencies/);
  await assert.rejects(packages.joined('@x/other'), /does not come in pieces/);
});

test('an app that stops does not wait for others that are not there', async () => {
  const sent: string[] = [], channel = { produce: (_context: unknown, text: string) => { sent.push(text); return new Promise<never>(() => {}); } };
  const messages = new ProjectMessages('sample', {} as any, channel as any, {} as any), began = Date.now();
  await messages.tellLast({} as any, 'closed');
  assert.ok(Date.now() - began < 1500);
  assert.match(sent[0]!, /"closed"/);
});
