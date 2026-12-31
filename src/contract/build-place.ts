import type { ProgramResult } from './program-result.ts';
import type { ProgramSettings } from './program-settings.ts';

/** What `ProjectApp.build` gets. */
export interface BuildPlace {
  /** A copy of the app's files as they were when the build started. It does not change during a build. Do not write in it. */
  readonly files: string;
  /** A folder that stays from one build to the next, for what makes the next one quicker. */
  readonly workspace: string;
  /** An empty folder for what the build makes. It becomes the release if all tests pass. */
  readonly candidate: string;
  /** Aborted when the app has to stop. `run` ends its program by itself then. */
  readonly signal: AbortSignal;
  /** The folder with the files of the release of an app in `uses`. */
  release(app: string): string;
  /** The folder of a package in the `dependencies`. Its files must not be changed. */
  package(name: string): string;
  /**
   * The folder with the contents of all packages in the `dependencies` whose names start with this text, put together.
   * It is for what is too large for one package. Only what is in the folder `src` of each is taken.
   */
  joined(prefix: string): Promise<string>;
  /** Starts a program, which has to be in the list in `src/programs.ts`, and waits. Throws an error if it does not end well. */
  run(program: string, options: readonly string[], settings?: ProgramSettings): Promise<ProgramResult>;
  /** Writes a line in the log, which the page shows. */
  log(text: string): void;
}
