import { expect, test } from 'vitest';
import { fileName, fileTypeForName, fileTypes, otherTs } from '../../src/documents/file-types';

test('a .ts file that is a Qt translation or a video is named as such; TypeScript and other files are not', () => {
  expect(otherTs('app_de.ts',
    '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE TS>\n<TS version="2.1" language="de">')).toBe('a Qt translation file');
  expect(otherTs('recording.ts', null)).toBe('a video file');
  expect(otherTs('main.ts', 'export const tag = "<TS>";')).toBeNull();
  expect(otherTs('notes.md', null)).toBeNull();
});

test('file types follow the name, and a file name adds the type extension to the title', () => {
  expect(fileTypes.map(t => t.id)).toHaveLength(8);
  expect(fileTypeForName('UPPER.YAML')).toBe('yaml');
  expect(fileName('Untitled file', 'typescript')).toBe('Untitled file.ts');
  expect(fileName('custom.xyz', 'unknown')).toBe('custom.xyz');
  expect(fileName('extensionless', 'unknown')).toBe('extensionless');
});
