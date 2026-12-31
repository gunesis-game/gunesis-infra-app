export interface TestResult {
  readonly name: string;
  readonly ok: boolean;
  readonly seconds: number;
  /** What was wrong. */
  readonly why?: string;
}
