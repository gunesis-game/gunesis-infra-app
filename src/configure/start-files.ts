import { join } from 'node:path';
import type { TextFiles } from './text-files.ts';

/** What a new repo starts with. It is written once, and belongs to the author from then on. */
export class StartFiles {
  readonly #files: TextFiles;
  readonly #sourceDir: string;

  constructor(files: TextFiles, sourceDir: string) {
    this.#files = files;
    this.#sourceDir = sourceDir;
  }

  /** Leaves out what is there already. */
  write(dir: string): void {
    for (const name of this.#files.list(this.#sourceDir)) {
      // pnpm never packs a file called .gitignore.
      const target = join(dir, name === 'gitignore' ? '.gitignore' : name);
      if (!this.#files.exists(target)) this.#files.write(target, this.#files.read(join(this.#sourceDir, name)));
    }
  }
}
