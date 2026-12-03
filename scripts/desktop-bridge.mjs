import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { runCli } from '../src/commands.ts';

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (['proposal', 'scan', 'validate', 'graph', '--version', '--help', '-h'].includes(command)) {
    process.exitCode = await runCli([command, ...args]);
  } else if (command === 'licenses') {
    const directory = path.dirname(path.resolve(process.argv[1]));
    process.stdout.write(await readFile(path.join(directory, 'THIRD-PARTY-NOTICES.txt'), 'utf8'));
  } else {
    // The viewer sends the same argv/stdin protocol as the development bridge.
    await import('../src/workspace-bridge.ts');
  }
}

main().catch((error) => {
  console.error(`Runes: ${error.message}`);
  process.exitCode = 2;
});
