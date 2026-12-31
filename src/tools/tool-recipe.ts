import type { ToolCheck } from './tool-check.ts';
import type { ToolDownload } from './tool-download.ts';

/** What `tools/<name>.json` says about a tool: where it comes from, what is left out, and how it is checked. */
export interface ToolRecipe {
  readonly title: string;
  /** The version of the tool, and after the hyphen a number that goes up when the same version is packed in another way. */
  readonly version: string;
  /** As in `package.json`. */
  readonly license: string;
  readonly homepage: string;
  readonly downloads: readonly ToolDownload[];
  /** Regular expressions for paths that nobody needs. */
  readonly leaveOut: readonly string[];
  /** Texts that the downloads lack, by their path in the tool. */
  readonly adds: Readonly<Record<string, string>>;
  /** Other tools that the checks need, such as a compiler. They are in the devDependencies here, in the version for all apps. */
  readonly with?: readonly string[];
  /** Folders of the tool, or of one in `with`, that are on the path while it is checked. */
  readonly paths: readonly string[];
  /** Texts for the checks, by their path in `{scratch}`. */
  readonly samples: Readonly<Record<string, string>>;
  readonly checks: readonly ToolCheck[];
  /** The source, if the licence asks for it. It is offered in a release on GitHub. */
  readonly sources: readonly { readonly url: string; readonly sha256: string }[];
}
