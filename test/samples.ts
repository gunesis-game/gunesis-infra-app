import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Fixtures } from './fixtures.ts';

/** Small apps that work like the real ones. The program that they build is Node.js with a script. */
export class Samples {
  readonly #fixtures: Fixtures;
  readonly #programs: string;

  constructor(fixtures: Fixtures) {
    this.#fixtures = fixtures;
    this.#programs = readFileSync(join(fixtures.packageDir, 'template/start/src/programs.ts'), 'utf8');
  }

  /** Gives a text, and fails to build if it says so. */
  core(quietMinutes = 10, slow = false, more = ''): Promise<string> {
    return this.#app('sample-core', `
  readonly quietMinutes = ${quietMinutes};
  readonly gives = ['public/'];
${more}
  async build(place: BuildPlace): Promise<void> {
    const text = await readFile(join(place.files, 'core.txt'), 'utf8');
    if (text.includes('broken')) throw new Error('core.txt, line 1: error: it is broken');
    if ((await readdir(place.workspace)).includes('outside')) throw new Error('a program was ended from outside');
    await mkdir(join(place.candidate, 'public'));
    await writeFile(join(place.candidate, 'public', 'core.txt'), text);
    await writeFile(join(place.candidate, 'secret.txt'), text);
${slow ? "    await copyFile(process.execPath, join(place.candidate, 'wait.exe'));\n" : ''}  }

  async answer({ name, input }: AppRequest): Promise<unknown> {
    if (name !== 'double') throw new Error('it does not know that');
    return Number(input) * 2;
  }`);
  }

  /** Builds a program from its own script and the core's text. */
  tool(name = 'sample-tool', more = '', uses = `['sample-core']`): Promise<string> {
    return this.#app(name, `
  readonly uses = ${uses};
  readonly gives = ['tool.txt'];
  readonly quietMinutes = 0.005;
${more}
  async build(place: BuildPlace): Promise<void> {
    const core = await readFile(join(place.release('sample-core'), 'public', 'core.txt'), 'utf8');
    await writeFile(join(place.candidate, 'tool.txt'), core);
    await copyFile(process.execPath, join(place.candidate, 'tool.exe'));
    await copyFile(join(place.files, 'tool.mjs'), join(place.candidate, 'tool.mjs'));
  }

  async answer({ name }: AppRequest, place: AppPlace): Promise<unknown> {
    if (name === 'ask') return place.query('sample-core', 'double', 21);
    place.start(join((await place.release())!, 'tool.exe'), ['tool.mjs', name]);
  }`);
  }

  /** Tells a program that runs the text of each new release, and writes down what that one answers. */
  reader(): Promise<string> {
    return this.#app('sample-reader', `
  readonly uses = ['sample-core'];
  readonly ignores = ['ignored'];
  #program: any;
  readonly #heard: string[] = [];

  async build(place: BuildPlace): Promise<void> {
    await copyFile(join(place.release('sample-core'), 'public', 'core.txt'), join(place.candidate, 'core.txt'));
  }

  async released(place: AppPlace): Promise<void> {
    const text = await readFile(join((await place.release())!, 'core.txt'), 'utf8');
    if (text.includes('unreadable')) throw new Error('nobody can read this');
    const script = "let all = ''; process.stdin.on('data', (part) => { all += part; console.log('heard ' + JSON.stringify(all)); }).on('end', () => process.stdout.write('not a whole line'));";
    this.#program ??= place.start(process.execPath, ['-e', script], { hear: (line) => this.#heard.push(line) });
    this.#program.send(text);
  }

  async page() {
    return [{ title: 'Heard', lines: this.#heard }];
  }`);
  }

  async #app(name: string, body: string): Promise<string> {
    const dir = this.#fixtures.repo(name, {
      'src/programs.ts': this.#programs,
      'src/sample.ts': `import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AppPlace } from '../config/gunesis/app-place.ts';
import type { AppRequest } from '../config/gunesis/app-request.ts';
import type { BuildPlace } from '../config/gunesis/build-place.ts';
import type { ProjectApp } from '../config/gunesis/project-app.ts';

export class Sample implements ProjectApp {${body}
}
`,
    });
    await this.#fixtures.configure(dir);
    // The apps have a host of their own under the launcher. In a test root they need different paths.
    const manifest = JSON.parse(this.#fixtures.read(dir, 'package.json'));
    this.#fixtures.write(dir, { 'package.json': JSON.stringify({ ...manifest, cfInfra: { ...manifest.cfInfra, pathUrl: `https://app.invalid/${name}/` } }) });
    return dir;
  }
}
