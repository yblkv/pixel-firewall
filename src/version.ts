import { readFileSync } from 'node:fs';

// Read from package.json so it stays the single source of truth.
// '../' works from both src/ and dist/, which sit at the same depth.
export function getPackageVersion(): string {
  const packageJsonText = readFileSync(new URL('../package.json', import.meta.url), 'utf-8');
  const packageJson: unknown = JSON.parse(packageJsonText);

  if (
    typeof packageJson !== 'object' ||
    packageJson === null ||
    !('version' in packageJson) ||
    typeof packageJson.version !== 'string'
  ) {
    throw new Error('package.json does not contain a string "version" field');
  }

  return packageJson.version;
}
