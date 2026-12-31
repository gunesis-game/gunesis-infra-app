import { join } from 'node:path';
import type { TextFiles } from './text-files.ts';

/** Remembers, inside a configured repo, which files were written to it and the hash of each, so that a later version can clean up. */
export class AppliedRecord {
  readonly #files: TextFiles;
  readonly #path: string;

  constructor(files: TextFiles, path: string) {
    this.#files = files;
    this.#path = path;
  }

  read(dir: string): Record<string, string> | undefined {
    const path = join(dir, this.#path);
    if (!this.#files.exists(path)) return undefined;
    let value: { files?: unknown } | null = null;
    try {
      value = JSON.parse(this.#files.read(path));
    } catch {
      // Refused below.
    }
    const files = value?.files;
    if (!this.#isRecord(files)) throw new Error(`gunesis-infra-app: ${this.#path} is damaged; restore it from version control`);
    return files;
  }

  write(dir: string, files: Record<string, string>): void {
    this.#files.write(join(dir, this.#path), `${JSON.stringify({ files }, null, 2)}\n`);
  }

  /** Paths are checked strictly, because cleaning up deletes the files that they name. */
  #isRecord(files: unknown): files is Record<string, string> {
    return files !== null && typeof files === 'object' && !Array.isArray(files) && Object.entries(files).every(([path, hash]) =>
      typeof hash === 'string' && path.split('/').every((part) => /^[\w.-]+$/.test(part) && !/^\.+$/.test(part)));
  }
}
