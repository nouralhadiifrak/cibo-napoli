// Reads config.js (a browser file that sets window.APP_CONFIG) from Node.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function loadConfig(file = path.join(root, 'config.js')) {
  const sandbox = { window: {} };
  vm.runInNewContext(readFileSync(file, 'utf8'), sandbox, { filename: file });
  const C = sandbox.window.APP_CONFIG;
  if (!C) throw new Error('config.js must set window.APP_CONFIG');
  return C;
}
