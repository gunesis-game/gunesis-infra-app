/** The page of an app in a test root. */
export class Page {
  readonly #address: string;

  constructor(origin: string, name: string) {
    this.#address = name === '' ? origin : `${origin}/${name}`;
  }

  async text(): Promise<string> {
    return (await fetch(`${this.#address}/content`)).text();
  }

  /** Presses a button, and returns the status of the answer. */
  async press(path: string, headers: Record<string, string> = {}, body?: string): Promise<number> {
    return (await fetch(`${this.#address}/${path}`, { method: 'POST', redirect: 'manual', headers, body: body ?? null })).status;
  }
}
