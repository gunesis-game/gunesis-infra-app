import type { ProjectTest } from './project-test.ts';

export interface PlacedTest extends ProjectTest {
  /** The folder that `{here}` stands for. */
  readonly here: string;
}
