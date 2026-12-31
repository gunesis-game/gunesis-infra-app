import { readFileSync } from 'node:fs';
import { open, readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { FileTree } from './file-tree.ts';
import type { JsonFile } from './json-file.ts';

/** Finds the packages that were installed with the app, and puts together what is too large for one. */
export class PackageFolders {
  /** The package.json of the app. */
  readonly #manifest: string;
  readonly #folder: string;
  readonly #tree: FileTree;
  /** Which packages each folder was put together from. */
  readonly #record: JsonFile<Record<string, string>>;

  constructor(manifest: string, folder: string, tree: FileTree, record: JsonFile<Record<string, string>>) {
    this.#manifest = manifest;
    this.#folder = folder;
    this.#tree = tree;
    this.#record = record;
  }

  /** It does not change while the app runs. */
  app(): { name: string; version: string; dependencies: Record<string, string> } {
    const { name, version, dependencies = {} } = JSON.parse(readFileSync(this.#manifest, 'utf8'));
    return { name: name.replace(/^@[^/]+\//, ''), version, dependencies };
  }

  find(name: string): string {
    return dirname(createRequire(this.#manifest).resolve(`${name}/package.json`));
  }

  async joined(prefix: string): Promise<string> {
    const packages = Object.entries(this.app().dependencies).filter(([name]) => name.startsWith(prefix)).sort();
    if (packages.length === 0) throw new Error(`no package in the dependencies has a name that starts with ${prefix}`);
    const name = prefix.replace(/^@/, '').replaceAll(/[^\w-]+/g, '-').replace(/-+$/, '');
    const target = join(this.#folder, name), partial = `${target}.partial`, from = JSON.stringify(packages);
    const known = await this.#record.read();
    if (known[name] === from) return target;
    this.#checkPieces(prefix, packages.map(([one]) => one));
    await this.#tree.empty(partial);
    for (const [one] of packages) await this.#tree.copy(join(this.find(one), 'src'), partial);
    await this.#joinParts(partial);
    await this.#record.write({ ...known, [name]: '' });
    await this.#tree.remove(target);
    await this.#tree.move(partial, target);
    await this.#record.write({ ...known, [name]: from });
    return target;
  }

  /** A tool without one of its pieces can fail in ways that nobody understands. */
  #checkPieces(prefix: string, names: readonly string[]): void {
    const manifests = names.map((name) => JSON.parse(readFileSync(join(this.find(name), 'package.json'), 'utf8')));
    const pieces = manifests.find((manifest) => manifest.pieces !== undefined)?.pieces;
    if (pieces === undefined) return;
    if (pieces !== names.length) throw new Error(`${prefix} has ${pieces} packages, and ${names.length} are in the dependencies`);
    if (new Set(manifests.map(({ version }) => version)).size > 1) throw new Error(`the packages of ${prefix} do not have the same version`);
  }

  /** A file that is too large by itself comes in parts, such as `big.lib.part1of3`. */
  async #joinParts(folder: string): Promise<void> {
    for (const path of await this.#tree.list(folder)) {
      const [, name, count] = /^(.*)\.part1of(\d+)$/.exec(path) ?? [];
      if (name === undefined) continue;
      await using target = await open(join(folder, name), 'w');
      for (let index = 1; index <= Number(count); index++) {
        const part = join(folder, `${name}.part${index}of${count}`);
        await target.appendFile(await readFile(part));
        await this.#tree.remove(part);
      }
    }
    const left = (await readdir(folder, { recursive: true })).find((path) => /\.part\d+of\d+$/.test(path));
    if (left !== undefined) throw new Error(`the first part of ${left} is missing in its packages`);
  }
}
