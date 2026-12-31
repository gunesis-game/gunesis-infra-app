import { availableParallelism } from 'node:os';
import { mkdir, readdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { FileTree } from '../shared/file-tree.ts';
import type { PackageFolders } from '../shared/package-folders.ts';
import type { ProgramRunner } from './program-runner.ts';
import type { ToolRecipe } from './tool-recipe.ts';

/** Installs the finished packages as in an app, puts them together as an app does, and tries the result. */
export class ToolChecker {
  readonly #tree: FileTree;
  readonly #runner: ProgramRunner;
  /** Those of an imitated app in the folder that is worked in. */
  readonly #packages: PackageFolders;
  readonly #tar: string;
  readonly #windows: string;

  constructor(tree: FileTree, runner: ProgramRunner, packages: PackageFolders, tar: string, windows: string) {
    this.#tree = tree;
    this.#runner = runner;
    this.#packages = packages;
    this.#tar = tar;
    this.#windows = windows;
  }

  async check(name: string, recipe: ToolRecipe, folder: string, packages: string, names: readonly string[], work: string): Promise<void> {
    await this.#tree.empty(work);
    const joined = await this.#join(name, recipe, packages, names, work);
    const [wanted, found] = [await this.#tree.describe(folder), await this.#tree.describe(joined)];
    if (JSON.stringify(wanted) !== JSON.stringify(found)) {
      const same = new Set(found.map((file) => JSON.stringify(file)));
      throw new Error(`the packages do not have the same files as ${recipe.title}, for example ${wanted.find((file) => !same.has(JSON.stringify(file)))?.path}`);
    }
    const others = Object.fromEntries(await Promise.all((recipe.with ?? []).map(async (tool) => [`{${tool}}`, await this.#packages.joined(`@gunesis-game/${tool}`)])));
    await this.#try(recipe, { ...others, '{tool}': joined, '{scratch}': join(work, 'scratch'), '{processors}': String(availableParallelism()) });
  }

  async #join(name: string, recipe: ToolRecipe, packages: string, names: readonly string[], work: string): Promise<string> {
    for (const file of await readdir(packages)) {
      const partial = join(work, file.replace(/\.tgz$/, ''));
      await mkdir(partial);
      await this.#runner.run(this.#tar, ['-xf', join(packages, file)], partial);
      const target = join(work, 'node_modules', names.find((one) => file === `${one.replace(/^@/, '').replace('/', '-')}-${recipe.version}.tgz`)!);
      await mkdir(dirname(target), { recursive: true });
      await rename(join(partial, 'package'), target);
    }
    await writeFile(join(work, 'package.json'), JSON.stringify({ name: 'check', version: '0.0.1', dependencies: Object.fromEntries([name, ...recipe.with ?? []].map((tool) => [`@gunesis-game/${tool}`, recipe.version])) }));
    return this.#packages.joined(`@gunesis-game/${name}`);
  }

  /** Nothing else is within reach: a tool that borrows something from this computer would fail for others. */
  async #try(recipe: ToolRecipe, places: Readonly<Record<string, string>>): Promise<void> {
    const scratch = places['{scratch}']!, fill = (text: string) => Object.entries(places).reduce((filled, [name, place]) => filled.replaceAll(name, () => place), text);
    await mkdir(scratch);
    for (const [path, text] of Object.entries(recipe.samples)) await writeFile(join(scratch, path), text);
    const env = { SYSTEMROOT: this.#windows, TEMP: scratch, TMP: scratch, PATH: recipe.paths.map((path) => resolve(places['{tool}']!, fill(path))).join(';'), PROCESSOR_ARCHITECTURE: 'AMD64', PYTHONDONTWRITEBYTECODE: '1', PYTHONNOUSERSITE: '1' };
    for (const { program, options, says } of recipe.checks) {
      const output = await this.#runner.run(resolve(fill(program)), options.map(fill), scratch, env);
      if (!output.includes(says)) throw new Error(`${program} did not say "${says}". It wrote:\n${output}`);
    }
  }
}
