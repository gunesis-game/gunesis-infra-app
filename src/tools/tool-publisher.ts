import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { ProgramRunner } from './program-runner.ts';
import type { ToolRecipe } from './tool-recipe.ts';

/** Publishes the source first, because the packages may only be offered together with it. It can be started again. */
export class ToolPublisher {
  readonly #runner: ProgramRunner;
  readonly #folder: string;
  readonly #commit: string;

  constructor(runner: ProgramRunner, folder: string, commit: string) {
    this.#runner = runner;
    this.#folder = folder;
    this.#commit = commit;
  }

  async publish(name: string, recipe: ToolRecipe, sources: readonly string[], packages: string, names: readonly string[]): Promise<void> {
    const missing = await this.#missing(recipe, packages, names);
    if (sources.length > 0) await this.#offer(`${name}-${recipe.version}`, recipe, sources);
    for (const one of names) {
      if (!missing.includes(one)) console.log(`${one} ${recipe.version} is published already`);
      else {
        await this.#runner.pnpm(['publish', this.#archive(packages, one, recipe), '--tag', 'latest', '--no-git-checks'], this.#folder);
        console.log(`Published ${one} ${recipe.version}`);
      }
    }
  }

  /** Pieces that were made at different times may divide the files differently, so that some would be in none of them. */
  async #missing(recipe: ToolRecipe, packages: string, names: readonly string[]): Promise<string[]> {
    const missing: string[] = [];
    for (const one of names) {
      const known = await this.#runner.pnpm(['view', `${one}@${recipe.version}`, 'dist.integrity'], this.#folder).catch(() => '');
      const hash = createHash('sha512').update(await readFile(this.#archive(packages, one, recipe))).digest('base64');
      if (!known.includes('sha512-')) missing.push(one);
      else if (!known.includes(`sha512-${hash}`)) throw new Error(`${one} ${recipe.version} is published already, with other files. Give the tool a new number after the hyphen`);
    }
    return missing;
  }

  #archive(packages: string, name: string, recipe: ToolRecipe): string {
    return join(packages, `${name.replace(/^@/, '').replace('/', '-')}-${recipe.version}.tgz`);
  }

  /** It only becomes visible when it is complete. */
  async #offer(tag: string, recipe: ToolRecipe, sources: readonly string[]): Promise<void> {
    const there = await this.#release(tag);
    if (there === undefined) {
      const notes = `The complete source of ${recipe.title}, as its licence asks (${recipe.license}). It belongs to the packages @gunesis-game/${tag.replace(`-${recipe.version}`, '')}-* in version ${recipe.version}, and is unchanged from the official downloads.`;
      await this.#runner.run('gh', ['release', 'create', tag, '--draft', '--latest=false', '--target', this.#commit, '--title', `Source of ${recipe.title}`, '--notes', notes], this.#folder);
    }
    const missing = sources.filter((path) => !there?.includes(basename(path)));
    if (missing.length > 0) await this.#runner.run('gh', ['release', 'upload', tag, ...missing, '--clobber'], this.#folder);
    await this.#runner.run('gh', ['release', 'edit', tag, '--draft=false'], this.#folder);
    const now = await this.#release(tag) ?? [], lost = sources.find((path) => !now.includes(basename(path)));
    if (lost !== undefined) throw new Error(`${basename(lost)} is not in the release ${tag}`);
    console.log(`The source is in the release ${tag}`);
  }

  /** The names of its files, or undefined if there is no such release. */
  async #release(tag: string): Promise<string[] | undefined> {
    const found = await this.#runner.run('gh', ['release', 'view', tag, '--json', 'assets', '--jq', '.assets[] | select(.state == "uploaded") | .name'], this.#folder).catch((error) => {
      if (String(error.stderr).includes('release not found')) return undefined;
      throw error;
    });
    return found?.split(/\r?\n/).filter((line) => line !== '');
  }
}
