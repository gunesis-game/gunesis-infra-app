import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Text is always LF in memory: Git may check files out with CRLF, which must not count as a change. */
export class TextFiles {
  exists(path: string): boolean {
    return existsSync(path);
  }

  /** Lists the files below a folder, with forward slashes, without going into the folders with these names. A missing folder is empty. */
  list(dir: string, skipped: readonly string[] = [], below = ''): string[] {
    if (!existsSync(join(dir, below))) return [];
    return readdirSync(join(dir, below), { withFileTypes: true }).flatMap((entry) => {
      if (entry.isDirectory()) return skipped.includes(entry.name) ? [] : this.list(dir, skipped, `${below}${entry.name}/`);
      return entry.isFile() ? [`${below}${entry.name}`] : [];
    }).sort();
  }

  read(path: string): string {
    return readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
  }

  /** Leaves the file alone if its text is the same, and keeps its line endings if not. */
  write(path: string, text: string): void {
    const current = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
    if (current?.replaceAll('\r\n', '\n') === text) return;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, current?.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text);
  }

  remove(path: string): void {
    rmSync(path, { force: true });
  }

  removeDir(dir: string): void {
    rmSync(dir, { recursive: true, force: true });
  }

  copyDir(from: string, to: string): void {
    cpSync(from, to, { recursive: true, dereference: true });
  }

  hash(text: string): string {
    return createHash('sha256').update(text).digest('hex');
  }
}
