import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { startTestRoot } from '../pnpmfile.ts';

/** Repos, versions of this package and running apps, which are gone when the test ends. */
export class Fixtures {
  readonly #test: TestContext;
  readonly packageDir = join(import.meta.dirname, '..');

  constructor(test: TestContext) {
    this.#test = test;
  }

  temporaryDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'gunesis-infra-'));
    this.#test.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }));
    return dir;
  }

  /** An empty repo, as somebody makes it. */
  repo(name = 'sample', files: Record<string, string> = {}): string {
    const dir = this.temporaryDir();
    this.write(dir, { 'package.json': JSON.stringify({ name: `@gunesis-game/${name}`, version: '0.0.1' }), ...files });
    return dir;
  }

  write(dir: string, files: Record<string, string>): void {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
  }

  read(dir: string, name: string): string {
    return readFileSync(join(dir, name), 'utf8');
  }

  /** Runs the real pnpm hook of a version of this package, the current one by default. */
  async configure(dir: string, packageDir = this.packageDir): Promise<string> {
    const entry = ['pnpmfile.ts', 'pnpmfile.mjs'].map((name) => join(packageDir, name)).find((path) => existsSync(path))!;
    const { hooks } = await import(pathToFileURL(entry).href);
    hooks.updateConfig({ rootProjectManifestDir: dir });
    return dir;
  }

  /** A later version of this package, which has another shared file instead of one of the current ones. */
  nextVersion(): string {
    const dir = this.temporaryDir();
    for (const name of ['package.json', 'pnpmfile.ts', 'src', 'template', 'AGENTS.md', 'CLAUDE.md', 'node_modules']) cpSync(join(this.packageDir, name), join(dir, name), { recursive: true, dereference: true, filter: (path) => !/[\\/](\.pnpm|\.bin|\.pnpm-config)$/.test(path) });
    rmSync(join(dir, 'src/contract/page-button.ts'));
    this.write(dir, { 'src/contract/page-link.ts': 'export interface PageLink {\n  readonly label: string;\n}\n' });
    return dir;
  }

  /** Runs apps under the rules of the launcher. */
  async run(projects: string[], dataDir: string, user = 'u') {
    const root = await startTestRoot({ projects, port: 0, identity: { user, email: `${user}@example.test` }, dataDir, clear: false, freshInstances: false, gracePeriod: 8000 });
    let closed: Promise<void> | undefined;
    const close = (): Promise<void> => closed ??= root.close();
    this.#test.after(close);
    return { origin: root.origin as string, send: root.send.bind(root), close };
  }

  /** The data of another PC, which has the same shared files, and those of the user. */
  otherPc(dataDir: string, other = this.temporaryDir()): string {
    for (const name of ['.shared-files', '.user-files']) if (existsSync(join(dataDir, name))) {
      rmSync(join(other, name), { recursive: true, force: true });
      cpSync(join(dataDir, name), join(other, name), { recursive: true });
    }
    return other;
  }

  /** The folder that an app has for its work. */
  work(dataDir: string, name: string): string {
    return join(dataDir, '@gunesis-game', name, 'Work');
  }

  /** Waits until something is true, and says what was there instead if that does not happen. */
  async until<T>(look: () => Promise<T> | T, right: (found: T) => boolean, seconds = 30): Promise<T> {
    for (const end = Date.now() + seconds * 1000; ;) {
      const found = await look();
      if (right(found)) return found;
      if (Date.now() > end) throw new Error(`did not happen within ${seconds} seconds, but: ${typeof found === 'string' ? found : JSON.stringify(found, null, 1)}`);
      await wait(50);
    }
  }
}
