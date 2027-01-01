import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import type { BuildPlace } from '../src/contract/build-place.ts';
import { BlenderBuilder } from '../src/shared/blender-builder.ts';
import { CppCompiler } from '../src/shared/cpp-compiler.ts';
import { FileTree } from '../src/shared/file-tree.ts';
import { GodotBuilder } from '../src/shared/godot-builder.ts';
import { JsonFile } from '../src/shared/json-file.ts';
import { PackageFolders } from '../src/shared/package-folders.ts';
import { ProgramStarter } from '../src/shared/program-starter.ts';
import { SourceFolders } from '../src/shared/source-folders.ts';
import { Fixtures } from './fixtures.ts';

/**
 * Stands for Godot, whose full build takes minutes: it has the same options and names, and also starts the compiler
 * through the command prompt, which the start script must prevent. A folder "slow" makes it take its time.
 */
const engine = {
  'core/engine.h': '#pragma once\nconst char *engine();\n',
  'core/engine.cpp': '#include "core/engine.h"\nconst char *engine() { return "9.9.custom_build"; }\n',
  'main.cpp': `#include "core/engine.h"
#include <cstdio>
int module();
int main() {
	std::printf("%s module %d locked %d compressors %d overrides %d\\n", engine(), module(), LOCKED, COMPRESSORS, OVERRIDES);
}
`,
  SConstruct: `
import glob, os, subprocess, time
from pathlib import Path
arguments = dict(ARGUMENTS)
target, modules = arguments.pop("target"), arguments.pop("custom_modules")
assert arguments.pop("platform") == "windows" and arguments.pop("use_mingw") == "yes" and arguments.pop("scu_build") == "yes"
assert b"16.2.0" in subprocess.Popen("x86_64-w64-mingw32-gcc --version", shell=True, stdout=subprocess.PIPE).communicate()[0]
env = Environment(tools=["mingw"], ENV={"PATH": os.environ["PATH"], "TEMP": os.environ["TEMP"], "TMP": os.environ["TMP"]}, CPPPATH=["."], CCFLAGS=["-O0"], LINKFLAGS=["-static", "-mwindows"])
def spawn(sh, escape, cmd, args, env):
    program = subprocess.Popen(" ".join([cmd] + args[1:]), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, shell=False, env=env, text=True)
    said = program.communicate()[1]
    if program.wait():
        print(said)
    return program.returncode
env["SPAWN"] = spawn
key = os.environ.get("SCRIPT_AES256_ENCRYPTION_KEY", "")
env.Append(CPPDEFINES={"LOCKED": len(key), "COMPRESSORS": int(arguments.get("cvtt_export_templates") == "yes"), "OVERRIDES": int(arguments.get("disable_overrides") != "yes"), "PATHS": int(arguments.get("disable_path_overrides", "yes") == "no")})
sources = ["main.cpp", "core/engine.cpp"]
for module in sorted(glob.glob(modules + "/*")):
    Export("env", "sources")
    SConscript(module + "/SCsub")
def slowly(target, source, env):
    time.sleep(1)
    Path(str(target[0])).write_text("done")
steps = [env.Command("slow/%d.txt" % step, ["slow/%d.txt" % (step - 1)] if step else [], slowly) for step in range(8)] if os.path.exists("slow") else []
program = env.Program("bin/godot.windows.%s.x86_64.exe" % target, [env.Object("%s.%s.o" % (os.path.splitext(source)[0], target), source) for source in sources])
Requires(program, steps)
`,
};
const core = { 'core/adding.h': '#pragma once\nint added(int one, int other);\n', 'core/adding.cpp': '#include "core/adding.h"\nint added(int one, int other) { return one + other; }\n' };
const modules = {
  'modules/own/SCsub': 'import glob\nImport("env", "sources")\nhere = Dir(".").abspath\nenv.Append(CPPPATH=[here + "/../.."])\nsources += sorted(glob.glob(here + "/*.cpp") + glob.glob(here + "/../../core/*.cpp"))\n',
  'modules/own/own.cpp': '#include "core/adding.h"\n#include "core/engine.h"\nint module() { return added(20, 3); }\n',
};

const manifest = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8')), cleaning: (() => void)[] = [];
let packages: PackageFolders;

before(() => {
  const shared = new Fixtures({ after: (clean: () => void) => cleaning.push(clean) } as unknown as TestContext), dir = shared.temporaryDir();
  shared.write(dir, { 'package.json': JSON.stringify({ name: 'sample', version: '1.0.0', dependencies: manifest.devDependencies }) });
  symlinkSync(join(import.meta.dirname, '../node_modules'), join(dir, 'node_modules'), 'junction');
  packages = new PackageFolders(join(dir, 'package.json'), join(dir, 'packages'), new FileTree(), new JsonFile(join(dir, 'packages.json'), {}));
});
after(() => cleaning.forEach((clean) => clean()));

