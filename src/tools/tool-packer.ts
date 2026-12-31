import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { FileTree } from '../shared/file-tree.ts';
import type { ProgramRunner } from './program-runner.ts';
import type { ToolPiece } from './tool-piece.ts';
import type { ToolRecipe } from './tool-recipe.ts';

/** Makes the packages of a tool: its pieces, and one that has them as dependencies, so that an app only needs that one. */
export class ToolPacker {
  readonly #tree: FileTree;
  readonly #runner: ProgramRunner;
  readonly #repository: string;
  /** What cf-infra accepts for a package. */
  readonly #limit: number;
  readonly #system = { os: ['win32'], cpu: ['x64'] };
  readonly #publishing = { publishConfig: { registry: 'https://npm.pkg.github.com', access: 'public' } };

  constructor(tree: FileTree, runner: ProgramRunner, repository: string, limit: number) {
    this.#tree = tree;
    this.#runner = runner;
    this.#repository = repository;
    this.#limit = limit;
  }

  /** The names of the packages. The one for the apps is the last. */
  async pack(name: string, recipe: ToolRecipe, folder: string, packages: readonly ToolPiece[][], target: string): Promise<string[]> {
    await this.#tree.empty(target);
    const names = packages.map((_, index) => `@gunesis-game/${name}-${index + 1}`), work = `${target}.work`;
    await this.#tree.empty(work);
    // A few at a time, because each needs a processor.
    for (let first = 0; first < packages.length; first += 4) {
      await Promise.all(packages.slice(first, first + 4).map((pieces, index) => this.#one(names[first + index], recipe, folder, pieces, packages.length, join(work, String(first + index)), target)));
    }
    const whole = `@gunesis-game/${name}`;
    await this.#whole(whole, recipe, names, join(work, 'whole'), target);
    await this.#tree.remove(work);
    for (const file of await readdir(target)) {
      const { size } = await stat(join(target, file));
      if (size > this.#limit) throw new Error(`${file} is ${size} bytes, over the limit of ${this.#limit}`);
    }
    return [...names, whole];
  }

  async #one(name: string, recipe: ToolRecipe, folder: string, pieces: readonly ToolPiece[], count: number, work: string, target: string): Promise<void> {
    for (const { path, part, start, end } of pieces) {
      const to = join(work, 'src', part === undefined ? path : `${path}.${part}`);
      await mkdir(dirname(to), { recursive: true });
      await writeFile(to, (await readFile(join(folder, path))).subarray(start, end));
    }
    await this.#finish(work, target, {
      name, version: recipe.version, description: `A piece of ${recipe.title}, for the project's apps. Useless without the others.`,
      ...this.#origin(recipe), pieces: count, ...this.#system, files: ['src'], ...this.#publishing,
    }, this.#readme(name, recipe, count));
  }

  /** pnpm brings the pieces, because they are its dependencies. */
  async #whole(name: string, recipe: ToolRecipe, pieces: readonly string[], work: string, target: string): Promise<void> {
    await mkdir(work);
    await this.#finish(work, target, {
      name, version: recipe.version, description: `${recipe.title}, for the project's apps`,
      ...this.#origin(recipe), ...this.#system, files: [], dependencies: Object.fromEntries(pieces.map((piece) => [piece, recipe.version])), ...this.#publishing,
    }, `# ${recipe.title}\n\nFor the project's apps, and only for Windows. It has no files itself. They are in the ${pieces.length} packages that it depends on, whose readme says where they come from.\n\nLicence: ${recipe.license}\n`);
  }

  async #finish(work: string, target: string, manifest: object, readme: string): Promise<void> {
    await writeFile(join(work, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    await writeFile(join(work, 'README.md'), readme);
    await this.#runner.pnpm(['pack', '--pack-destination', target], work);
  }

  #origin(recipe: ToolRecipe): object {
    return { license: recipe.license, homepage: recipe.homepage, repository: { type: 'git', url: `git+${this.#repository}.git` } };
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
