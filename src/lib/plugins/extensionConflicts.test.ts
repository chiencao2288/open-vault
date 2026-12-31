import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractClaimedExtensionsFromCode,
  findExtensionConflict,
  normalizeFileExtensions,
} from './extensionConflicts';

test('normalizeFileExtensions lowercases, prefixes dot, deduplicates', () => {
  assert.deepEqual(normalizeFileExtensions(['.MD', 'md', ' quote ', '*']), [
    '.md',
    '.quote',
    '*',
  ]);
});

test('extractClaimedExtensionsFromCode extracts extensions from registerFileView', () => {
  const code = `
    ctx.workspace.registerFileView({
      label: 'Quote Viewer',
      extensions: ['.quote', 'QT'],
      render() {}
    });
  `;
  assert.deepEqual(extractClaimedExtensionsFromCode(code), ['.quote', '.qt']);
});

test('findExtensionConflict blocks another plugin but ignores same plugin id', () => {
  const owners = [
    { pluginId: 'notebook-quote', pluginName: 'Notebook Quote', extensions: ['.quote'] },
  ];
  assert.equal(findExtensionConflict(['.md'], owners, 'other-plugin'), null);
  assert.equal(findExtensionConflict(['.quote'], owners, 'notebook-quote'), null);
  assert.deepEqual(findExtensionConflict(['quote'], owners, 'other-plugin'), {
    extension: '.quote',
    pluginId: 'notebook-quote',
    pluginName: 'Notebook Quote',
  });
});
