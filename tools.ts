/**
 * Entry point of `pnpm run tools make <tool>` and `pnpm run tools publish <tool>`. It only creates the classes and
 * connects them; all logic is in src/tools/, and what is special about a tool is in tools/<tool>.json.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FileTree } from './src/shared/file-tree.ts';
import { JsonFile } from './src/shared/json-file.ts';
import { PackageFolders } from './src/shared/package-folders.ts';
import { ProgramRunner } from './src/tools/program-runner.ts';
import { ToolChecker } from './src/tools/tool-checker.ts';
import { ToolDownloader } from './src/tools/tool-downloader.ts';
import { ToolMaker } from './src/tools/tool-maker.ts';
import { ToolPacker } from './src/tools/tool-packer.ts';
import { ToolPublisher } from './src/tools/tool-publisher.ts';
import { ToolSplitter } from './src/tools/tool-splitter.ts';
import { ToolUnpacker } from './src/tools/tool-unpacker.ts';

const [task, name] = process.argv.slice(2);
if (!['make', 'publish'].includes(task) || !/^[a-z][a-z0-9]*$/.test(name ?? '')) throw new Error('use "make" or "publish", and the name of a file in tools/');

const here = import.meta.dirname, folder = join(here, 'out', name), work = join(folder, 'check'), windows = process.env.SystemRoot ?? 'C:\\Windows', tar = join(windows, 'System32', 'tar.exe');
/** Half of what Cloudflare accepts for a file, which is the limit of cf-infra. */
const limit = 12.5 * 1024 * 1024;
const tree = new FileTree(), runner = new ProgramRunner(process.env.npm_execpath);

const maker = new ToolMaker(
  name, JSON.parse(readFileSync(join(here, 'tools', `${name}.json`), 'utf8')), folder, tree,
  new ToolDownloader(tree, join(here, 'out', 'downloads')),
  new ToolUnpacker(tree, runner, tar),
  new ToolSplitter(tree, limit * 0.96),
  new ToolPacker(tree, runner, 'https://github.com/gunesis-game/gunesis-infra-app', limit),
  new ToolChecker(tree, runner, new PackageFolders(join(work, 'package.json'), work, tree, new JsonFile(join(work, 'joined.json'), {})), tar, windows),
  new ToolPublisher(runner, here, process.env.GITHUB_SHA ?? 'main'),
  new JsonFile(join(folder, 'made.json'), { names: [], hashes: [] }),
);
await (task === 'make' ? maker.make() : maker.publish());
