import assert from 'node:assert/strict';
import test from 'node:test';
import { readdir, readFile } from 'node:fs/promises';

const sourceExtensions = new Set(['.css', '.html', '.js', '.jsx', '.json', '.scss', '.ts', '.tsx']);
const mojibake = /(?:â.|Ã.|Â.|ï¿½|\uFFFD)/u;

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const path = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, directory);
    if (entry.isDirectory()) return sourceFiles(path);
    return sourceExtensions.has(entry.name.slice(entry.name.lastIndexOf('.'))) ? [path] : [];
  }));
  return nested.flat();
}

test('frontend and backend source contain no common mojibake markers', async () => {
  const roots = [
    new URL('../src/', import.meta.url),
    new URL('../../backend/src/', import.meta.url),
    new URL('../index.html', import.meta.url),
  ];
  const files = await Promise.all(roots.map((root) => (
    root.pathname.endsWith('/') ? sourceFiles(root) : Promise.resolve([root])
  )));
  const issues = [];

  for (const file of files.flat()) {
    const content = await readFile(file, 'utf8');
    if (mojibake.test(content)) issues.push(file.pathname);
  }

  assert.deepEqual(issues, []);
});
