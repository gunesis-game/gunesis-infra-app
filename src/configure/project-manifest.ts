import { join } from 'node:path';
import type { ProjectTools } from './project-tools.ts';
import type { TextFiles } from './text-files.ts';

/** What the project's apps need in package.json, besides what cf-infra-app sets there. */
export class ProjectManifest {
  readonly #files: TextFiles;
  readonly #tools: ProjectTools;
  readonly #scripts = {
    test: 'node --test test/*.test.ts',
    try: 'node node_modules/.pnpm-config/@gunesis-game/pnpm-plugin-gunesis-infra/cf-infra-app/pnpmfile.mjs',
  };

  constructor(files: TextFiles, tools: ProjectTools) {
    this.#files = files;
    this.#tools = tools;
  }

  /**
   * The apps have a host of their own, so each is at its root. The scripts are the author's once they are there. pnpm
   * reads the file after this, so it installs the tools in the same run.
   */
  apply(dir: string): void {
    const path = join(dir, 'package.json');
    const current = this.#files.read(path);
    const manifest = JSON.parse(current);
    const next = {
      ...this.#tools.apply(manifest, this.#withoutScope(manifest.name)),
      scripts: { ...this.#scripts, ...manifest.scripts },
      cfInfra: { ...manifest.cfInfra, pathUrl: 'https://app.invalid/' },
    };
    if (JSON.stringify(next) !== JSON.stringify(manifest)) this.#files.write(path, `${JSON.stringify(next, null, 2)}\n`);
  }

  check(dir: string): string[] {
    const { name, dependencies = {} } = JSON.parse(this.#files.read(join(dir, 'package.json')));
    const problems: string[] = [];
    // The name is also a part of the path of shared files.
    if (!/^(?=.{1,32}$)[a-z0-9]+(?:-[a-z0-9]+)*$/.test(this.#withoutScope(name))) {
      problems.push('the name in package.json, without its scope, must be at most 32 lowercase letters, digits and single hyphens');
    }
    // The number of a release is calculated from these, and must be the same on every PC.
    for (const [dependency, version] of Object.entries(dependencies)) {
      if (!this.#tools.known(dependency) && !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(String(version))) problems.push(`"${dependency}" in dependencies must have a fixed version, and not "${version}"; add it with --save-exact`);
    }
    return problems;
  }

  #withoutScope(name: unknown): string {
    return String(name ?? '').replace(/^@[^/]+\//, '');
  }
}
