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
  core(quietMinutes = 10, slow = false): Promise<string> {
    return this.#app('sample-core', `
  readonly quietMinutes = ${quietMinutes};
  readonly gives = ['public/'];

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

  /** Builds nothing. Shows the core's text to a program that runs, and writes down what that one answers. */
  reader(): Promise<string> {
    return this.#app('sample-reader', `
  readonly uses = ['sample-core'];
  #program: any;
  readonly #heard: string[] = [];

  async refreshed(place: AppPlace): Promise<void> {
    const text = await readFile(join(place.used('sample-core'), 'public', 'core.txt'), 'utf8');
    if (text.includes('unreadable')) throw new Error('nobody can read this');
    const script = "let all = ''; process.stdin.on('data', (part) => { all += part; console.log('heard ' + JSON.stringify(all)); }).on('end', () => process.stdout.write('not a whole line'));";
    this.#program ??= place.start(process.execPath, ['-e', script], { hear: (line) => this.#heard.push(line) });
    this.#program.send(text);
  }

  async page() {
    return [{ title: 'Heard', lines: this.#heard }];
  }`);
  }

  /** Gives all its files to the app below, each time that they change. */
  giver(): Promise<string> {
    return this.#app('sample-giver', `
  #files: readonly ReleasedFile[] = [];
  #told = 'nobody';

  async changed(place: AppPlace): Promise<void> {
    this.#files = await new FileTree().describe(place.files);
    if (this.#files.some(({ path }) => path === 'bad.txt')) throw new Error('this must not be given');
    await place.give(this.#files);
    this.#told = await place.command('sample-taker', 'files', this.#files).then(() => 'the taker', () => 'nobody');
  }

  async answer(): Promise<unknown> {
    return this.#files;
  }

  async page() {
    return [{ title: 'Told', lines: [this.#told] }];
  }`);
  }

  /** Takes them into a folder that it does not build. */
  taker(): Promise<string> {
    return this.#app('sample-taker', `
  readonly ignores = ['from-giver'];
  readonly #taken: string[] = [];
  #changes = 0;

  async build(place: BuildPlace): Promise<void> {
    await writeFile(join(place.candidate, 'files.txt'), String((await readdir(place.files)).length));
  }

  async changed(place: AppPlace): Promise<void> {
    this.#changes++;
    await this.answer({ input: await place.query('sample-giver', 'files').catch(() => []) }, place);
  }

  async answer({ input }: Pick<AppRequest, 'input'>, place: AppPlace): Promise<unknown> {
    this.#taken.push('took ' + (await place.take('sample-giver', input, 'from-giver')).join(' and '));
  }

  async page() {
    return [{ title: 'Taken', lines: [...this.#taken, 'changed ' + this.#changes] }];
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
import { FileTree } from '../config/gunesis/file-tree.ts';
import type { ProjectApp } from '../config/gunesis/project-app.ts';
import type { ReleasedFile } from '../config/gunesis/released-file.ts';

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
