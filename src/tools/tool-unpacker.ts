import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createZstdDecompress } from 'node:zlib';
import type { FileTree } from '../shared/file-tree.ts';
import type { ProgramRunner } from './program-runner.ts';
import type { ToolRecipe } from './tool-recipe.ts';

/** Makes the folder of a tool from its downloads. */
export class ToolUnpacker {
  readonly #tree: FileTree;
  readonly #runner: ProgramRunner;
  /** The tar of Windows, which also reads zip files. */
  readonly #tar: string;

  constructor(tree: FileTree, runner: ProgramRunner, tar: string) {
    this.#tree = tree;
    this.#runner = runner;
    this.#tar = tar;
  }

  async unpack(recipe: ToolRecipe, archives: readonly string[], target: string): Promise<void> {
    await this.#tree.empty(target);
    const leaveOut = recipe.leaveOut.map((pattern) => new RegExp(pattern));
    for (const [index, { take, into }] of recipe.downloads.entries()) {
      const folder = `${target}.${index}`;
      await this.#extract(archives[index], folder);
      for (const path of await this.#tree.list(folder)) {
        const wanted = `${into}${path.slice(take.length)}`;
        if (!path.startsWith(take) || leaveOut.some((pattern) => pattern.test(wanted))) continue;
        await mkdir(dirname(join(target, wanted)), { recursive: true });
        await rename(join(folder, path), join(target, wanted));
      }
      await this.#tree.remove(folder);
    }
    for (const [path, text] of Object.entries(recipe.adds)) {
      await mkdir(dirname(join(target, path)), { recursive: true });
      await writeFile(join(target, path), text);
    }
  }

  async #extract(archive: string, folder: string): Promise<void> {
    await this.#tree.empty(folder);
    if (!archive.endsWith('.zst')) return void await this.#runner.run(this.#tar, ['-xf', archive], folder);
    const plain = `${folder}.tar`;
    await pipeline(createReadStream(archive), createZstdDecompress(), createWriteStream(plain));
    await this.#runner.run(this.#tar, ['-xf', plain], folder);
    await this.#tree.remove(plain);
  }
}
