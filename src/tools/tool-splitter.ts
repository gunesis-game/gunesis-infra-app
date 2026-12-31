import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { FileTree } from '../shared/file-tree.ts';
import type { ToolPiece } from './tool-piece.ts';

/** Divides the files of a tool so that each package stays below the limit of cf-infra. */
export class ToolSplitter {
  readonly #tree: FileTree;
  readonly #limit: number;
  readonly #compress = promisify(gzip);

  /** A package becomes slightly larger than its files together, so the limit has to be somewhat lower than the real one. */
  constructor(tree: FileTree, limit: number) {
    this.#tree = tree;
    this.#limit = limit;
  }

  async split(folder: string): Promise<ToolPiece[][]> {
    const pieces: ToolPiece[] = [];
    for (const path of await this.#tree.list(folder)) pieces.push(...await this.#cut(folder, path));
    // The largest first, each into the first package that has room.
    pieces.sort((one, other) => other.packed - one.packed || (one.path < other.path ? -1 : 1));
    const packages: { size: number; pieces: ToolPiece[] }[] = [];
    for (const piece of pieces) {
      let found = packages.find(({ size }) => size + piece.packed <= this.#limit);
      if (found === undefined) packages.push(found = { size: 0, pieces: [] });
      found.size += piece.packed;
      found.pieces.push(piece);
    }
    return packages.map((one) => one.pieces);
  }

  async #cut(folder: string, path: string): Promise<ToolPiece[]> {
    const content = await readFile(join(folder, path));
    const whole = (await this.#compress(content)).length;
    if (whole <= this.#limit) return [{ path, start: 0, end: content.length, packed: whole }];
    // Not every part compresses equally well, so more parts are tried until each fits.
    for (let count = Math.ceil(whole / this.#limit); ; count++) {
      const size = Math.ceil(content.length / count), parts: ToolPiece[] = [];
      for (let index = 0; index < count; index++) {
        const start = index * size, end = Math.min(content.length, start + size);
        parts.push({ path, part: `part${index + 1}of${count}`, start, end, packed: (await this.#compress(content.subarray(start, end))).length });
      }
      if (parts.every(({ packed }) => packed <= this.#limit)) return parts;
    }
  }
}
