import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import type { BuildPlace } from '../src/contract/build-place.ts';
import type { CppProgram } from '../src/contract/cpp-program.ts';
import { CppCompiler } from '../src/shared/cpp-compiler.ts';
import { FileTree } from '../src/shared/file-tree.ts';
import { JsonFile } from '../src/shared/json-file.ts';
import { PackageFolders } from '../src/shared/package-folders.ts';
import { ProgramStarter } from '../src/shared/program-starter.ts';
import { Fixtures } from './fixtures.ts';

const gcc = '@gunesis-game/gcc', manifest = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8'));
const cleaning: (() => void)[] = [];
let compiler = '', shared: Fixtures;

before(async () => {
  shared = new Fixtures({ after: (clean: () => void) => cleaning.push(clean) } as unknown as TestContext);
  const dir = shared.temporaryDir(), tree = new FileTree();
  shared.write(dir, { 'package.json': JSON.stringify({ name: 'sample', version: '1.0.0', dependencies: { [gcc]: manifest.devDependencies[gcc] } }) });
  symlinkSync(join(import.meta.dirname, '../node_modules'), join(dir, 'node_modules'), 'junction');
  compiler = await new PackageFolders(join(dir, 'package.json'), join(dir, 'packages'), tree, new JsonFile(join(dir, 'packages.json'), {})).joined(gcc);
});
after(() => cleaning.forEach((clean) => clean()));

/** An app with two programs, which share code that comes from another app. */
const code = {
  'files/own/half.h': '#pragma once\nint half(int number);\n',
  'files/own/half.cpp': '#include "own/half.h"\nint half(int number) { return number / 2; }\n',
  'files/own/main.cpp': '#include "own/half.h"\n#include "shared/adding.h"\n#include <cstdio>\nint main() { std::printf("app %d\\n", half(added(3, 5))); }\n',
  'files/tests/main.cpp': '#include "own/half.h"\n#include <cstdio>\nint main() { std::printf("test %d\\n", half(6)); }\n',
  'given-1/shared/adding.h': '#pragma once\nint added(int one, int other);\n',
  'given-1/shared/adding.cpp': '#include "shared/adding.h"\nint added(int one, int other) { return one + other; }\n',
};
const app: CppProgram = { name: 'app.exe', sources: ['own/main.cpp', 'own/half.cpp', 'shared/adding.cpp'] }, tests: CppProgram = { name: 'tests.exe', sources: ['tests/main.cpp', 'own/half.cpp'] };

function start(t: TestContext) {
  const fixtures = new Fixtures(t), dir = fixtures.temporaryDir(), programs = new ProgramStarter(), stop = new AbortController();
  let count = 0;
  const build = async (what = [app, tests], given = 'given-1') => {
    const log: string[] = [], candidate = join(dir, `candidate-${++count}`);
    mkdirSync(candidate);
    const place: BuildPlace = {
      files: join(dir, 'files'), workspace: join(dir, 'workspace'), candidate, signal: stop.signal,
      release: () => join(dir, given), package: () => '', joined: async () => compiler, log: (text) => log.push(text),
      run: (program, options, settings) => programs.runWell(program, options, settings, stop.signal),
    };
    await new CppCompiler(new FileTree()).build(place, what, [place.files, place.release('other')]);
    return { compiled: Number(/^Compiling (\d+)/.exec(log.join())?.[1] ?? 0), says: async (name: string) => (await programs.runWell(join(candidate, name), [])).output.trim(), read: (name: string) => readFileSync(join(candidate, name), 'latin1') };
  };
  fixtures.write(dir, code);
  return { dir, build, stop, write: (files: Record<string, string>) => fixtures.write(dir, files) };
}

test('two programs share what both use, with code from another app', async (t) => {
  const { dir, build } = start(t), first = await build();
  assert.equal(first.compiled, 4, 'the file that both use is compiled once');
  assert.deepEqual([await first.says('app.exe'), await first.says('tests.exe')], ['app 4', 'test 3']);
  for (const name of ['app.exe', 'tests.exe']) assert.ok(!first.read(name).replaceAll('\\', '/').includes(dir.replaceAll('\\', '/')), 'no folder of this PC is in the program');
  const again = await build();
  assert.equal(again.compiled, 0, 'neither program throws away what the other needs');
  for (const name of ['app.exe', 'tests.exe']) assert.ok(again.read(name) === first.read(name), 'made from the same, it is the same file');
  // The next release of the other app has another folder.
  renameSync(join(dir, 'given-1'), join(dir, 'given-2'));
  const moved = await build([app, tests], 'given-2');
  assert.deepEqual([moved.compiled, await moved.says('app.exe')], [0, 'app 4']);
});

