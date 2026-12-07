// Adaptive Feature Manager, Operating Modes (Simple / Pro / Enterprise 360),
// 4-Theme Enterprise Design System, Custom Dashboard Widget Layout, and Weekly Backup Snooze.
// Non-financial device-local presentation settings only; NEVER disables security/validation guards.

export type OperatingMode = 'simple' | 'pro' | 'enterprise360';
export type ThemeMode = 'dark' | 'light';
export type EnterpriseThemeId =
  | 'midnight-enterprise'
  | 'royal-black-gold'
  | 'professional-light'
  | 'emerald-business';

export type FeatureFlagKey =
  | 'udhaari'
  | 'monthActivity'
  | 'cashbook'
  | 'bankingControls'
  | 'analyticsAndHealth'
  | 'guardianFull'
  | 'timeMachine'
  | 'versionCompare'
  | 'voiceAndOcr'
  | 'documentsVault';

export const ALWAYS_ON_GUARDS = Object.freeze({
  securityPinAndAuth: true,
  financialValidation: true,
  duplicateProtection: true,
  backupAndAudit: true
} as const);

export const MODE_PRESETS: Readonly<Record<OperatingMode, Readonly<{labelMr: string; descMr: string; features: Readonly<Record<FeatureFlagKey, boolean>>}>>> = Object.freeze({
  simple: Object.freeze({
    labelMr: 'Simple',
    descMr: 'स्वच्छ दैनंदिन हिशोब (डॅशबोर्ड, ग्राहक, वसुली, उधारी, PDF)',
    features: Object.freeze({
      udhaari: true,
      monthActivity: true,
      cashbook: false,
      bankingControls: false,
      analyticsAndHealth: false,
      guardianFull: false,
      timeMachine: false,
      versionCompare: false,
      voiceAndOcr: false,
      documentsVault: false
    })
  }),
  pro: Object.freeze({
    labelMr: 'Pro',
    descMr: 'व्यवसाय व्यवस्थापन (कॅशबुक, बँक ताळमेळ, डॉक्युमेंट्स, Analytics)',
    features: Object.freeze({
      udhaari: true,
      monthActivity: true,
      cashbook: true,
      bankingControls: true,
      analyticsAndHealth: true,
      guardianFull: true,
      timeMachine: false,
      versionCompare: true,
      voiceAndOcr: true,
      documentsVault: true
    })
  }),
  enterprise360: Object.freeze({
    labelMr: 'Enterprise 360',
    descMr: 'संपूर्ण बँकिंग कंट्रोल (सर्व फीचर्स, Time Machine, OCR/Voice, Guard, Cloud)',
    features: Object.freeze({
      udhaari: true,
      monthActivity: true,
      cashbook: true,
      bankingControls: true,
      analyticsAndHealth: true,
      guardianFull: true,
      timeMachine: true,
      versionCompare: true,
      voiceAndOcr: true,
      documentsVault: true
    })
  })
});

export type DashboardWidgetId = 'kpis' | 'dualRings' | 'annualChart' | 'healthScore' | 'alerts' | 'quickActions';

export const DEFAULT_DASHBOARD_WIDGETS: readonly DashboardWidgetId[] = Object.freeze([
  'quickActions',
  'kpis',
  'dualRings',
  'annualChart',
  'healthScore',
  'alerts'
]);

export interface AppPreferences {
  readonly mode: OperatingMode;
  readonly theme: ThemeMode;
  readonly enterpriseTheme: EnterpriseThemeId;
  readonly overrides: Readonly<Partial<Record<FeatureFlagKey, boolean>>>;
  readonly widgetOrder: readonly DashboardWidgetId[];
  readonly hiddenWidgets: readonly DashboardWidgetId[];
  readonly weeklyReminderSnoozeUntil: number;
  readonly autoLockMinutes: 1 | 2 | 5 | 10;
}

const STORAGE_KEY = 'vyaj-infinity-x-prefs-v2';

export function defaultPreferences(): AppPreferences {
  return Object.freeze({
    mode: 'enterprise360',
    theme: 'dark',
    enterpriseTheme: 'midnight-enterprise',
    overrides: Object.freeze({}),
    widgetOrder: DEFAULT_DASHBOARD_WIDGETS,
    hiddenWidgets: Object.freeze([]),
    weeklyReminderSnoozeUntil: 0,
    autoLockMinutes: 5
  });
}

