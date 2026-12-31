/** A file, or a part of one that is too large for one package. */
export interface ToolPiece {
  readonly path: string;
  /** Such as `part1of3`, or undefined for a whole file. */
  readonly part?: string;
  readonly start: number;
  readonly end: number;
  /** Its size when it is compressed. */
  readonly packed: number;
}
