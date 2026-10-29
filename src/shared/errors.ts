/**
 * Thrown when a required piece of configuration is missing or invalid, e.g.
 * constructing the Postgres adapter without a pool.
 *
 * Extends only the built-in `Error` — never a framework-specific error base
 * (not `GraphQLError`, not an Express error-handler shape). Translating this
 * into a transport-specific response is the consumer's or an adapter's job.
 *
 * @example
 * throw new ConfigError('pool');
 */
export class ConfigError extends Error {
  constructor(public readonly field: string) {
    super(`Missing or invalid config: ${field}`);
    this.name = 'ConfigError';
  }
}

/**
 * Thrown by {@link enforce} when access is denied or an endpoint is not
 * mapped. Extends only the built-in `Error`.
 *
 * @example
 * throw new ForbiddenError('Mutation.updateCampaign');
 */
export class ForbiddenError extends Error {
  constructor(public readonly endpointKey?: string) {
    super(endpointKey ? `Forbidden: ${endpointKey}` : 'Forbidden');
    this.name = 'ForbiddenError';
  }
}