/** An app with a small stand-in for Godot, and the real compiler, Python and SCons. */
function prepare(t: TestContext) {
  const programs = new ProgramStarter(), tree = new FileTree(), sources = new SourceFolders(tree), log: string[] = [], fixtures = new Fixtures(t);
  // Before the folder is removed, because they run in it.
  t.after(() => programs.stop(5));
  const dir = fixtures.temporaryDir(), files = join(dir, 'files'), shared = join(dir, 'core'), other = join(dir, 'other'), candidate = join(dir, 'candidate'), workspace = join(dir, 'workspace'), source = join(dir, 'godot');
  const write = (folder: string, texts: Record<string, string>): void => fixtures.write(folder, texts);
  write(dir, { 'package/package.json': JSON.stringify({ version: '9.9.0-1' }) });
  write(source, engine);
  write(shared, core);
  write(files, modules);
  mkdirSync(workspace);
  const build = async (stop = new AbortController()): Promise<void> => {
    log.length = 0;
    await tree.empty(candidate);
    const place: BuildPlace = {
      files, candidate, workspace, signal: stop.signal,
      run: (program, options, settings) => programs.runWell(program, options, settings, stop.signal),
      joined: async (name) => name === '@gunesis-game/godot' ? source : packages.joined(name),
      package: (name) => name === '@gunesis-game/godot' ? join(dir, 'package') : packages.find(name),
      release: () => assert.fail(), log: (text) => log.push(text),
    };
    await new BlenderBuilder(sources, new CppCompiler(tree), 'add-on', 'sample/rules.dll', 'rule_tests.exe').build(place, [files, other, shared]);
    await new GodotBuilder(tree, sources).build(place, [files, other, shared], [
      { name: 'open.exe', target: 'template_debug', options: ['disable_path_overrides=no', 'cvtt_export_templates=yes'], locked: false },
      { name: 'closed.exe', target: 'template_release', options: ['disable_overrides=yes'], locked: true },
    ]);
  };
  const say = async (name: string): Promise<string> => (await programs.runWell(join(candidate, name), ['--headless', '--version'])).output.trim();
  const python = async (): Promise<string> => join(await packages.joined('@gunesis-game/python'), 'python.exe');
  return { python, programs, files, shared, other, candidate, workspace, source, log, build, say, write };
}