export function isFeatureActive(prefs: AppPreferences, key: FeatureFlagKey): boolean {
  if (Object.prototype.hasOwnProperty.call(prefs.overrides, key)) {
    return Boolean(prefs.overrides[key]);
  }
  return MODE_PRESETS[prefs.mode].features[key];
}

const VALID_ENTERPRISE_THEMES = new Set<EnterpriseThemeId>([
  'midnight-enterprise',
  'royal-black-gold',
  'professional-light',
  'emerald-business'
]);

export function sanitizePreferences(raw: unknown): AppPreferences {
  const def = defaultPreferences();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return def;
  const obj = raw as Record<string, unknown>;
  const mode: OperatingMode = obj['mode'] === 'simple' || obj['mode'] === 'pro' || obj['mode'] === 'enterprise360'
    ? obj['mode']
    : def.mode;

  const rawEntTheme = obj['enterpriseTheme'];
  let enterpriseTheme: EnterpriseThemeId =
    typeof rawEntTheme === 'string' && VALID_ENTERPRISE_THEMES.has(rawEntTheme as EnterpriseThemeId)
      ? (rawEntTheme as EnterpriseThemeId)
      : obj['theme'] === 'light'
        ? 'professional-light'
        : 'midnight-enterprise';

  const theme: ThemeMode =
    enterpriseTheme === 'professional-light' || obj['theme'] === 'light' ? 'light' : 'dark';
  if (obj['theme'] === 'light' && rawEntTheme === undefined) {
    enterpriseTheme = 'professional-light';
  }

  const validKeys = new Set<string>(Object.keys(MODE_PRESETS.enterprise360.features));
  const overrides: Partial<Record<FeatureFlagKey, boolean>> = {};
  if (obj['overrides'] && typeof obj['overrides'] === 'object' && !Array.isArray(obj['overrides'])) {
    for (const [k, v] of Object.entries(obj['overrides'] as Record<string, unknown>)) {
      if (validKeys.has(k) && typeof v === 'boolean') {
        overrides[k as FeatureFlagKey] = v;
      }
    }
  }

  const validWidgets = new Set<string>(DEFAULT_DASHBOARD_WIDGETS);
  let widgetOrder: DashboardWidgetId[] = [...DEFAULT_DASHBOARD_WIDGETS];
  if (Array.isArray(obj['widgetOrder'])) {
    const clean = obj['widgetOrder'].filter((w): w is DashboardWidgetId => typeof w === 'string' && validWidgets.has(w));
    const unique = [...new Set(clean)];
    for (const w of DEFAULT_DASHBOARD_WIDGETS) {
      if (!unique.includes(w)) unique.push(w);
    }
    widgetOrder = unique;
  }

  const hiddenWidgets: DashboardWidgetId[] = Array.isArray(obj['hiddenWidgets'])
    ? [...new Set(obj['hiddenWidgets'].filter((w): w is DashboardWidgetId => typeof w === 'string' && validWidgets.has(w)))]
    : [];

  const snooze = typeof obj['weeklyReminderSnoozeUntil'] === 'number' && Number.isFinite(obj['weeklyReminderSnoozeUntil'])
    ? obj['weeklyReminderSnoozeUntil']
    : 0;
  const rawLock = obj['autoLockMinutes'];
  const autoLockMinutes: 1 | 2 | 5 | 10 = rawLock === 1 || rawLock === 2 || rawLock === 5 || rawLock === 10 ? rawLock : 5;

  return Object.freeze({
    mode,
    theme,
    enterpriseTheme,
    overrides: Object.freeze(overrides),
    widgetOrder: Object.freeze(widgetOrder),
    hiddenWidgets: Object.freeze(hiddenWidgets),
    weeklyReminderSnoozeUntil: snooze,
    autoLockMinutes
  });
}

export function loadAppPreferences(): AppPreferences {
  try {
    if (typeof localStorage === 'undefined') return defaultPreferences();
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw || raw.length > 4096) return defaultPreferences();
    return sanitizePreferences(JSON.parse(raw));
  } catch {
    return defaultPreferences();
  }
}

export function saveAppPreferences(prefs: AppPreferences): AppPreferences {
  const clean = sanitizePreferences(prefs);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // quota fallback safely ignored
  }
  return clean;
}
