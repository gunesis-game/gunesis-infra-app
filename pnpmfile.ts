/**
 * Entry point that pnpm loads. It only creates the classes and connects them; all logic is in src/.
 * The build emits pnpmfile.mjs, with the released cf-infra-app in a folder beside it. Only Node built-ins may be used
 * otherwise: pnpm config dependencies cannot have dependencies of their own.
 */
import { join } from 'node:path';
import * as contract from '@gunesis-game/pnpm-plugin-cf-infra/pnpmfile.mjs';
import { AppliedRecord } from './src/configure/applied-record.ts';
import { ForbiddenFiles } from './src/configure/forbidden-files.ts';
import { ManagedFiles } from './src/configure/managed-files.ts';
import { ProjectClassFinder } from './src/configure/project-class-finder.ts';
import { ProjectConfigurer } from './src/configure/project-configurer.ts';
import { ProjectManifest } from './src/configure/project-manifest.ts';
import { ProjectTools } from './src/configure/project-tools.ts';
import { StartFiles } from './src/configure/start-files.ts';
import { TextFiles } from './src/configure/text-files.ts';

const files = new TextFiles();
const configurer = new ProjectConfigurer(
  new ManagedFiles(files, import.meta.dirname),
  new StartFiles(files, join(import.meta.dirname, 'template/start')),
  new AppliedRecord(files, 'config/gunesis.json'),
  new ProjectClassFinder(files),
  new ForbiddenFiles(files),
  new ProjectManifest(files, new ProjectTools(files, join(import.meta.dirname, 'template/tools.json'))),
  contract.hooks,
  files,
);

/** From cf-infra-app, unchanged: for the launcher, and for tests. */
export const { check, wiring, startTestRoot } = contract;

export const hooks = {
  updateConfig: (config: Record<string, unknown>) => configurer.updateConfig(config),
};
