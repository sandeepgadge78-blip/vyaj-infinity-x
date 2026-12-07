import {describe, expect, it} from 'vitest';
import {
  DEFAULT_DASHBOARD_WIDGETS,
  defaultPreferences,
  sanitizePreferences
} from '@vyaj/security';
import {
  BOTTOM_BARS,
  ENTERPRISE_MODULES,
  getPrimarySection,
  initialNavState,
  navTransition,
  ROOTS
} from '../apps/web/src/navigation/router.js';

describe('Enterprise Business OS UI, Themes, 16 Modules & Navigation Integration', () => {
  it('registers all 16 Enterprise Business Modules with valid RootIds', () => {
    expect(ENTERPRISE_MODULES.length).toBe(16);
    const rootSet = new Set<string>(ROOTS);
    for (const mod of ENTERPRISE_MODULES) {
      expect(rootSet.has(mod.root)).toBe(true);
      expect(['home', 'customers', 'transactions', 'reports', 'more']).toContain(mod.section);
    }
  });

  it('supports all 4 Enterprise Themes and preserves backward compatibility', () => {
    const def = defaultPreferences();
    expect(def.enterpriseTheme).toBe('midnight-enterprise');
    expect(DEFAULT_DASHBOARD_WIDGETS).toContain('annualChart');

    const gold = sanitizePreferences({enterpriseTheme: 'royal-black-gold'});
    expect(gold.enterpriseTheme).toBe('royal-black-gold');
    expect(gold.theme).toBe('dark');

    const light = sanitizePreferences({enterpriseTheme: 'professional-light'});
    expect(light.enterpriseTheme).toBe('professional-light');
    expect(light.theme).toBe('light');

    const emerald = sanitizePreferences({enterpriseTheme: 'emerald-business'});
    expect(emerald.enterpriseTheme).toBe('emerald-business');
    expect(emerald.theme).toBe('dark');
  });

  it('prevents duplicate route transitions and maps every module to primary 5-tab sections', () => {
    let state = initialNavState();
    state = navTransition(state, {type: 'unlock'}).state;

    const first = navTransition(state, {type: 'root', id: 'capital'}).state;
    const duplicate = navTransition(first, {type: 'root', id: 'capital'}).state;
    expect(duplicate).toBe(first);
    expect(getPrimarySection(first.screen)).toBe('more');

    const backHome = navTransition(first, {type: 'back'});
    expect(backHome.state.screen).toEqual({kind: 'root', id: 'home'});
    expect(BOTTOM_BARS.advanced).toEqual(['home', 'customers', 'transactions', 'reports', 'hub']);
  });
});
