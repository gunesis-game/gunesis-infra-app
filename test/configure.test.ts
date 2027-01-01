import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { check, wiring } from '../pnpmfile.ts';
import { Fixtures } from './fixtures.ts';

test('an empty repo becomes a complete app in one step', async (t) => {
  const fixtures = new Fixtures(t), dir = await fixtures.configure(fixtures.repo());
  assert.deepEqual(check(dir), []);
  const { app, channel, folders, childProcesses } = wiring(dir);
  assert.equal(app.file, 'src/gunesis/app.ts');
  assert.deepEqual(channel, { kind: 'group', name: 'gunesis' });
  assert.deepEqual(folders.map(({ name }: { name: string }) => name), ['Work']);
  assert.equal(childProcesses.programs.length, 2);
  const manifest = JSON.parse(fixtures.read(dir, 'package.json'));
  assert.equal(manifest.cfInfra.pathUrl, 'https://app.invalid/');
  assert.ok(manifest.scripts.test && manifest.scripts.try);
  for (const name of ['AGENTS.md', '.gitignore', '.github/workflows/test.yml', 'test/app.test.ts']) assert.ok(existsSync(join(dir, name)), name);
});

test('doing it again changes nothing, and keeps what the author wrote', async (t) => {
  const fixtures = new Fixtures(t), dir = await fixtures.configure(fixtures.repo());
  fixtures.write(dir, { 'src/own-app.ts': `import type { ProjectApp } from '../config/gunesis/project-app.ts';\n\nexport class Other implements ProjectApp {}\n` });
  rmSync(join(dir, 'test'), { recursive: true });
  await fixtures.configure(dir);
  assert.match(fixtures.read(dir, 'src/own-app.ts'), /class Other/);
  assert.match(fixtures.read(dir, 'src/gunesis/app.ts'), /new Other\(\)/);
  assert.equal(existsSync(join(dir, 'test')), false);
  const before = fixtures.read(dir, 'package.json') + fixtures.read(dir, 'config/gunesis.json');
  await fixtures.configure(dir);
  assert.equal(fixtures.read(dir, 'package.json') + fixtures.read(dir, 'config/gunesis.json'), before);
});

test('each app gets its tools in its dependencies, in the version for all apps', async (t) => {
  const fixtures = new Fixtures(t), { versions, apps } = JSON.parse(fixtures.read(fixtures.packageDir, 'template/tools.json'));
  const set = async (name: string, more: object = {}) => {
    const dir = fixtures.repo(name, { 'package.json': JSON.stringify({ name: `@gunesis-game/${name}`, version: '0.0.1', ...more }) });
    return JSON.parse(fixtures.read(await fixtures.configure(dir), 'package.json'));
  };
  const gcc = '@gunesis-game/gcc', godot = '@gunesis-game/godot', python = '@gunesis-game/python';
  assert.deepEqual((await set('gunesis-godot')).dependencies, { [gcc]: versions[gcc], [godot]: versions[godot], [python]: versions[python] });
  assert.deepEqual((await set('gunesis-blender')).dependencies, { '@gunesis-game/blender': versions['@gunesis-game/blender'] });
  assert.equal((await set('another')).dependencies, undefined);
  // What was set by hand is put right, and what is the author's own stays.
  const { dependencies, devDependencies } = await set('gunesis-core', { dependencies: { other: '1.0.0', [gcc]: '^1.0.0', [`${gcc}-1`]: '1.0.0', [python]: '1.0.0', [`${gcc}-help`]: '1.0.0' }, devDependencies: { [gcc]: '1.0.0' } });
  assert.deepEqual(dependencies, { [gcc]: versions[gcc], [`${gcc}-help`]: '1.0.0', other: '1.0.0' });
  assert.equal(devDependencies, undefined);
  for (const tools of Object.values<string[]>(apps)) for (const tool of tools) assert.match(versions[tool], /^\d+\.\d+\.\d+-\d+$/);
});

test('programs of tools are named where the tools are', async (t) => {
  const fixtures = new Fixtures(t), start = fixtures.read(fixtures.packageDir, 'template/start/src/programs.ts');
  const dir = await fixtures.configure(fixtures.repo('gunesis-core', { 'package.json': JSON.stringify({ name: '@gunesis-game/gunesis-core', version: '0.0.1' }) }));
  const name = (folder: string) => fixtures.write(dir, { 'src/programs.ts': start.replace('ChildProcesses<', `ChildProcesses<\n  | 'folder:Work/packages/${folder}/ucrt64/bin/g++.exe'`) });
  name('gcc');
  await fixtures.configure(dir);
  // An earlier version had longer names, and the launcher would end what is there.
  name('gunesis-game-gcc');
  await assert.rejects(fixtures.configure(dir), /names programs in "folder:Work\/packages\/gunesis-game-gcc\/", but no tool of this app is there\. They are in: gcc/);
  name('python');
  await assert.rejects(fixtures.configure(dir), /packages\/python/);
});

