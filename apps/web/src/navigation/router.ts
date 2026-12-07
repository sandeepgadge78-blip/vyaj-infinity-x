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
  'cloud',
  'capital',
  'interest',
  'transactions',
  'notes',
  'analytics',
  'security',
  'hub'
] as const;

export type RootId = (typeof ROOTS)[number];
export type NavLayout = 'classic' | 'advanced' | 'business';
export type PrimarySection = 'home' | 'customers' | 'transactions' | 'reports' | 'more';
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
  advanced: Object.freeze(['home', 'customers', 'transactions', 'reports', 'hub'] as const),
  business: Object.freeze(['home', 'day', 'new', 'udhaari', 'cashbook'] as const)
});

export interface EnterpriseModuleDescriptor {
  readonly id: string;
  readonly root: RootId;
  readonly section: PrimarySection;
  readonly icon: string;
  readonly titleMr: string;
  readonly titleEn: string;
  readonly descMr: string;
  readonly group: 'core' | 'operations' | 'governance';
}

export const ENTERPRISE_MODULES: readonly EnterpriseModuleDescriptor[] = Object.freeze([
  {id: 'dashboard', root: 'home', section: 'home', icon: '📊', titleMr: 'मुख्य डॅशबोर्ड', titleEn: 'Master Dashboard', descMr: 'संपूर्ण व्यवसाय स्थिती, KPI, आलेख आणि स्मार्ट अलर्ट्स', group: 'core'},
  {id: 'customers', root: 'customers', section: 'customers', icon: '👥', titleMr: 'ग्राहक व्यवस्थापन केंद्र', titleEn: 'Customer Management Center', descMr: 'ग्राहक यादी, Customer 360 प्रोफाईल, मुद्दल व थकबाकी', group: 'core'},
  {id: 'capital', root: 'capital', section: 'more', icon: '🏦', titleMr: 'भांडवल व्यवस्थापन केंद्र', titleEn: 'Capital Management Center', descMr: 'एकूण व्यवसाय भांडवल, गुंतवलेले मुद्दल व उपलब्ध रोकड/बँक', group: 'core'},
  {id: 'interest', root: 'interest', section: 'more', icon: '💹', titleMr: 'व्याज व्यवस्थापन केंद्र', titleEn: 'Interest Management Center', descMr: 'अपेक्षित व्याज, जमा व्याज, मासिक आकारणी व कॅल्क्युलेटर', group: 'core'},
  {id: 'collection', root: 'collection', section: 'transactions', icon: '💰', titleMr: 'वसुली व्यवस्थापन केंद्र', titleEn: 'Collection Management Center', descMr: 'जलद व्याज वसुली, थकबाकी व वायदा पाठपुरावा', group: 'operations'},
  {id: 'transactions', root: 'transactions', section: 'transactions', icon: '🧾', titleMr: 'व्यवहार केंद्र', titleEn: 'Transaction Center', descMr: 'सर्व कर्ज, व्याज जमा, उधारी व कॅशबुक व्यवहार नोंदवही', group: 'operations'},
  {id: 'daily', root: 'day', section: 'more', icon: '📅', titleMr: 'दिवस व्यवस्थापन (दिवस)', titleEn: 'Daily Management', descMr: 'दररोजचा जमा-खर्च, रोकड व बँक ताळमेळ', group: 'operations'},
  {id: 'notes', root: 'notes', section: 'more', icon: '📝', titleMr: 'स्मार्ट नोंदी (नोंदी)', titleEn: 'Smart Notes', descMr: 'ग्राहक निहाय टिपा, वचन नोंदी व व्हॉइस शोध', group: 'operations'},
  {id: 'monthly-closing', root: 'months', section: 'more', icon: '🔒', titleMr: 'मासिक क्लोजिंग केंद्र', titleEn: 'Monthly Closing Center', descMr: 'महिनावार नोंदी, पडताळणी व महिना लॉक नियंत्रण', group: 'governance'},
  {id: 'analytics', root: 'analytics', section: 'reports', icon: '📈', titleMr: 'व्यवसाय विश्लेषण केंद्र', titleEn: 'Business Analytics Center', descMr: 'Business Health Score, १२-महिन्यांचा कल व जोखीम विश्लेषण', group: 'governance'},
  {id: 'reports', root: 'reports', section: 'reports', icon: '📑', titleMr: 'अहवाल आणि एक्सपोर्ट केंद्र', titleEn: 'Reports & Export Center', descMr: 'A4 PDF पावत्या, Excel स्टेटमेंट्स व मासिक तक्ते', group: 'governance'},
  {id: 'reminders', root: 'smart', section: 'more', icon: '🔔', titleMr: 'सूचना आणि स्मरणपत्रे', titleEn: 'Notification & Reminder Center', descMr: 'हप्ता तारखा, थकबाकी अलर्ट, SMS/OCR व WhatsApp संदेश', group: 'operations'},
  {id: 'security', root: 'security', section: 'more', icon: '🛡️', titleMr: 'सुरक्षा आणि गोपनीयता', titleEn: 'Security & Privacy Center', descMr: 'PIN बदल, ऑटो-लॉक, बायोमेट्रिक व Read-Only संरक्षण', group: 'governance'},
  {id: 'backup-sync', root: 'cloud', section: 'more', icon: '☁️', titleMr: 'बॅकअप, रिस्टोअर आणि सिंक', titleEn: 'Backup, Restore & Sync Center', descMr: 'Firebase Live Sync, Google Drive 3-Tier व .vyajbkp बॅकअप', group: 'governance'},
  {id: 'audit', root: 'guardian', section: 'more', icon: '🔍', titleMr: 'ऑडिट आणि अ‍ॅक्टिव्हिटी केंद्र', titleEn: 'Audit & Activity Center', descMr: 'अपरिवर्तनीय Audit Log, Time Machine व ३९ सेल्फ-टेस्ट्स', group: 'governance'},
  {id: 'settings', root: 'more', section: 'more', icon: '⚙️', titleMr: 'प्रगत सेटिंग्ज केंद्र', titleEn: 'Advanced Settings Center', descMr: '४ एंटरप्राइझ थीम्स, ऑपरेटिंग मोड्स, विजेट्स व प्रोफाईल', group: 'governance'}
]);

