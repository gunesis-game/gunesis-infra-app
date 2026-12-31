/** A file from the official place of a tool. */
export interface ToolDownload {
  readonly url: string;
  readonly sha256: string;
  /** Only what is below this folder of the archive is used, such as `ucrt64/`. */
  readonly take: string;
  /** The folder of the tool that it goes into. Its own folder if it is empty. */
  readonly into: string;
}