test('the class can have another name and place', async (t) => {
  const fixtures = new Fixtures(t);
  const dir = await fixtures.configure(fixtures.repo('sample', { 'src/deep/thing.ts': `import type { ProjectApp } from '../../config/gunesis/project-app.ts';\n/** export class Not implements ProjectApp {} */\nexport class Thing implements ProjectApp {}\n`, 'src/programs.ts': fixtures.read(fixtures.packageDir, 'template/start/src/programs.ts') }));
  assert.deepEqual(check(dir), []);
  assert.match(fixtures.read(dir, 'src/gunesis/app.ts'), /import \{ Thing \} from '\.\.\/deep\/thing\.ts'/);
  assert.equal(existsSync(join(dir, 'src/own-app.ts')), false);
});

for (const [what, files, message] of [
  ['a changed shared file', { 'config/gunesis/project-pipeline.ts': '// mine' }, /project-pipeline\.ts was changed/],
  ['a changed workflow', { '.github/workflows/publish.yml': 'name: mine' }, /publish\.yml was changed/],
  ['a changed contract of cf-infra-app', { 'config/bootstrap.ts': '// mine' }, /bootstrap\.ts was changed/],
  ['a second class', { 'src/second.ts': 'export class Second implements ProjectApp {}' }, /only one class/],
  ['no class', { 'src/own-app.ts': 'export class OwnApp {}' }, /no class in src/],
  ['C++ code', { 'native/core.cpp': '' }, /core\.cpp is C\+\+ code/],
  ['a Blender file', { 'level.blend': '' }, /level\.blend is a Blender file/],
  ['a texture', { 'docs/wall.PNG': '' }, /wall\.PNG is a texture/],
  ['a key', { 'content.key': '' }, /content\.key is a key/],
  ['a loose dependency', { 'package.json': JSON.stringify({ name: 'sample', version: '0.0.1', dependencies: { a: '^1.0.0' } }) }, /"a" in dependencies must have a fixed version/],
] as const) {
  test(`refuses ${what}`, async (t) => {
    const fixtures = new Fixtures(t), dir = await fixtures.configure(fixtures.repo());
    fixtures.write(dir, files);
    await assert.rejects(fixtures.configure(dir), message);
    for (const [name, text] of Object.entries(files)) assert.equal(fixtures.read(dir, name), text, 'nothing of the author is lost');
  });
}

test('restores a shared file that was deleted', async (t) => {
  const fixtures = new Fixtures(t), dir = await fixtures.configure(fixtures.repo());
  rmSync(join(dir, 'config/gunesis/project-app.ts'));
  await fixtures.configure(dir);
  assert.ok(existsSync(join(dir, 'config/gunesis/project-app.ts')));
});

test('a newer version replaces the shared code, and leaves what the app adds to it', async (t) => {
  const fixtures = new Fixtures(t), dir = await fixtures.configure(fixtures.repo()), next = fixtures.nextVersion();
  const own = {
    'src/own-app.ts': `import { CppCompiler } from '../config/gunesis/cpp-compiler.ts';\nimport { FileTree } from '../config/gunesis/file-tree.ts';\nimport type { ProjectApp } from '../config/gunesis/project-app.ts';\nimport { OwnFiles } from './own-files.ts';\n\nexport class OwnApp implements ProjectApp {\n  readonly #compiler = new CppCompiler(new FileTree());\n  readonly #files = new OwnFiles();\n}\n`,
    'src/own-files.ts': '/** Only this app has it. */\nexport class OwnFiles {}\n',
    'test/own.test.ts': '// mine\n',
  };
  fixtures.write(dir, own);
  fixtures.write(next, { 'src/shared/cpp-compiler.ts': `${fixtures.read(next, 'src/shared/cpp-compiler.ts')}// newer\n` });
  await fixtures.configure(dir, next);
  assert.match(fixtures.read(dir, 'config/gunesis/cpp-compiler.ts'), /\/\/ newer\n$/);
  for (const [name, text] of Object.entries(own)) assert.equal(fixtures.read(dir, name), text);
  assert.deepEqual(check(dir), []);
});

test('a newer version cleans up after an older one', async (t) => {
  const fixtures = new Fixtures(t), dir = await fixtures.configure(fixtures.repo());
  await fixtures.configure(dir, fixtures.nextVersion());
  assert.equal(existsSync(join(dir, 'config/gunesis/page-button.ts')), false);
  assert.ok(existsSync(join(dir, 'config/gunesis/page-link.ts')));
  assert.deepEqual(check(dir), []);
});
