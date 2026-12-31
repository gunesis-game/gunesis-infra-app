/**
 * Something that the finished tool has to do before it may be published. Paths can
 * contain `{tool}` and `{scratch}`, and the name of another tool that the recipe has in `with`, such as `{gcc}`.
 * `{processors}` is how many files can be compiled at the same time.
 */
export interface ToolCheck {
  readonly program: string;
  readonly options: readonly string[];
  /** What it has to write. */
  readonly says: string;
}
