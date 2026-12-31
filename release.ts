/** Entry point of `pnpm run build`. It only creates the classes and connects them; all logic is in src/. */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { TextFiles } from './src/configure/text-files.ts';
import { ReleaseBuilder } from './src/release/release-builder.ts';

const contractDir = dirname(createRequire(import.meta.url).resolve('@gunesis-game/pnpm-plugin-cf-infra/pnpmfile.mjs'));

new ReleaseBuilder(new TextFiles(), import.meta.dirname, contractDir, join(import.meta.dirname, 'dist')).build();
