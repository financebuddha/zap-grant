import type { PartialSchemaMapping } from '#engine/schema-mapping.js';
import type { Logger } from '#shared/types.js';

/**
 * The plain data an app passes into {@link enforce}. The library reads only
 * `userId` and `orgId`; it never reads headers, cookies, or sockets itself.
 */
export interface EnforceContext {
  userId: string;
  orgId: string;
  [extra: string]: unknown;
}

/** Maps an app-defined endpoint key to the module/action it requires. */
export type AccessMap = Record<string, [module: string, action: string]>;

export interface EnforceOptions {
  logger?: Logger;
  /** Table/column name overrides for pre-existing tables (Requirement 10). Omit to use the default names. */
  schemaMapping?: PartialSchemaMapping;
}
