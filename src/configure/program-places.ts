import { join } from 'node:path';
import type { ProjectTools } from './project-tools.ts';
import type { TextFiles } from './text-files.ts';

/**
 * Compares the programs that an app names with the folders that its tools are put together in. The launcher ends a
 * program that is not named by where it is, which no test of an app would notice.
 */
export class ProgramPlaces {
  readonly #files: TextFiles;
  readonly #tools: ProjectTools;

  constructor(files: TextFiles, tools: ProjectTools) {
    this.#files = files;
    this.#tools = tools;
  }

  check(dir: string): string[] {
    const path = join(dir, 'src/programs.ts');
    if (!this.#files.exists(path)) return [];
    const { name, dependencies = {} } = JSON.parse(this.#files.read(join(dir, 'package.json')));
    const there = new Set([...this.#tools.of(this.#withoutScope(String(name ?? ''))), ...Object.keys(dependencies)].map((tool) => this.#withoutScope(tool)));
    const named = new Set([...this.#files.read(path).matchAll(/'folder:Work\/packages\/([^/']+)\//g)].map(([, folder]) => folder!));
    return [...named].filter((folder) => !there.has(folder)).map((folder) =>
      `src/programs.ts names programs in "folder:Work/packages/${folder}/", but no tool of this app is there. ${there.size > 0 ? `They are in: ${[...there].sort().join(', ')}` : 'It has none'}`);
  }

  #withoutScope(name: string): string {
    return name.replace(/^@[^/]+\//, '');
  }
}
