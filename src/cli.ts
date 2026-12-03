#!/usr/bin/env node
import { runCli } from './commands.js';

runCli(process.argv.slice(2), async (root, options) => {
  const { startWorkspace } = await import('./workspace.js');
  const local = await startWorkspace(root, options);
  process.stdout.write(`Runes workspace: ${local.url}\n`);
  const stop = () => { void local.close(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    return await local.done;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}).then(code => {
  process.exitCode = code;
}).catch((error: unknown) => {
  process.stderr.write(`Runes: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 2;
});
