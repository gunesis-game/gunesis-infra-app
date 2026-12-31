import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FileTree } from '../src/shared/file-tree.ts';
import { JsonFile } from '../src/shared/json-file.ts';
import { PackageFolders } from '../src/shared/package-folders.ts';
import { ProgramRunner } from '../src/tools/program-runner.ts';
import { ToolChecker } from '../src/tools/tool-checker.ts';
import { ToolDownloader } from '../src/tools/tool-downloader.ts';
import { ToolMaker } from '../src/tools/tool-maker.ts';
import { ToolPacker } from '../src/tools/tool-packer.ts';
import { ToolPublisher } from '../src/tools/tool-publisher.ts';
import type { ToolRecipe } from '../src/tools/tool-recipe.ts';
import { ToolSplitter } from '../src/tools/tool-splitter.ts';
import { ToolUnpacker } from '../src/tools/tool-unpacker.ts';
import { Fixtures } from './fixtures.ts';

const windows = process.env.SystemRoot!, tar = join(windows, 'System32/tar.exe');

/** A small program of Windows stands for the tool, with a file that is too large for one package. */
async function sample(fixtures: Fixtures, change: Partial<ToolRecipe> = {}) {
  const dir = fixtures.temporaryDir(), source = join(dir, 'source'), tree = new FileTree(), runner = new ProgramRunner(process.env.npm_execpath);
  mkdirSync(join(source, 'root/bin'), { recursive: true });
  cpSync(join(windows, 'System32/where.exe'), join(source, 'root/bin/tool.exe'));
  fixtures.write(source, { 'root/share/man/page.txt': 'nobody needs this', 'root/LICENSE': 'free', 'outside.txt': 'not taken' });
  writeFileSync(join(source, 'root/large.bin'), randomBytes(250_000));
  await runner.run(tar, ['-cf', join(dir, 'tool.tar'), '-C', source, '.'], dir);
  const archive = readFileSync(join(dir, 'tool.tar'));
  const recipe: ToolRecipe = {
    title: 'A sample', version: '1.2.3-1', license: 'MIT', homepage: 'https://example.com',
    downloads: [{ url: URL.createObjectURL(new Blob([archive])), sha256: createHash('sha256').update(archive).digest('hex'), take: 'root/', into: 'inner/' }],
    leaveOut: ['^inner/share/man/'], adds: { 'inner/NOTICE': 'added' }, paths: ['inner/bin'], samples: { 'here.txt': '' },
    checks: [{ program: '{tool}/inner/bin/tool.exe', options: ['/r', '{scratch}', 'here.txt'], says: 'here.txt' }], sources: [], ...change,
  };
  const folder = join(dir, 'made'), work = join(folder, 'check'), limit = 100_000;
  const maker = new ToolMaker(
    'sample', recipe, folder, tree, new ToolDownloader(tree, join(dir, 'downloads')), new ToolUnpacker(tree, runner, tar), new ToolSplitter(tree, limit * 0.93),
    new ToolPacker(tree, runner, 'https://github.com/example/example', limit),
    new ToolChecker(tree, runner, new PackageFolders(join(work, 'package.json'), work, tree, new JsonFile(join(work, 'joined.json'), {})), tar, windows),
    new ToolPublisher(runner, dir, 'main'), new JsonFile(join(folder, 'made.json'), { names: [], hashes: [] }),
  );
  return { maker, folder, work };
}

test('a tool becomes packages below the limit, which an app can put together again', async (t) => {
  const { maker, folder, work } = await sample(new Fixtures(t));
  await maker.make();
  assert.ok(readdirSync(join(folder, 'packages')).length >= 4);
  assert.deepEqual(await new FileTree().list(join(work, 'gunesis-game-sample')), ['inner/LICENSE', 'inner/NOTICE', 'inner/bin/tool.exe', 'inner/large.bin']);
  assert.ok(existsSync(join(folder, 'made.json')));

  // What was changed after the checks is not published.
  writeFileSync(join(folder, 'packages', readdirSync(join(folder, 'packages'))[0]), 'changed');
  await assert.rejects(maker.publish(), /not made and checked/);
});

test('the checks can use another tool, which was installed with this package', async (t) => {
  const fixtures = new Fixtures(t);
  const { maker, folder } = await sample(fixtures, { with: ['other'], paths: ['{other}/bin'], checks: [{ program: '{other}/bin/where.exe', options: ['where.exe'], says: 'other' }, { program: '{other}/bin/where.exe', options: ['/r', '{tool}', 'LICENSE'], says: 'LICENSE' }] });
  const modules = join(folder, '../node_modules/@gunesis-game');
  fixtures.write(modules, {
    'other/package.json': JSON.stringify({ name: '@gunesis-game/other', dependencies: { '@gunesis-game/other-1': '1.0.0' } }),
    'other-1/package.json': JSON.stringify({ name: '@gunesis-game/other-1' }), 'other-1/src/NOTICE': '',
  });
  mkdirSync(join(modules, 'other-1/src/bin'));
  cpSync(join(windows, 'System32/where.exe'), join(modules, 'other-1/src/bin/where.exe'));
  await maker.make();
});

test('a download that is not the expected file is refused', async (t) => {
  const { maker, folder } = await sample(new Fixtures(t), { sources: [{ url: 'data:text/plain,other', sha256: '0'.repeat(64) }] });
  await assert.rejects(maker.make(), /is not the file that the recipe means/);
  assert.ok(!existsSync(join(folder, 'made.json')));
  await assert.rejects(maker.publish(), /not made and checked/);
});

test('a tool that does not work is not published', async (t) => {
  const { maker } = await sample(new Fixtures(t), { checks: [{ program: '{tool}/inner/bin/tool.exe', options: ['/?'], says: 'something else' }] });
  await assert.rejects(maker.make(), /did not say "something else"/);
  await assert.rejects(maker.publish(), /not made and checked/);
});

test('pieces that were made at different times are not mixed', async (t) => {
  const dir = new Fixtures(t).temporaryDir(), published: string[] = [];
  for (const name of ['sample-1', 'sample']) writeFileSync(join(dir, `gunesis-game-${name}-1.0.0-1.tgz`), name);
  const known: Record<string, string> = { '@gunesis-game/sample-1@1.0.0-1': `sha512-${createHash('sha512').update('sample-1').digest('base64')}` };
  const runner = { pnpm: async ([task, what]: string[]) => task === 'view' ? known[what!] ?? '' : (published.push(what!), '') } as unknown as ProgramRunner;
  const publish = () => new ToolPublisher(runner, dir, 'main').publish('sample', { version: '1.0.0-1' } as ToolRecipe, [], dir, ['@gunesis-game/sample-1', '@gunesis-game/sample']);
  await publish();
  assert.deepEqual(published, [join(dir, 'gunesis-game-sample-1.0.0-1.tgz')]);
  known['@gunesis-game/sample-1@1.0.0-1'] = 'sha512-other';
  await assert.rejects(publish(), /with other files/);
  assert.equal(published.length, 1);
});
