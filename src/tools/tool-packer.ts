import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { FileTree } from '../shared/file-tree.ts';
import type { ProgramRunner } from './program-runner.ts';
import type { ToolPiece } from './tool-piece.ts';
import type { ToolRecipe } from './tool-recipe.ts';

/** Makes the packages of a tool. An app installs all of them, and puts them together with `place.joined`. */
export class ToolPacker {
  readonly #tree: FileTree;
  readonly #runner: ProgramRunner;
  readonly #repository: string;
  /** What cf-infra accepts for a package. */
  readonly #limit: number;

  constructor(tree: FileTree, runner: ProgramRunner, repository: string, limit: number) {
    this.#tree = tree;
    this.#runner = runner;
    this.#repository = repository;
    this.#limit = limit;
  }

  /** The names of the packages, in order. */
  async pack(name: string, recipe: ToolRecipe, folder: string, packages: readonly ToolPiece[][], target: string): Promise<string[]> {
    await this.#tree.empty(target);
    const names = packages.map((_, index) => `@gunesis-game/${name}-${index + 1}`), work = `${target}.work`;
    await this.#tree.empty(work);
    // A few at a time, because each needs a processor.
    for (let first = 0; first < packages.length; first += 4) {
      await Promise.all(packages.slice(first, first + 4).map((pieces, index) => this.#one(names[first + index], recipe, folder, pieces, packages.length, join(work, String(first + index)), target)));
    }
    await this.#tree.remove(work);
    for (const file of await readdir(target)) {
      const { size } = await stat(join(target, file));
      if (size > this.#limit) throw new Error(`${file} is ${size} bytes, over the limit of ${this.#limit}`);
    }
    return names;
  }

  async #one(name: string, recipe: ToolRecipe, folder: string, pieces: readonly ToolPiece[], count: number, work: string, target: string): Promise<void> {
    for (const { path, part, start, end } of pieces) {
      const to = join(work, 'src', part === undefined ? path : `${path}.${part}`);
      await mkdir(dirname(to), { recursive: true });
      await writeFile(to, (await readFile(join(folder, path))).subarray(start, end));
    }
    const manifest = {
      name, version: recipe.version, description: `A piece of ${recipe.title}, for the project's apps. Useless without the others.`,
      license: recipe.license, homepage: recipe.homepage, repository: { type: 'git', url: `git+${this.#repository}.git` },
      // The apps look at this, so that an incomplete tool is noticed.
      pieces: count, os: ['win32'], cpu: ['x64'], files: ['src'],
      publishConfig: { registry: 'https://npm.pkg.github.com', access: 'public' },
    };
    await writeFile(join(work, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    await writeFile(join(work, 'README.md'), this.#readme(name, recipe, count));
    await this.#runner.pnpm(['pack', '--pack-destination', target], work);
  }

  #readme(name: string, recipe: ToolRecipe, count: number): string {
    const tool = name.replace(/^.*\/(.*)-\d+$/, '$1');
    const source = recipe.sources.length === 0 ? '' : `
## Source

The complete source of everything in it is offered for free, for as long as this package can be downloaded:
${this.#repository}/releases/tag/${tool}-${recipe.version}
`;
    return `# ${recipe.title}

One of ${count} packages that together are ${recipe.title}, unchanged from the official downloads, without parts that the project's apps do not need. It is only for Windows.

Licence: ${recipe.license}. The licence texts are among the files of the ${count} packages.

Made from:

${recipe.downloads.map(({ url }) => `- ${url}`).join('\n')}
${source}`;
  }
}
