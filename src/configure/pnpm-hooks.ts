/** What a pnpm plugin exports, as far as it is used here. */
export interface PnpmHooks {
  updateConfig(config: Record<string, unknown>): Record<string, unknown>;
}
