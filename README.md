# gunesis-infra-app

A pnpm config package that sets up the repos of the project's apps. It contains [cf-infra-app](https://github.com/gunesis-game/cf-infra-app), so a repo installs only this one package.

| Layer | Says | Who has the code for it |
|---|---|---|
| cf-infra-app | How an app runs under the launcher: pages, messages, folders, shared files, programs | The launcher |
| gunesis-infra-app | How the project's apps work: notice a change, decide, build, test, release or refuse, tell the others | It brings the code along |
| The app's repo | What is different about this app | The app |

## Set up a repo

Once per machine, tell pnpm where the packages are, and give it a GitHub token that can read packages, in your user configuration and never in a project:

```sh
pnpm config set --location=global "@gunesis-game:registry" https://npm.pkg.github.com/
```

Then, in an empty repo whose `package.json` has a name and a version:

```sh
pnpm add --config "@gunesis-game/pnpm-plugin-gunesis-infra"
pnpm install
pnpm install
```

The second `pnpm install` is needed: the first one sets which version of pnpm the repo uses, and only the next one writes that into the lockfile. Without it, the workflows refuse the repo.

pnpm refuses packages that are less than a day old. A configured repo makes an exception for `@gunesis-game`, but a new one does not have that yet. To use a version from today, first write this to `pnpm-workspace.yaml`:

```yaml
minimumReleaseAgeExclude:
  - '@gunesis-game/*'
```

Now it is a complete app that runs and builds nothing. Commit everything. To try it, without the launcher:

```sh
pnpm run try
```

## Make it do something

1. **The class that implements `ProjectApp`**, at first `src/own-app.ts`, says what is different about the app. It can have any name and place in `src/`, but there is exactly one. Every member is optional. They are described in `config/gunesis/project-app.ts`.
2. **`src/programs.ts`** names every program that may run because of the app.

```ts
import { join } from 'node:path';
import type { BuildPlace } from '../config/gunesis/build-place.ts';
import type { ProjectApp } from '../config/gunesis/project-app.ts';
import type { ProjectTest } from '../config/gunesis/project-test.ts';

export class Checker implements ProjectApp {
  readonly uses = ['sample-core'];
  readonly gives = ['checker.exe'];

  async build(place: BuildPlace): Promise<void> {
    const compiler = join(place.package('@example/compiler'), 'bin/compiler.exe');
    await place.run(compiler, [join(place.files, 'main.txt'), place.release('sample-core'), '-o', join(place.candidate, 'checker.exe')]);
  }

  tests(): readonly ProjectTest[] {
    return [{ name: 'it starts', program: 'checker.exe', says: ['ready'], seconds: 5 }];
  }
}
```

People work in the folder `files` of the app. Its page shows where that is.

### What happens after a change

1. When nothing has changed for a second, the app copies what changed, and calculates a number from its files, its version, its packages and the releases that it uses. The same files give the same number on every PC.
2. If there is a release with this number, it is used. If this number was refused, it stays refused until somebody presses "Try again" or the app starts again, because the reason can have been outside the files, such as a PC that was shut down.
3. Otherwise `build` makes a candidate, and the tests run. The first failure ends the list.
4. If all passed, the candidate is the new release. Otherwise it is thrown away, the last release stays in use, and the page says why.
5. The other apps are told, and those that have it in `uses` fetch what is in `gives`. An app waits until all releases that it uses were made from the same ones.

After ten minutes without a change, the tests with `long` run. If one fails, the release stays in use, but is marked.

**If only some of the files are for a release,** the app names them in `builds`, such as `['modules/', 'samples/']`. The build and the tests only see these. A change in any other file, such as what people make with a program, builds nothing and needs no test. It is kept and shared like the rest.

### Versions of the files

The files of an app are not in Git. The app keeps their history itself, without anything that an author has to write. Its page has a part "Versions", and a page with all of them.

| Where | What is there | Who can see it |
|---|---|---|
| `history/` in the app's folder | Every state after a second without a change, also one that does not build. For 7 days, and at most 5 GB. | Only this PC |
| `Versions`, shared files of the channel | Numbered versions that work | Everybody with the app |
| `Backup`, files of the user | The newest state that is not shared | Only this user, on any PC |

**A version is shared** when nothing has changed for `quietMinutes`, exactly these files have passed all tests, also those with `long`, and the apps in `uses` have shared what it was made with. Otherwise the files go to the backup, and the page says why. "Share now" does not wait for the quiet time, and "Hold back" stops sharing.

**A version of a colleague** is only put in place when somebody presses "Take over". What only one of the two has changed is taken from that one. If both have changed a file, the own one stays, the other one is put in the folder `theirs`, and nothing is shared until the person presses "Done".

**Going back,** with all files or with one, is an ordinary change: it is tested, and shared as a new version. An app with an empty folder that never had files gets the newest shared version by itself.

**Cleaning up:** all versions of the last 7 days stay, then the last of each day for 30 days, then the last of each week for 6 months, and always those with a name. An app only removes what its own user has saved.

