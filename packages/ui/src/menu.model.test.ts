/**
 * A menu's keys, as a person at a keyboard meets them.
 */

import { menuKey } from './menu.model';

describe('a key in an open menu', () => {
  it('Down from the button lands on the first item, then walks down and wraps', () => {
    expect(menuKey('ArrowDown', -1, 3)).toEqual({ type: 'focus', index: 0 });
    expect(menuKey('ArrowDown', 0, 3)).toEqual({ type: 'focus', index: 1 });
    expect(menuKey('ArrowDown', 2, 3)).toEqual({ type: 'focus', index: 0 });
  });

  it('Up from the button lands on the last item, then walks up and wraps', () => {
    expect(menuKey('ArrowUp', -1, 3)).toEqual({ type: 'focus', index: 2 });
    expect(menuKey('ArrowUp', 2, 3)).toEqual({ type: 'focus', index: 1 });
    expect(menuKey('ArrowUp', 0, 3)).toEqual({ type: 'focus', index: 2 });
  });

  it('Home and End go to the ends', () => {
    expect(menuKey('Home', 2, 3)).toEqual({ type: 'focus', index: 0 });
    expect(menuKey('End', 0, 3)).toEqual({ type: 'focus', index: 2 });
  });

  it('Escape closes and gives the focus back; Tab closes and moves on', () => {
    expect(menuKey('Escape', 1, 3)).toEqual({ type: 'close', returnFocus: true });
    expect(menuKey('Tab', 1, 3)).toEqual({ type: 'close', returnFocus: false });
  });

  it('a menu with nothing to choose still closes, and ignores the arrows', () => {
    expect(menuKey('ArrowDown', -1, 0)).toBeNull();
    expect(menuKey('Escape', -1, 0)).toEqual({ type: 'close', returnFocus: true });
  });

  it('leaves every other key to whatever has the focus', () => {
    expect(menuKey('Enter', 1, 3)).toBeNull();
    expect(menuKey('a', 1, 3)).toBeNull();
  });
});
