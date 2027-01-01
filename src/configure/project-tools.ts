import type { TextFiles } from './text-files.ts';

/** Which tools each app gets as dependencies, such as the compiler. pnpm installs them like all others. */
export class ProjectTools {
  readonly #files: TextFiles;
  /** Has the version of each tool, and the tools of each app. */
  readonly #list: string;

  constructor(files: TextFiles, list: string) {
    this.#files = files;
    this.#list = list;
  }

  /** Returns the manifest with exactly the tools of this app, in the version that is the same for all apps. */
  apply(manifest: Record<string, unknown>, app: string): Record<string, unknown> {
    const { versions } = this.#read();
    const { dependencies, devDependencies, ...rest } = manifest as Record<string, Record<string, string> | undefined>;
    const wanted = Object.fromEntries(this.of(app).map((tool) => [tool, versions[tool]]));
    const next = this.#with(dependencies, wanted), development = this.#with(devDependencies, {});
    if (next === dependencies && development === devDependencies) return manifest;
    return { ...rest, ...(next && { dependencies: next }), ...(development && { devDependencies: development }) };
  }

  /** The tools of an app. */
  of(app: string): readonly string[] {
    return this.#read().apps[app] ?? [];
  }

  /** Also true for the pieces of a tool, which an app must not name itself. */
  known(dependency: string): boolean {
    return Object.keys(this.#read().versions).some((tool) => dependency === tool || (dependency.startsWith(`${tool}-`) && /^\d+$/.test(dependency.slice(tool.length + 1))));
  }

  /** The same object if nothing has to change, so that the order of the author stays. */
  #with(current: Record<string, string> | undefined, wanted: Record<string, string>): Record<string, string> | undefined {
    const tools = Object.entries(current ?? {}).filter(([name]) => this.known(name));
    if (tools.length === Object.keys(wanted).length && tools.every(([name, version]) => wanted[name] === version)) return current;
    const others = Object.entries(current ?? {}).filter(([name]) => !this.known(name));
    const next = [...others, ...Object.entries(wanted)].sort(([one], [other]) => one < other ? -1 : 1);
    return next.length === 0 ? undefined : Object.fromEntries(next);
  }

  #read(): { versions: Record<string, string>; apps: Record<string, string[]> } {
    return JSON.parse(this.#files.read(this.#list));
  }
}
