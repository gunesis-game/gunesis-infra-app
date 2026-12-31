import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { Fixtures } from './fixtures.ts';
import { Samples } from './samples.ts';

/** The launcher runs an app with access to its own folders only, and with an empty environment. A test root does not. */
test('an app works with the limits that the launcher sets', async (t) => {
  const fixtures = new Fixtures(t), dir = realpathSync.native(await new Samples(fixtures).core()), work = realpathSync.native(fixtures.temporaryDir());
  mkdirSync(join(work, 'files'));
  fixtures.write(work, { 'files/core.txt': 'one', 'files/tests.json': JSON.stringify([{ name: 'runs', program: 'secret.txt', seconds: 5, long: true }]) });
  const script = `
import { App } from ${JSON.stringify(pathToFileURL(join(dir, 'src/gunesis/app.ts')).href)};
import { writeFile } from 'node:fs/promises';
const work = ${JSON.stringify(work)}, identity = { user: 'u', email: 'u@example.test' };
const nothing = { list: async () => [], read: async () => undefined };
const app = new App({ get pathUrl() { return new URL('http://localhost/'); } }, { consume: async () => undefined }, { produce: async () => undefined }, { path: work }, {}, nothing, nothing, {});
const open = async () => (await app.handle({ request: new Request('http://localhost/'), identity })).text();
const until = async (right) => { for (let left = 100; left > 0; left--) { const text = await open(); if (right(text)) return text; await new Promise((resolve) => setTimeout(resolve, 100)); } throw new Error(await open()); };
const first = /<p>([0-9a-f]{16}), made/.exec(await until((text) => text.includes(', made')))[1];
await writeFile(work + '/files/core.txt', 'two');
await until((text) => text.includes(', made') && !text.includes(first + ', made'));
await app.beforeStop({ gracePeriod: 8000, identity, signal: new AbortController().signal });
console.log('ALL DONE');
process.exit(0);`;
  const { stdout } = await promisify(execFile)(process.execPath, [
    '--permission', `--allow-fs-read=${dir}`, `--allow-fs-read=${work}`, `--allow-fs-write=${work}`, '--allow-child-process',
    '--input-type=module', '-e', script,
  ], { cwd: dir, env: {}, timeout: 30_000 });
  assert.match(stdout, /ALL DONE/);
  assert.equal(readdirSync(join(work, 'releases')).length, 2);
  const { current } = JSON.parse(readFileSync(join(work, 'state.json'), 'utf8'));
  assert.equal(readFileSync(join(work, 'releases', current, 'files/public/core.txt'), 'utf8'), 'two');
});
