const path = require('node:path');

if (process.argv[2] === 'serve') {
  const executable = process.platform === 'win32' ? 'runes-viewer.exe' : 'runes-viewer';
  process.env.RUNES_VIEWER_BIN = path.join(__dirname, 'bin', executable);
}
import('./cli.js');
