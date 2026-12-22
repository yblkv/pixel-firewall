import { Command } from 'commander';
import { getPackageVersion } from '../version.js';

// Built without parsing argv, so tests can inspect the program without starting
// a process.
export function createProgram(): Command {
  return new Command()
    .name('pixel-firewall')
    .description(
      'X-ray for web pages and screenshots: reveals text that humans cannot see but AI agents read.',
    )
    .version(getPackageVersion());
}
