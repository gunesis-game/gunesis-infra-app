/** The class of a repo that says what is different about its app. */
export interface ProjectClass {
  readonly name: string;
  /** Its path below src/, with forward slashes. */
  readonly file: string;
}
