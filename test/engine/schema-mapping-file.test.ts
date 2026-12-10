import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isConfigError, type ConfigError } from '@/shared/errors.js';
import { loadSchemaMappingFromFile } from '@/engine/schema-mapping.js';

function writeFixture(name: string, content: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'zapgrant-schema-mapping-'));
  const file = path.join(dir, name);
  writeFileSync(file, content, 'utf8');
  return file;
}

describe('loadSchemaMappingFromFile', () => {
  it('resolves a partial config file onto the defaults, per-field', () => {
    const file = writeFixture(
      'mapping.json',
      JSON.stringify({ schema: 'zg_core', orgs: { table: 'organizations' } })
    );
    const mapping = loadSchemaMappingFromFile(file);
    expect(mapping.schema).toBe('zg_core');
    expect(mapping.orgs).toEqual({ table: 'organizations', id: 'id', name: 'name' });
    // Untouched tables fall back to their defaults.
    expect(mapping.departments).toEqual({ table: 'departments', id: 'id', name: 'name' });
  });

  it('throws ConfigError naming the path when the file does not exist', () => {
    try {
      loadSchemaMappingFromFile('/nonexistent/zapgrant.schema.json');
      expect.unreachable();
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
      expect((err as ConfigError).field).toContain('/nonexistent/zapgrant.schema.json');
    }
  });

  it('throws ConfigError naming the path on malformed JSON', () => {
    const file = writeFixture('bad.json', '{ not valid json');
    try {
      loadSchemaMappingFromFile(file);
      expect.unreachable();
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
      expect((err as ConfigError).field).toContain(file);
      expect((err as ConfigError).field).toContain('invalid JSON');
    }
  });

  it('throws ConfigError when the file does not contain a JSON object', () => {
    const file = writeFixture('array.json', '[1, 2, 3]');
    expect(() => loadSchemaMappingFromFile(file)).toThrow();
  });

  it('throws ConfigError naming the offending identifier found inside the file', () => {
    const file = writeFixture('invalid-ident.json', JSON.stringify({ orgs: { table: 'bad name' } }));
    try {
      loadSchemaMappingFromFile(file);
      expect.unreachable();
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
      expect((err as ConfigError).field).toContain('orgs.table');
    }
  });
});
