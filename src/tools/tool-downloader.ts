import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FileTree } from '../shared/file-tree.ts';

/** Gets files from the internet, and only accepts exactly those that the recipe means. */
export class ToolDownloader {
  readonly #tree: FileTree;
  readonly #folder: string;

  constructor(tree: FileTree, folder: string) {
    this.#tree = tree;
    this.#folder = folder;
  }

  /** The paths of the files, in the same order. What is there already is not fetched again. */
  async fetch(files: readonly { readonly url: string; readonly sha256: string }[]): Promise<string[]> {
    await mkdir(this.#folder, { recursive: true });
    return Promise.all(files.map((file) => this.#one(file)));
  }

  async #one({ url, sha256 }: { readonly url: string; readonly sha256: string }): Promise<string> {
    const name = !url.startsWith('https://') ? sha256 : decodeURIComponent(new URL(url).pathname.split('/').at(-1)!);
    const target = join(this.#folder, name), partial = `${target}.partial`;
    if (existsSync(target) && await this.#tree.hash(target) === sha256) return target;
    const response = await fetch(url);
    if (!response.ok || response.body === null) throw new Error(`${url} answered with ${response.status}`);
    await pipeline(Readable.fromWeb(response.body as any), createWriteStream(partial));
    const found = await this.#tree.hash(partial);
    if (found !== sha256) throw new Error(`${name} is not the file that the recipe means: its SHA-256 is ${found}, and not ${sha256}`);
    await rename(partial, target);
    return target;
  }
}
