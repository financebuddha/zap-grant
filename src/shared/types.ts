/** Injected logger; defaults to {@link noopLogger}. Never pass secrets or connection strings to it. */
export interface Logger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

/* eslint-disable @typescript-eslint/no-empty-function -- intentional no-op default */
export const noopLogger: Logger = {
  debug() {},
  warn() {},
  error() {},
};
/* eslint-enable @typescript-eslint/no-empty-function */
