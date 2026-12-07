import {describe, expect, it} from 'vitest';
import {BOTTOM_BARS, initialNavState, navTransition} from '../apps/web/src/navigation/router.js';

describe('Single-History Router & Lifecycle Guard', () => {
  it('blocks navigation while locked and survives 500 overlay back cycles cleanly', () => {
    let state = initialNavState();
    expect(navTransition(state, {type: 'root', id: 'customers'}).effect).toBe('unlock-required');
    state = navTransition(state, {type: 'unlock'}).state;
    expect(state.locked).toBe(false);

    for (let i = 0; i < 500; i++) {
      state = navTransition(state, {type: 'overlay', id: 'menu'}).state;
      expect(state.overlay).toBe('menu');
      state = navTransition(state, {type: 'back'}).state;
      expect(state.overlay).toBeNull();
    }
    expect(navTransition(state, {type: 'back'}).effect).toBe('exit-request');
    expect(Object.keys(BOTTOM_BARS)).toEqual(['classic', 'advanced', 'business']);
  });
});