test('makes a library that another program loads', async (t) => {
  const { build, write } = start(t);
  write({
    'files/library/offered.cpp': '#include "own/half.h"\nextern "C" __declspec(dllexport) int offered(int number) { return half(number); }\n',
    'files/library/user.cpp': '#include <cstdio>\n#include <windows.h>\nextern "C" __declspec(dllimport) int offered(int number);\nint main(int, char **words) {\n\tchar path[MAX_PATH] = "";\n\tstd::snprintf(path, sizeof path, "%s/../offered.dll", words[0]);\n\tHMODULE library = LoadLibraryA(path);\n\tif (library == nullptr) return 1;\n\tconst auto half = reinterpret_cast<decltype(&offered)>(reinterpret_cast<void *>(GetProcAddress(library, "offered")));\n\tstd::printf("library %d\\n", half(18));\n}\n',
  });
  const made = await build([tests, { name: 'offered.dll', sources: ['library/offered.cpp', 'own/half.cpp'], shared: true }, { name: 'user.exe', sources: ['library/user.cpp'] }]);
  assert.deepEqual([made.compiled, await made.says('user.exe')], [4, 'library 9']);
});

test('compiles exactly what a change can reach', async (t) => {
  const { dir, build, write } = start(t);
  await build();
  write({ 'given-1/shared/adding.cpp': code['given-1/shared/adding.cpp'].replace('one + other', 'one * other') });
  const second = await build();
  assert.deepEqual([second.compiled, await second.says('app.exe')], [1, 'app 7']);
  write({ 'files/own/half.h': `${code['files/own/half.h']}// changed\n` });
  assert.equal((await build()).compiled, 3);
  // This header is found before the one of the other app, although none of the known files has changed.
  write({ 'files/own/shared/adding.h': '#error the wrong one\n' });
  await assert.rejects(build(), /own\/main\.cpp[\s\S]*the wrong one/);
  rmSync(join(dir, 'files/own/shared'), { recursive: true });
  assert.equal(await (await build()).says('app.exe'), 'app 7');
  await build([tests]);
  assert.equal(readdirSync(join(dir, 'workspace/objects')).filter((name) => name.endsWith('.o')).length, 2, 'what nothing uses is gone');
});

test('says everything that is wrong, and tries again afterwards', async (t) => {
  const { build, write } = start(t);
  write({ 'files/own/half.cpp': '#include "own/half.h"\nint half(int number) { return numbr / 2; }\n', 'files/tests/main.cpp': 'int main() { int unused; }\n' });
  await assert.rejects(build(), /^Error: own\/half\.cpp\n[\s\S]*numbr[\s\S]*\n\ntests\/main\.cpp\n[\s\S]*unused/);
  write(code);
  assert.equal(await (await build()).says('tests.exe'), 'test 3');
  await assert.rejects(build([{ name: 'app.exe', sources: ['own/missing.cpp'] }]), /own\/missing\.cpp is in none of the folders/);
  write({ 'files/shared/adding.h': '#pragma once\n' });
  await assert.rejects(build(), /shared\/adding\.h is in two of the folders/);
  write({ 'files/shared/adding.h': code['given-1/shared/adding.h'] });
  assert.equal(await (await build()).says('app.exe'), 'app 4', 'the same file twice is no mistake');
});

test('stops at a calculation without a result, uses libraries of Windows, and can be stopped', async (t) => {
  const { build, stop, write } = start(t);
  write({ 'files/own/half.cpp': '#include "own/half.h"\n#include <climits>\nint half(int number) { volatile int most = INT_MAX; return most + number; }\n' });
  await assert.rejects((await build()).says('tests.exe'), /ended with/);
  const sockets = { name: 'app.exe', sources: ['own/sockets.cpp'] };
  write({ 'files/own/sockets.cpp': '#include <winsock2.h>\n#include <cstdio>\nint main() { WSADATA data; std::printf("sockets %d\\n", WSAStartup(MAKEWORD(2, 2), &data)); }\n' });
  await assert.rejects(build([sockets]), /WSAStartup/);
  assert.equal(await (await build([{ ...sockets, libraries: ['ws2_32'] }])).says('app.exe'), 'sockets 0');
  stop.abort(new Error('stopping'));
  await assert.rejects(build(), /stopping/);
});

test('a program shows its window only if the app says so', async (t) => {
  const { dir, build, write } = start(t), programs = new ProgramStarter();
  write({ 'files/window.cpp': '#include <windows.h>\n#include <cstdio>\nint main() { STARTUPINFOA how; GetStartupInfoA(&how); std::puts((how.dwFlags & STARTF_USESHOWWINDOW) && how.wShowWindow == SW_HIDE ? "hidden" : "shown"); }\n' });
  await build([{ name: 'window.exe', sources: ['window.cpp'] }]);
  const said = async (settings?: { window: boolean }) => (await programs.run(join(dir, 'candidate-1/window.exe'), [], settings)).output.trim();
  assert.deepEqual([await said(), await said({ window: false }), await said({ window: true })], ['hidden', 'hidden', 'shown']);
});

test('is tested with the version that the apps get', () => {
  assert.equal(manifest.devDependencies[gcc], JSON.parse(readFileSync(join(import.meta.dirname, '../template/tools.json'), 'utf8')).versions[gcc]);
});
