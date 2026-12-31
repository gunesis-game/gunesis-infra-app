export interface PageButton {
  readonly label: string;
  /** The name of the command that `ProjectApp.answer` gets when somebody presses it. */
  readonly command: string;
}
