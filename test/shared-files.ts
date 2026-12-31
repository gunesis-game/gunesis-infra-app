import { readFileSync, writeFileSync } from 'node:fs';

/** Imitates the files of a channel in memory, so that a test can change their age and who saved them. */
export class SharedFiles {
  readonly files = new Map<string, { content: Buffer; revision: string; savedBy: { user: string; email: string }; savedAt: Date }>();
  now = Date.now();
  /** Called before each change, to do something at just that moment. */
  before: (path: string) => void = () => {};
  #next = 0;

  context(user: string): any {
    return { identity: { user, email: `${user}@example.test` } };
  }

  async read(_context: unknown, path: string) {
    const file = this.files.get(path);
    return file && { text: file.content.toString('utf8'), revision: file.revision };
  }

  async write(context: any, path: string, text: string, revision?: string) {
    return this.#put(context, path, Buffer.from(text), revision);
  }

  async fetch(_context: unknown, path: string, target: string, maxBytes: number) {
    const file = this.files.get(path);
    if (file === undefined) return undefined;
    if (file.content.length > maxBytes) throw Object.assign(new Error('too large'), { reason: 'too-large' });
    writeFileSync(target, file.content);
    return file.revision;
  }

  async save(context: any, path: string, source: string, revision?: string) {
    return this.#put(context, path, readFileSync(source), revision);
  }

  async list() {
    return [...this.files].map(([path, { content, revision, savedBy, savedAt }]) => ({ path, size: content.length, revision, savedBy, savedAt }));
  }

  async remove(_context: unknown, path: string, revision: string) {
    if (this.files.get(path)?.revision !== revision) throw this.#changed();
    this.files.delete(path);
  }

  #put(context: any, path: string, content: Buffer, revision?: string): string {
    this.before(path);
    if (this.files.get(path)?.revision !== revision) throw this.#changed();
    const created = `r${this.#next++}`;
    this.files.set(path, { content, revision: created, savedBy: context.identity, savedAt: new Date(this.now) });
    return created;
  }

  #changed(): Error {
    return Object.assign(new Error('changed'), { reason: 'changed' });
  }
}
