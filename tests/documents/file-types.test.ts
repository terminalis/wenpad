import { expect, test } from 'vitest';
import { fileName, fileTypeForName, fileTypes } from '../../src/documents/file-types';

test('file types follow the name, and a file name adds the type extension to the title', () => {
  expect(fileTypes.map(t => t.id)).toHaveLength(8);
  expect(fileTypeForName('UPPER.YAML')).toBe('yaml');
  expect(fileName('Untitled file', 'typescript')).toBe('Untitled file.ts');
  expect(fileName('custom.xyz', 'unknown')).toBe('custom.xyz');
  expect(fileName('extensionless', 'unknown')).toBe('extensionless');
});
