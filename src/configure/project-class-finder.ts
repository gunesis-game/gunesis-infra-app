import { join } from 'node:path';
import type { ProjectClass } from './project-class.ts';
import type { TextFiles } from './text-files.ts';

/** Finds the one class in src/ that implements ProjectApp. */
export class ProjectClassFinder {
  readonly #files: TextFiles;
  readonly #sourceDir = 'src';
  /** The shared files in src/ are written by this package. */
  readonly #shared = 'gunesis/';

  constructor(files: TextFiles) {
    this.#files = files;
  }

  find(dir: string): ProjectClass[] {
    const names = this.#files.list(join(dir, this.#sourceDir)).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.startsWith(this.#shared));
    return names.flatMap((file) => {
      const code = this.#withoutComments(this.#files.read(join(dir, this.#sourceDir, file)));
      return [...code.matchAll(/(?<![.\w$])export\s+class\s+([\w$]+)\s+(?:extends\s+[\w$.]+\s+)?implements\s+([\w$,\s]+?)\s*\{/g)]
        .filter(([, , implemented]) => implemented!.split(',').some((name) => name.trim() === 'ProjectApp'))
        .map(([, name]) => ({ name: name!, file }));
    });
  }

  #withoutComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  }
}