export function getPrimarySection(screen: Screen): PrimarySection {
  if (screen.kind === 'customer') return 'customers';
  const mod = ENTERPRISE_MODULES.find(m => m.root === screen.id);
  return mod ? mod.section : 'more';
}

export interface MenuGroup {
  readonly id: string;
  readonly label: string;
  readonly items: readonly Readonly<{label: string; root: RootId; phase: string}>[];
}

export const NINE_MENU_GROUPS: readonly MenuGroup[] = Object.freeze([
  {id: 'g1', label: '१. मुख्य डॅशबोर्ड व दैनंदिन कामकाज', items: [{label: 'होम डॅशबोर्ड', root: 'home', phase: 'P1'}, {label: 'दिवस हिशोब (Day)', root: 'day', phase: 'P2'}]},
  {id: 'g2', label: '२. ग्राहक व जामीनदार 360', items: [{label: 'ग्राहक यादी (Customer 360)', root: 'customers', phase: 'P2'}, {label: 'नवीन खाते / ग्राहक', root: 'new', phase: 'P2'}]},
  {id: 'g3', label: '३. वसुली, भांडवल व उधारी', items: [{label: 'व्याज वसुली (Collection)', root: 'collection', phase: 'P2'}, {label: 'सर्व व्यवहार केंद्र', root: 'transactions', phase: 'P2'}, {label: 'भांडवल व व्याज केंद्र', root: 'capital', phase: 'P2'}, {label: 'उधारी वही (Udhaari)', root: 'udhaari', phase: 'P2'}]},
  {id: 'g4', label: '४. महिना नोंदी व क्लोजिंग', items: [{label: 'महिनावार नोंदी (Months)', root: 'months', phase: 'P3'}]},
  {id: 'g5', label: '५. कॅशबुक व बँक ताळमेळ', items: [{label: 'कॅशबुक व बँक (Cashbook)', root: 'cashbook', phase: 'P3'}]},
  {id: 'g6', label: '६. रिपोर्ट्स व विश्लेषण', items: [{label: 'मास्टर रिपोर्ट्स (A4 / XLSX)', root: 'reports', phase: 'P3'}, {label: 'व्यवसाय विश्लेषण (Analytics)', root: 'analytics', phase: 'P3'}]},
  {id: 'g7', label: '७. कॅल्क्युलेटर व स्मार्ट साधने', items: [{label: 'व्याज व EMI कॅल्क्युलेटर', root: 'calculator', phase: 'P1'}, {label: 'स्मार्ट नोंदी (Notes)', root: 'notes', phase: 'P4'}, {label: 'स्मार्ट SMS / रिमाइंडर / Ageing', root: 'smart', phase: 'P4'}]},
  {id: 'g8', label: '८. क्लाउड, Drive 3-Tier बॅकअप व Android', items: [{label: 'Google Drive / Firebase / Android', root: 'cloud', phase: 'P5'}, {label: 'व्हॉल्ट व सेटिंग्ज', root: 'more', phase: 'P4'}]},
  {id: 'g9', label: '९. सुरक्षा, गार्डियन व Time Machine', items: [{label: 'सुरक्षा आणि गोपनीयता', root: 'security', phase: 'P4'}, {label: 'गार्डियन ऑडिट व रिस्टोअर', root: 'guardian', phase: 'P4'}]}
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
      if (s.screen.kind === 'root' && s.screen.id === a.id && s.overlay === null) {
        return {state: s, effect: 'none'};
      }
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