Four files travel at the same time, because most of the time that a small one needs is waiting for an answer. The same holds for the files of a release that other apps get.

An app needs nothing for this, but the user has to allow the launcher to keep files for them.

### Tests

A test is a program that is started, ends by itself with 0, in time, and has written certain words. The app lists them in `tests`. A module can bring its own, in a file `tests.json` beside its code, with the same fields:

```json
[{ "name": "adding", "program": "tests.exe", "options": ["{here}/numbers.txt"], "says": ["all right"], "seconds": 5 }]
```

If tests need something that is only there while another app runs, such as the address of a server, the app asks for it in `prepareTests`. The options of its tests get it: `--server={server}`. If the other app is not open, the candidate is not refused. It waits, and is tried again after a minute.

### Programs

Every program is started directly, and has an open line to the app, its standard input. **When that line closes, the program has to finish.** After 15 seconds it is ended by force. The line also closes if the app crashes. On Windows, reading it needs a thread of its own. Windows hides what a program opens, unless the app starts it with `window: true`, such as a game that people want to see.

`place.start` starts one that stays open. What it writes comes to `hear`, line by line, and `send` gives it a line. So the app can talk with it, and nothing needs a port. On Windows, a program should look whether a line is there before it reads, because waiting for one can hold up the start of other programs.

### An app that uses its own release

`released` is called once after the start if there is a release, and again for each new one, such as to start a program again that runs all day. `place.release()` is its folder, and `place.joined` the one of a tool. While a new candidate is built or refused, the last release stays there. Libraries that a running program has loaded cannot be replaced on Windows, so start it with a copy.

### An app that builds nothing

Without `build` an app has no releases, such as one that only opens a program for people. It still keeps and shares its files.

### The tools, such as the compiler and Python

**They are set by this package, and installed by pnpm.** [`template/tools.json`](template/tools.json) says which app gets which tools, and in which version. With every pnpm command, exactly these are put into the app's `dependencies`, and pnpm installs them in the same run. What an author changes there by hand is set back, so all apps use the same version.

A tool is one package, which has its pieces as dependencies, because a single one would be too large for cf-infra. pnpm brings them along. `place.joined` puts them together in the app's folder when they are first used, and again after a new version. It downloads nothing. This is not a script that runs when installing, because the launcher does not run any.

For a new version of a tool: change its file in [`tools/`](tools), let the workflow "Tools" publish it, and then change `template/tools.json` and publish this package.

| Tool | In `build` | What it is |
|---|---|---|
| GCC 16.2.0 | `join(await place.joined('@gunesis-game/gcc'), 'ucrt64/bin/g++.exe')` | From MSYS2, UCRT64. Its folder has to be called `ucrt64`, or it does not find its own files. |
| Python 3.13.17 | `join(await place.joined('@gunesis-game/python'), 'python.exe')` | With SCons and zstandard, for Godot's build |
| The source of Godot 4.8 | `await place.joined('@gunesis-game/godot')` | Without most of its C# module, the translated documentation and the Java files for Android |
| Blender 5.2.6 LTS | `join(await place.joined('@gunesis-game/blender'), 'blender.exe')` | Without pip, compiling Python modules, and the file that opens a console |

The compiler needs `TEMP`, and its own `bin` folder in `PATH`; `CppCompiler` takes care of that. SCons needs `PROCESSOR_ARCHITECTURE`.

### C++ programs

`CppCompiler` makes programs from C++ files. It compiles only what a change can reach, several files at a time, with warnings as mistakes, and says everything that is wrong at once.

```ts
readonly #compiler = new CppCompiler(new FileTree());

async build(place: BuildPlace): Promise<void> {
  await this.#compiler.build(place, [
    { name: 'server.exe', sources: ['server/main.cpp', 'shared/adding.cpp'], libraries: ['ws2_32'] },
    { name: 'tests.exe', sources: ['tests/main.cpp', 'shared/adding.cpp'] },
  ], [place.files, place.release('sample-core')]);
}
```

- Call it once for each build, with all programs. What several of them use is compiled once.
- The last list says where the C++ files are. Sources are named, and headers included, by their path in one of these folders.
- With `shared: true` it makes a library that another program loads, such as `rules.dll`.
- The app has to name the compiler's programs in `src/programs.ts`, and those that it makes.

The programs of a tool are named by where `place.joined` puts it: `folder:Work/packages/`, the name of the tool without its scope, and the path in it, such as `folder:Work/packages/gcc/ucrt64/bin/g++.exe`.

### Godot, and the add-on for Blender

Two classes make them, for every app that has C++ modules. Both get a list of folders, and look in all of them as if they were one. So modules can come from the app's own files and from the releases of other apps. Two folders may only have the same file if it is the same in both.

