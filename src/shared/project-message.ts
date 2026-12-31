/** What the project's apps send each other, as JSON. */
export interface ProjectMessage {
  /** Which form of messages the shared code of the sender uses. */
  readonly form: number;
  readonly from: string;
  /** The app that it is for, or undefined for all. */
  readonly to?: string;
  readonly kind: 'state' | 'release' | 'command' | 'query';
  readonly name?: string;
  readonly data?: unknown;
}
