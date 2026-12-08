import { createConfigError } from '@/shared/errors.js';

const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export function assertPolicyIdentifier(value: string, label: string): string {
  if (typeof value !== 'string' || !IDENTIFIER_PATTERN.test(value)) {
    throw createConfigError(label);
  }
  return value;
}

export function assertUuidLike(value: string, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw createConfigError(label);
  }
  return value;
}
