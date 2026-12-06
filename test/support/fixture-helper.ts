import fs from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020';

const FIXTURES_ROOT = path.resolve(__dirname, '../../../chilleast_core/test/fixtures');

export function readFixtureText(group: string, file: string): string {
  return fs.readFileSync(path.join(FIXTURES_ROOT, group, file), 'utf-8');
}

export function readFixtureBytes(group: string, file: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(FIXTURES_ROOT, group, file)));
}

export function readFixtureJson<T = unknown>(group: string, file: string): T {
  return JSON.parse(readFixtureText(group, file)) as T;
}

export function assertMatchesSchema(group: string, schemaFile: string, data: unknown): void {
  const schema = readFixtureJson<Record<string, unknown>>(group, schemaFile);
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  const valid = validate(data);
  if (!valid) {
    throw new Error(
      `Schema validation failed for ${group}/${schemaFile}: ${JSON.stringify(validate.errors, null, 2)}`,
    );
  }
}
