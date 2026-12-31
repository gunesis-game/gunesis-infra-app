import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/** Runs a program to its end, without a shell, and returns what it wrote. */
export class ProgramRunner {
  readonly #execute = promisify(execFile);
  readonly #pnpm: string;

  /** Takes the path of pnpm, which pnpm gives to its scripts in `npm_execpath`. */
  constructor(pnpm = 'pnpm') {
    this.#pnpm = pnpm;
  }

  async run(program: string, options: readonly string[], folder: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
    const { stdout, stderr } = await this.#execute(program, options, { cwd: folder, env, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
    return stdout + stderr;
  }

  pnpm(options: readonly string[], folder: string): Promise<string> {
    return /\.[cm]?js$/.test(this.#pnpm) ? this.run(process.execPath, [this.#pnpm, ...options], folder) : this.run(this.#pnpm, options, folder);
  }
}
