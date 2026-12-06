import { runCli } from '../src/commands.ts';

runCli(process.argv.slice(2), undefined, 'node runes.cjs').then(code => {
  process.exitCode = code;
}).catch(error => {
  console.error(`Runes: ${error.message}`);
  process.exitCode = 2;
});
