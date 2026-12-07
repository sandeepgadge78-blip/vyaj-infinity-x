// Single canonical router & lifecycle state machine — prevents legacy stale modal/Back history replay.

export const ROOTS = [
  'home',
  'months',
  'customers',
  'collection',
  'reports',
  'more',
  'day',
  'udhaari',
  'cashbook',
  'new',
  'calculator',
  'smart',
  'guardian',
  'cloud'
] as const;

export type RootId = (typeof ROOTS)[number];
export type NavLayout = 'classic' | 'advanced' | 'business';
export type CustomerTab = 'accounts' | 'principal' | 'promises' | 'tools';
export type OverlayId = 'menu' | 'notifications' | 'customer-tools';

export type Screen =
  | Readonly<{kind: 'root'; id: RootId}>
  | Readonly<{kind: 'customer'; id: string; tab: CustomerTab}>;

export interface NavState {
  readonly screen: Screen;
  readonly overlay: OverlayId | null;
  readonly locked: boolean;
  readonly layout: NavLayout;
  readonly privacyMode: boolean;
}

export type NavAction =
  | Readonly<{type: 'root'; id: RootId}>
  | Readonly<{type: 'customer'; id: string}>
  | Readonly<{type: 'tab'; tab: CustomerTab}>
  | Readonly<{type: 'overlay'; id: OverlayId}>
  | Readonly<{type: 'close'}>
  | Readonly<{type: 'back'}>
  | Readonly<{type: 'layout'; layout: NavLayout}>
  | Readonly<{type: 'privacy'}>
  | Readonly<{type: 'lock'}>
  | Readonly<{type: 'unlock'}>;

export const BOTTOM_BARS: Readonly<Record<NavLayout, readonly RootId[]>> = Object.freeze({
  classic: Object.freeze(['home', 'months', 'new', 'cashbook', 'collection'] as const),
  advanced: Object.freeze(['home', 'customers', 'collection', 'reports', 'more'] as const),
  business: Object.freeze(['home', 'day', 'new', 'udhaari', 'cashbook'] as const)
});

export interface MenuGroup {
  readonly id: string;
  readonly label: string;
  readonly items: readonly Readonly<{label: string; root: RootId; phase: string}>[];
}

export const NINE_MENU_GROUPS: readonly MenuGroup[] = Object.freeze([
  {id: 'g1', label: '१. मुख्य डॅशबोर्ड व दैनंदिन कामकाज', items: [{label: 'होम डॅशबोर्ड', root: 'home', phase: 'P1'}, {label: 'दिवस हिशोब (Day)', root: 'day', phase: 'P2'}]},
  {id: 'g2', label: '२. ग्राहक व जामीनदार 360', items: [{label: 'ग्राहक यादी (Customer 360)', root: 'customers', phase: 'P2'}, {label: 'नवीन खाते / ग्राहक', root: 'new', phase: 'P2'}]},
  {id: 'g3', label: '३. वसुली, मुद्दल व उधारी', items: [{label: 'व्याज वसुली (Collection)', root: 'collection', phase: 'P2'}, {label: 'उधारी वही (Udhaari)', root: 'udhaari', phase: 'P2'}]},
  {id: 'g4', label: '४. महिना नोंदी व क्लोजिंग', items: [{label: 'महिनावार नोंदी (Months)', root: 'months', phase: 'P3'}]},
  {id: 'g5', label: '५. कॅशबुक व बँक ताळमेळ', items: [{label: 'कॅशबुक व बँक (Cashbook)', root: 'cashbook', phase: 'P3'}]},
  {id: 'g6', label: '६. रिपोर्ट्स (PDF / Excel)', items: [{label: 'मास्टर रिपोर्ट्स (A4 / XLSX)', root: 'reports', phase: 'P3'}]},
  {id: 'g7', label: '७. कॅल्क्युलेटर व स्मार्ट साधने', items: [{label: 'व्याज व EMI कॅल्क्युलेटर', root: 'calculator', phase: 'P1'}, {label: 'स्मार्ट SMS / रिमाइंडर / Ageing', root: 'smart', phase: 'P4'}]},
  {id: 'g8', label: '८. क्लाउड, Drive 3-Tier बॅकअप व Android', items: [{label: 'Google Drive / Firebase / Android', root: 'cloud', phase: 'P5'}, {label: 'व्हॉल्ट व सेटिंग्ज', root: 'more', phase: 'P4'}]},
  {id: 'g9', label: '९. सुरक्षा, गार्डियन व Time Machine', items: [{label: 'गार्डियन ऑडिट व रिस्टोअर', root: 'guardian', phase: 'P4'}]}
]);

const home = (): Screen => ({kind: 'root', id: 'home'});

export function initialNavState(): NavState {
  return {screen: home(), overlay: null, locked: true, layout: 'advanced', privacyMode: false};
}

export function navTransition(s: NavState, a: NavAction): Readonly<{state: NavState; effect: 'none' | 'exit-request' | 'unlock-required'}> {
  if (a.type === 'lock') return {state: {...s, screen: home(), overlay: null, locked: true}, effect: 'none'};
  if (a.type === 'unlock') return {state: {...s, screen: home(), overlay: null, locked: false}, effect: 'none'};
  if (s.locked) return {state: s, effect: 'unlock-required'};

  switch (a.type) {
    case 'privacy':
      return {state: {...s, privacyMode: !s.privacyMode}, effect: 'none'};
    case 'root':
      return {state: {...s, screen: {kind: 'root', id: a.id}, overlay: null}, effect: 'none'};
    case 'customer':
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(a.id)) return {state: s, effect: 'none'};
      return {state: {...s, screen: {kind: 'customer', id: a.id, tab: 'accounts'}, overlay: null}, effect: 'none'};
    case 'tab':
      if (s.screen.kind !== 'customer') return {state: s, effect: 'none'};
      return {state: {...s, screen: {...s.screen, tab: a.tab}, overlay: null}, effect: 'none'};
    case 'overlay':
      if (a.id === 'customer-tools' && s.screen.kind !== 'customer') return {state: s, effect: 'none'};
      return {state: {...s, overlay: a.id}, effect: 'none'};
    case 'close':
      return {state: {...s, overlay: null}, effect: 'none'};
    case 'layout':
      return {state: {...s, layout: a.layout, screen: home(), overlay: null}, effect: 'none'};
    case 'back':
      if (s.overlay !== null) return {state: {...s, overlay: null}, effect: 'none'};
      if (s.screen.kind === 'customer') return {state: {...s, screen: {kind: 'root', id: 'customers'}}, effect: 'none'};
      if (s.screen.id !== 'home') return {state: {...s, screen: home()}, effect: 'none'};
      return {state: s, effect: 'exit-request'};
  }
}
