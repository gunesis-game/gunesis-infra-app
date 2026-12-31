import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import type { TextFiles } from '../configure/text-files.ts';

/**
 * Builds the publishable package: JavaScript for pnpm to load, because Node does not strip types inside node_modules,
 * what is written into the repos as it is, and the released cf-infra-app in a folder of its own.
 */
export class ReleaseBuilder {
  readonly #files: TextFiles;
  readonly #packageDir: string;
  readonly #contractDir: string;
  readonly #outputDir: string;
  readonly #contractName = '@gunesis-game/pnpm-plugin-cf-infra';
  readonly #copied = ['src/contract', 'src/shared', 'template'];
  readonly #texts = ['AGENTS.md', 'CLAUDE.md', 'README.md', 'LICENSE'];

  constructor(files: TextFiles, packageDir: string, contractDir: string, outputDir: string) {
    this.#files = files;
    this.#packageDir = packageDir;
    this.#contractDir = contractDir;
    this.#outputDir = outputDir;
  }

  build(): void {
    const manifest = JSON.parse(this.#files.read(join(this.#packageDir, 'package.json')));
    this.#check(manifest);
    this.#files.removeDir(this.#outputDir);
    const code = this.#files.list(join(this.#packageDir, 'src/configure')).map((name) => `src/configure/${name}`);
    for (const name of ['pnpmfile.ts', ...code]) this.#write(name.replace(/\.ts$/, '.mjs'), this.#toJavaScript(this.#read(name)));
    for (const dir of this.#copied) for (const name of this.#files.list(join(this.#packageDir, dir))) this.#write(`${dir}/${name}`, this.#read(`${dir}/${name}`));
    for (const name of this.#texts) this.#write(name, this.#read(name));
    this.#files.copyDir(this.#contractDir, join(this.#outputDir, 'cf-infra-app'));
    this.#write('package.json', `${JSON.stringify(this.#published(manifest), null, 2)}\n`);
  }

  #check(manifest: Record<string, any>): void {
    if (!/^(?:@[\w.-]+\/)?pnpm-plugin-[\w.-]+$/.test(manifest.name ?? '')) throw new Error('gunesis-infra-app: pnpm only loads plugins named pnpm-plugin-* or @scope/pnpm-plugin-*');
    for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
      if (manifest[field] !== undefined) throw new Error(`gunesis-infra-app: a pnpm plugin must not have ${field}`);
    }
    const { version } = JSON.parse(this.#files.read(join(this.#contractDir, 'package.json')));
    const wanted = manifest.devDependencies?.[this.#contractName];
    if (version !== wanted) throw new Error(`gunesis-infra-app: cf-infra-app ${version} is installed, and package.json wants ${wanted}; install again`);
    for (const field of ['engines', 'packageManager']) {
      const inner = JSON.parse(this.#files.read(join(this.#contractDir, 'package.json')))[field];
      if (JSON.stringify(inner) !== JSON.stringify(manifest[field])) throw new Error(`gunesis-infra-app: "${field}" is not that of cf-infra-app, ${JSON.stringify(inner)}`);
    }
  }

  /** The repository itself stays private, so that only the built package can be published. */
  #published(manifest: Record<string, any>): Record<string, unknown> {
    const { private: _private, scripts: _scripts, devDependencies: _devDependencies, ...published } = manifest;
    return { ...published, files: ['pnpmfile.mjs', 'src', 'template', 'cf-infra-app', 'AGENTS.md', 'CLAUDE.md'] };
  }

  #toJavaScript(source: string): string {
    return stripTypeScriptTypes(source)
      .replace(/^(import .* from '\.{1,2}\/.*)\.ts';$/gm, "$1.mjs';")
      .replaceAll(`'${this.#contractName}/`, "'./cf-infra-app/");
  }

  #read(name: string): string {
    return this.#files.read(join(this.#packageDir, name));
  }

  #write(name: string, text: string): void {
    this.#files.write(join(this.#outputDir, name), text);
  }
}
