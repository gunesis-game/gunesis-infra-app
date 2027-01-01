import { join } from 'node:path';
import type { AppliedRecord } from './applied-record.ts';
import type { ForbiddenFiles } from './forbidden-files.ts';
import type { ManagedFiles } from './managed-files.ts';
import type { PnpmHooks } from './pnpm-hooks.ts';
import type { ProgramPlaces } from './program-places.ts';
import type { ProjectClassFinder } from './project-class-finder.ts';
import type { ProjectManifest } from './project-manifest.ts';
import type { StartFiles } from './start-files.ts';
import type { TextFiles } from './text-files.ts';

/** Configures the repo of a project app: first its own files, and then cf-infra-app does its whole work. */
export class ProjectConfigurer {
  readonly #managed: ManagedFiles;
  readonly #start: StartFiles;
  readonly #record: AppliedRecord;
  readonly #classes: ProjectClassFinder;
  readonly #forbidden: ForbiddenFiles;
  readonly #manifest: ProjectManifest;
  readonly #programs: ProgramPlaces;
  readonly #contract: PnpmHooks;
  readonly #files: TextFiles;

  constructor(
    managed: ManagedFiles,
    start: StartFiles,
    record: AppliedRecord,
    classes: ProjectClassFinder,
    forbidden: ForbiddenFiles,
    manifest: ProjectManifest,
    programs: ProgramPlaces,
    contract: PnpmHooks,
    files: TextFiles,
  ) {
    this.#managed = managed;
    this.#start = start;
    this.#record = record;
    this.#classes = classes;
    this.#forbidden = forbidden;
    this.#manifest = manifest;
    this.#programs = programs;
    this.#contract = contract;
    this.#files = files;
  }

  /** The pnpm hook. */
  updateConfig(config: Record<string, unknown>): Record<string, unknown> {
    const dir = config.rootProjectManifestDir ?? config.lockfileDir ?? config.dir;
    if (typeof dir !== 'string') throw new Error('gunesis-infra-app: pnpm did not provide the project directory');
    this.configure(dir);
    return this.#contract.updateConfig(config);
  }

  /** Throws if the repo breaks a rule. Nothing is written while it has changes that would be lost. */
  configure(dir: string): void {
    const previous = this.#record.read(dir);
    if (previous === undefined && this.#classes.find(dir).length === 0) this.#start.write(dir);
    const classes = this.#classes.find(dir);
    const problems = [...this.#forbidden.check(dir), ...this.#manifest.check(dir), ...this.#programs.check(dir)];
    if (classes.length === 0) problems.push('no class in src/ implements ProjectApp from config/gunesis/project-app.ts');
    if (classes.length > 1) problems.push(`only one class may implement ProjectApp, and not ${classes.map(({ name, file }) => `${name} in src/${file}`).join(' and ')}`);
    const [project] = classes;
    if (project !== undefined) {
      const next = this.#managed.load(project);
      const changed = this.#changed(dir, previous ?? {}, next);
      problems.push(...changed);
      if (changed.length === 0) this.#apply(dir, previous ?? {}, next);
    }
    if (problems.length > 0) throw new Error(`gunesis-infra-app: this repo is not a valid app of the project:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
    this.#manifest.apply(dir);
  }

  #changed(dir: string, previous: Record<string, string>, next: Map<string, string>): string[] {
    return [...new Set([...Object.keys(previous), ...next.keys()])].flatMap((path) => {
      if (!this.#files.exists(join(dir, path))) return [];
      const hash = this.#files.hash(this.#files.read(join(dir, path)));
      const text = next.get(path);
      if (hash === previous[path] || (text !== undefined && hash === this.#files.hash(text))) return [];
      return [`${path} was changed; it belongs to gunesis-infra-app. To restore it, delete it and install again`];
    });
  }

  #apply(dir: string, previous: Record<string, string>, next: Map<string, string>): void {
    for (const path of Object.keys(previous)) if (!next.has(path)) this.#files.remove(join(dir, path));
    for (const [path, text] of next) this.#files.write(join(dir, path), text);
    // Written last: if anything above fails, the next run still knows what to clean up.
    this.#record.write(dir, Object.fromEntries([...next].map(([path, text]) => [path, this.#files.hash(text)])));
  }
}
