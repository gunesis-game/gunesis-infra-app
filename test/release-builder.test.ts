import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { TextFiles } from '../src/configure/text-files.ts';
import { ReleaseBuilder } from '../src/release/release-builder.ts';
import { Fixtures } from './fixtures.ts';

test('the built package sets up a repo exactly like the source', async (t) => {
  const fixtures = new Fixtures(t), output = join(fixtures.temporaryDir(), 'dist'), files = new TextFiles();
  new ReleaseBuilder(files, fixtures.packageDir, join(fixtures.packageDir, 'node_modules/@gunesis-game/pnpm-plugin-cf-infra'), output).build();
  const one = await fixtures.configure(fixtures.repo()), other = await fixtures.configure(fixtures.repo(), output);
  assert.deepEqual(files.list(other), files.list(one));
  for (const name of files.list(one)) assert.equal(fixtures.read(other, name), fixtures.read(one, name), name);

  const manifest = JSON.parse(fixtures.read(output, 'package.json'));
  assert.equal(manifest.private, undefined);
  assert.equal(manifest.devDependencies, undefined);
  const { check, startTestRoot } = await import(pathToFileURL(join(output, 'pnpmfile.mjs')).href);
  assert.deepEqual(check(other), []);
  assert.equal(typeof startTestRoot, 'function');
  // It must not find the one that is installed for development.
  assert.match(fixtures.read(output, 'pnpmfile.mjs'), /from '\.\/cf-infra-app\/pnpmfile\.mjs'/);
  assert.equal(execFileSync(process.execPath, ['-e', `import(${JSON.stringify(pathToFileURL(join(output, 'pnpmfile.mjs')).href)}).then((m) => console.log(typeof m.hooks.updateConfig))`], { encoding: 'utf8' }).trim(), 'function');
});
