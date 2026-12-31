import { join } from 'node:path';
import type { FileTree } from '../shared/file-tree.ts';
import type { JsonFile } from '../shared/json-file.ts';
import type { ToolChecker } from './tool-checker.ts';
import type { ToolDownloader } from './tool-downloader.ts';
import type { ToolPacker } from './tool-packer.ts';
import type { ToolPublisher } from './tool-publisher.ts';
import type { ToolRecipe } from './tool-recipe.ts';
import type { ToolSplitter } from './tool-splitter.ts';
import type { ToolUnpacker } from './tool-unpacker.ts';

/** Makes the packages of one tool from its official downloads, and publishes what it made and checked. */
export class ToolMaker {
  readonly #name: string;
  readonly #recipe: ToolRecipe;
  readonly #folder: string;
  readonly #tree: FileTree;
  readonly #downloader: ToolDownloader;
  readonly #unpacker: ToolUnpacker;
  readonly #splitter: ToolSplitter;
  readonly #packer: ToolPacker;
  readonly #checker: ToolChecker;
  readonly #publisher: ToolPublisher;
  /** Only written when every check has passed, with the hash of each package. */
  readonly #made: JsonFile<{ version?: string; names: string[]; hashes: string[] }>;

  constructor(name: string, recipe: ToolRecipe, folder: string, tree: FileTree, downloader: ToolDownloader, unpacker: ToolUnpacker, splitter: ToolSplitter, packer: ToolPacker, checker: ToolChecker, publisher: ToolPublisher, made: JsonFile<{ version?: string; names: string[]; hashes: string[] }>) {
    this.#name = name;
    this.#recipe = recipe;
    this.#folder = folder;
    this.#tree = tree;
    this.#downloader = downloader;
    this.#unpacker = unpacker;
    this.#splitter = splitter;
    this.#packer = packer;
    this.#checker = checker;
    this.#publisher = publisher;
    this.#made = made;
  }

  async make(): Promise<void> {
    const recipe = this.#recipe, tool = join(this.#folder, 'tool'), packages = join(this.#folder, 'packages');
    // Also forgets what was made before.
    await this.#tree.empty(this.#folder);
    const archives = await this.#downloader.fetch(recipe.downloads);
    await this.#downloader.fetch(recipe.sources);
    console.log(`${archives.length + recipe.sources.length} downloads are as expected`);
    await this.#unpacker.unpack(recipe, archives, tool);
    const names = await this.#packer.pack(this.#name, recipe, tool, await this.#splitter.split(tool), packages);
    console.log(`Made ${names.length} packages`);
    await this.#checker.check(this.#name, recipe, tool, packages, names, join(this.#folder, 'check'));
    await this.#made.write({ version: recipe.version, names, hashes: await this.#hashes(packages) });
    console.log(`They work. When they are published, template/tools.json gives them to the apps: ${names.at(-1)} ${recipe.version}`);
  }

  async publish(): Promise<void> {
    const { version, names, hashes } = await this.#made.read(), packages = join(this.#folder, 'packages');
    if (version !== this.#recipe.version || JSON.stringify(hashes) !== JSON.stringify(await this.#hashes(packages))) throw new Error('these packages were not made and checked; make them first');
    await this.#publisher.publish(this.#name, this.#recipe, await this.#downloader.fetch(this.#recipe.sources), packages, names);
  }

  async #hashes(packages: string): Promise<string[]> {
    return (await this.#tree.describe(packages)).map(({ path, hash }) => `${path} ${hash}`);
  }
}