test('both programs are built from the modules and the core, and only when something has changed', async (t) => {
  const { files, shared, candidate, workspace, source, log, build, say, write } = prepare(t);
  await build();
  assert.deepEqual((await readdir(candidate)).sort(), ['closed.exe', 'open.exe']);
  assert.deepEqual([await say('open.exe'), await say('closed.exe')], ['9.9.custom_build module 23 locked 0 compressors 1 overrides 1', '9.9.custom_build module 23 locked 64 compressors 0 overrides 0']);
  const key = await readFile(join(workspace, 'content-key'), 'utf8');
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.ok(!log.join().includes(key));

  // Every game that was made from the same code has the same number.
  const number = () => readFile(join(workspace, 'code/game_number.h'), 'utf8'), first = await number();
  assert.match(first, /^#define GAME_NUMBER 0x[0-9a-f]{16}ULL$/m);

  // Content does not need a build.
  write(files, { 'game/level.txt': 'one' });
  await build();
  assert.deepEqual(log, []);
  assert.match(await say('closed.exe'), /module 23/);
  assert.equal(await number(), first);

  // A change that leaves the compiled file as large as before still arrives, and nothing else is compiled again.
  const engineObject = join(source, 'core/engine.template_debug.o'), before = (await stat(engineObject)).mtimeMs;
  write(files, { 'modules/own/own.cpp': modules['modules/own/own.cpp'].replace('20, 3', '20, 4') });
  await build();
  assert.deepEqual([await say('open.exe'), await say('closed.exe')].map((line) => /module \d+/.exec(line)![0]), ['module 24', 'module 24']);
  const second = await number();
  assert.notEqual(second, first);
  assert.equal((await stat(engineObject)).mtimeMs, before);
  write(shared, { 'core/adding.cpp': core['core/adding.cpp'].replace('one + other', 'one * other') });
  await build();
  assert.match(await say('open.exe'), /module 80/);
  assert.ok(![first, second].includes(await number()));

  // A mistake says where it is, and the next build works again.
  write(files, { 'modules/own/own.cpp': 'int module() { return missing; }\n' });
  await assert.rejects(build(), /own\.cpp:1:\d+: error: .*missing/);
  await rm(join(files, 'modules/own/own.cpp'));
  write(files, { 'modules/own/other.cpp': 'int module() { return 5; }\n' });
  await build();
  assert.match(await say('open.exe'), /module 5 /);
  assert.ok(!existsSync(join(workspace, 'code/modules/own/own.cpp')));

  write(shared, { 'core/engine.h': '' });
  await assert.rejects(build(), /both have a file core\/engine\.h/);
});

/** A module with rules, as short as possible. */
const rules = {
  'modules/own/rules/game_rules.h': '#pragma once\nnamespace gunesis { struct GameRules { int count = 0; }; }\n',
  'modules/own/rules/add_rules.h': '#pragma once\n#include "modules/own/rules/game_rules.h"\nvoid add_own_rules(gunesis::GameRules &rules);\n',
  'modules/own/rules/add_rules.cpp': '#include "modules/own/rules/add_rules.h"\n#include "core/adding.h"\nvoid add_own_rules(gunesis::GameRules &rules) { rules.count = added(rules.count, 1); }\n',
  'blender/adapter/adapter.cpp': '#include "modules/every_module.h"\nextern "C" __declspec(dllexport) int count() {\n\tgunesis::GameRules rules;\n\tadd_every_module(rules);\n\treturn rules.count;\n}\n',
  'blender/add-on/sample/__init__.py': 'print("add-on")\n',
  'blender/add-on/sample/__pycache__/old.pyc': 'old',
  'tests/main.cpp': '#include "modules/every_module.h"\n#include <cstdio>\nint main() {\n\tgunesis::GameRules rules;\n\tadd_every_module(rules);\n\tstd::printf("rules of %d\\n", rules.count);\n}\n',
};

test('the add-on for Blender and the tests get the rules of all modules', async (t) => {
  const { files, other, candidate, programs, build, say, python, write } = prepare(t);
  const count = async (): Promise<string> => (await programs.runWell(await python(), ['-c', 'import ctypes, sys; print(ctypes.CDLL(sys.argv[1]).count())', join(candidate, 'add-on/sample/rules.dll')])).output.trim();
  write(files, rules);
  await build();
  assert.deepEqual([await say('rule_tests.exe'), await count()], ['rules of 1', '1']);
  assert.deepEqual((await new FileTree().list(join(candidate, 'add-on'))).sort(), ['sample/__init__.py', 'sample/rules.dll']);
  // Another module can come from another app.
  write(other, { 'modules/more/SCsub': 'import glob\nImport("env", "sources")\nsources += glob.glob(Dir(".").abspath + "/*.cpp")\n', 'modules/more/more.cpp': 'int more = missing;\n' });
  await assert.rejects(build(), /more\.cpp:1:\d+: error: .*missing/, 'Godot has it too');
  write(other, { 'modules/more/more.cpp': 'int more = 1;\n' });
  write(other, Object.fromEntries(Object.entries(rules).filter(([path]) => path.includes('add_rules')).map(([path, text]) => [path.replace('own', 'more'), text.replaceAll('own/rules/add', 'more/rules/add').replaceAll('own_rules', 'more_rules')])));
  await build();
  assert.deepEqual([await say('rule_tests.exe'), await count()], ['rules of 2', '2']);

  // The same file twice does no harm, but two different ones would be mixed up.
  write(other, { 'modules/own/own.cpp': modules['modules/own/own.cpp'] });
  await build();
  write(other, { 'modules/own/own.cpp': 'int module() { return 1; }\n' });
  await assert.rejects(build(), /modules\/own\/own\.cpp comes from two places/);
  rmSync(join(other, 'modules/own'), { recursive: true });

  // A mistake in the rules is told before Godot is built.
  write(files, { 'modules/own/rules/add_rules.cpp': 'int wrong = missing;\n' });
  await assert.rejects(build(), /modules\/own\/rules\/add_rules\.cpp[^]*missing/);
});

test('a build that has to stop finishes what it is doing, and goes on from there', async (t) => {
  const { source, build, say } = prepare(t);
  await mkdir(join(source, 'slow'));
  const stop = new AbortController(), building = build(stop);
  let over = false;
  building.catch(() => over = true);
  for (const end = Date.now() + 60_000; !existsSync(join(source, 'slow/1.txt')); await wait(50)) assert.ok(!over && Date.now() < end, 'it never began');
  const asked = Date.now();
  stop.abort(new Error('stopped'));
  await assert.rejects(building, /stopped/);
  assert.ok(Date.now() - asked < 8_000, `it took ${Date.now() - asked} ms`);
  const done = (await readdir(join(source, 'slow'))).length;
  assert.ok(done < 6, `${done} steps were done`);
  const first = (await stat(join(source, 'slow/0.txt'))).mtimeMs;
  await build();
  assert.match(await say('open.exe'), /module 23/);
  assert.equal((await stat(join(source, 'slow/0.txt'))).mtimeMs, first, 'what was done was done again');
});
