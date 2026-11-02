/**
 * The only boundary core logic uses to reach a database. Implement this
 * against any driver — the Postgres adapter at `access-control/adapters/pg`
 * is one example, not a requirement.
 */
export interface DbAdapter {
  /**
   * Run a parameterized query and return its rows.
   * @param sql SQL text with positional placeholders ($1, $2, ...)
   * @param params Positional parameter values, in order
   */
  query<Row = Record<string, unknown>>(sql: string, params: unknown[]): Promise<Row[]>;
}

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