```ts
readonly #tree = new FileTree();
readonly #sources = new SourceFolders(this.#tree);
readonly #blender = new BlenderBuilder(this.#sources, new CppCompiler(this.#tree), 'add-on', 'sample/rules.dll', 'rule_tests.exe');
readonly #godot = new GodotBuilder(this.#tree, this.#sources);

async build(place: BuildPlace): Promise<void> {
  const folders = [place.files, place.release('sample-core')];
  await this.#blender.build(place, folders);
  await this.#godot.build(place, folders, [{ name: 'sample.exe', target: 'template_debug', options: [], locked: false }]);
}
```

| In one of the folders | What it is |
|---|---|
| `modules/<name>/` | A C++ module, as in Godot's documentation |
| `modules/<name>/rules/` | The part of a module without anything of Godot. `add_rules.h` has the function `add_<name>_rules`. |
| `core/` | Code that the modules share with other programs |
| `blender/add-on/` and `blender/adapter/` | The add-on for Blender, and the C++ code that lets it ask the rules |
| `tests/` | C++ code that tests the rules |

- **`BlenderBuilder` takes seconds,** so call it first. It makes the add-on, with a library that has the rules of all modules, and a program with the tests. It writes `modules/every_module.h` for them, with the function `add_every_module`.
- **`GodotBuilder` takes minutes the first time,** and later only makes what a change can reach. It runs Godot's own build with `build_godot.py`, without the command prompt, and the build finishes properly when the app has to stop.
- Beside the modules it writes `game_number.h`, with a number that is calculated from the code of the core and of all modules. Programs with the same code have the same one.
- A program with `locked: true` opens only an encrypted package. The key is made up by chance on each PC and protects nothing.
- The app has to name the programs of `gcc` and `python` in `src/programs.ts`. It gets the tools through [`template/tools.json`](template/tools.json).

### Shared code, and what only one app needs

Code that more than one app needs belongs in this package, and is written to `config/gunesis/` in every repo. A newer version replaces it. What only one app needs is a class in the app's own `src/`, which gets or creates the shared class and uses it. **No version of this package ever changes such a file.** So do not change shared code in an app to add something; pnpm refuses that.

## What it writes into a repo

| Files | May be changed there? |
|---|---|
| `config/*.ts` | No. They are the contract of cf-infra-app. |
| `config/gunesis/` | No. The contract of the project's apps, and the shared code. |
| `src/gunesis/` | No. The class that the launcher creates, and what it asks the launcher for. |
| `.github/workflows/test.yml` and `publish.yml` | No |
| `AGENTS.md` and `CLAUDE.md` | No |
| `config/gunesis.json` | No. It remembers what was written, so that a newer version can clean up. |
| `package.json`, `.npmrc`, `pnpm-workspace.yaml` | What cf-infra-app does not manage, and the scripts. Not the tools in the dependencies. |
| `src/own-app.ts`, `src/programs.ts`, `test/app.test.ts`, `.gitignore` | Yes. They are written once, when the repo is new. |

Every pnpm command checks it again, and fails with an explanation if the repo:

- has no class that implements `ProjectApp`, or more than one
- has a changed file that belongs to this package. Delete it and install again to restore it.
- names programs in `src/programs.ts` in the folder of a tool that it does not have
- has C++ code, Blender or Godot files, textures, models, sounds, programs or keys anywhere, because it is public
- has a dependency without a fixed version, except the tools, which it sets itself
- breaks a rule of cf-infra-app

## Work on this package

```sh
pnpm install
pnpm run test
pnpm run build
```

The compiler and Python are in its `devDependencies`, only to test the code that uses them. They have to be the versions in `template/tools.json`. Godot itself is too large for the tests, so a small program stands for it.

- `src/configure/` runs in pnpm, and sets up a repo.
- `src/contract/` and `src/shared/` are written to `config/gunesis/` in the repos. They import cf-infra-app's contract from `../`, where it is in a repo.
- `template/` has the rest that is written into a repo.
- The version of cf-infra-app inside is the one in `devDependencies`. It must not be newer than the one of the launcher, which would refuse the apps.

The workflow "Publish" tests and publishes the version in `package.json`, when somebody starts it.

### The packages with the tools

`tools/<tool>.json` says where a tool comes from, with the SHA-256 of every file, what is left out, and what it has to do before it may be published.

```sh
pnpm run tools make gcc
```

This makes the packages in `out/gcc/packages`. Then it installs them as in an app, puts them together, compares every file, and runs the checks with nothing else within reach. The workflow "Tools" does the same, and publishes them if that was chosen when it was started. For a tool whose licence asks for it, it first offers the source, as a release of this repo. The one for `godot` builds Godot in full with the packages of the compiler and Python, so it takes long. If publishing stops halfway, start it again.

For a new version, change the addresses, the hashes and `version`. Check the signature of each file once before writing down its hash. MSYS2 moves files between its packages and removes old ones, so look at what each package depends on.

A release with a source has to stay for as long as its packages can be downloaded.

## Not in it yet

- Comparing the descriptions of stored events with those of the last version
- Sharing files each by itself, for those that nobody can merge, such as Blender files
- Two versions of a large source side by side while one is upgraded
