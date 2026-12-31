/** Something that the finished tool has to do before it may be published. Paths can contain `{tool}` and `{scratch}`. */
export interface ToolCheck {
  readonly program: string;
  readonly options: readonly string[];
  /** What it has to write. */
  readonly says: string;
}
