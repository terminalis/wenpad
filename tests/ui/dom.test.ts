import { expect, it } from 'vitest';
import { steppedIndex } from '../../src/ui/dom';

it('steps with the arrows, wrapping at both ends, and jumps with Home and End', () => {
  expect(steppedIndex('ArrowDown', 2, 3)).toBe(0);
  expect(steppedIndex('ArrowRight', 0, 3)).toBe(1);
  expect(steppedIndex('ArrowUp', 0, 3)).toBe(2);
  expect(steppedIndex('ArrowLeft', 2, 3)).toBe(1);
  expect(steppedIndex('Home', 2, 3)).toBe(0);
  expect(steppedIndex('End', 0, 3)).toBe(2);
  expect(steppedIndex('a', 0, 3)).toBeNull();
});
it('enters at the near end when no item is current', () => {
  expect(steppedIndex('ArrowDown', -1, 3)).toBe(0);
  expect(steppedIndex('ArrowUp', -1, 3)).toBe(2);
});
