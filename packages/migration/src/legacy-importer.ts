// Reversible Legacy v16 / Format-3 Sandbox Importer & Exact BigInt Reconciliation Engine.
// Safety invariants:
// 1. Strictly refuses PARTIAL cache images.
// 2. Never invents unknown rates or missing historical audit trails.
// 3. Replays all mapped BusinessEvents in an isolated BusinessLedger and verifies exact BigInt totals & Trial Balance.
// 4. Cutover writes only to a brand-new encrypted stream, leaving the existing stream untouched for instant rollback.

import {calendarDay, money, parseRate, type InterestMethod, type Period} from '@vyaj/financial-core';
import {
  BusinessLedger,
  todayIstIso,
  type BusinessEvent,
  type JobType
} from '@vyaj/domain';
import {decryptLegacyV16Payload, parseLegacyMoneyField} from './legacy-review.js';

export interface LegacyImportPlan {
  readonly fileFingerprint: string;
  readonly migrationDate: string;
  readonly events: readonly BusinessEvent[];
  readonly counts: Readonly<{
    customers: number;
    loans: number;
    udhaaris: number;
    promises: number;
    skippedRows: number;
  }>;
  readonly sourceTotals: Readonly<{
    loanPrincipal: bigint;
    udhaariOutstanding: bigint;
  }>;
  readonly importedTotals: Readonly<{
    loanPrincipal: bigint;
    udhaariOutstanding: bigint;
  }>;
  readonly exactReconciled: boolean;
  readonly trialBalanced: boolean;
  readonly warnings: readonly string[];
}

function safeId(prefix: string, raw: unknown, fallbackIndex: number): string {
  const clean = typeof raw === 'string' || typeof raw === 'number'
    ? String(raw).replace(/[^A-Za-z0-9_-]/g, '_').replace(/^_+/, '').slice(0, 60)
    : '';
  return clean ? `${prefix}_${clean}` : `${prefix}_${fallbackIndex}`;
}

function safeIsoDate(raw: unknown, fallback: string): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim().slice(0, 10);
    if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(trimmed)) {
      try {
        calendarDay(trimmed);
        return trimmed;
      } catch {
        return fallback;
      }
    }
  }
  return fallback;
}

function safeJobType(raw: unknown): JobType {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (s === 'govt' || s === 'government' || s === 'सरकारी') return 'govt';
  if (s === 'private' || s === 'pvt' || s === 'खाजगी') return 'private';
  if (s === 'business' || s === 'व्यवसाय') return 'business';
  if (s === 'other' || s === 'इतर') return 'other';
  return '';
}

function parseLegacyRateUnits(raw: unknown, fallbackRateText: string): {rate: bigint; defaulted: boolean} {
  if (typeof raw === 'string' && raw.trim()) {
    try {
      return {rate: parseRate(raw.trim().replace(/%$/, '')), defaulted: false};
    } catch {
      // fall through
    }
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    try {
      return {rate: parseRate(raw.toFixed(4).replace(/\.?0+$/, '') || '0'), defaulted: false};
    } catch {
      // fall through
    }
  }
  return {rate: parseRate(fallbackRateText), defaulted: true};
}

export async function buildLegacyImportPlan(args: {
  rawText: string;
  passkey: string;
  expectedOwnerUid: string;
  targetOwnerId: string;
  migrationDate?: string;
  fallbackRatePercent?: string;
}): Promise<LegacyImportPlan> {
  const migrationDate = args.migrationDate ?? todayIstIso();
  calendarDay(migrationDate);
  const fallbackRate = args.fallbackRatePercent ?? '0';
  parseRate(fallbackRate);

  const decoded = await decryptLegacyV16Payload(args.rawText, args.passkey, args.expectedOwnerUid);
  if (decoded.partial) {
    throw new Error('LEGACY_PARTIAL_IMPORT_BLOCKED');
  }

  const payload = decoded.payload;
  const borrowers = Array.isArray(payload['borrowers']) ? (payload['borrowers'] as Record<string, unknown>[]) : [];
  const udhaariRows = Array.isArray(payload['udhaari']) ? (payload['udhaari'] as Record<string, unknown>[]) : [];
  const promiseRows = Array.isArray(payload['promises']) ? (payload['promises'] as Record<string, unknown>[]) : [];

  const events: BusinessEvent[] = [];
  const warnings: string[] = [];
  const customerIdMap = new Map<string, string>();
  const usedProfileIds = new Set<string>();
  const usedLoanIds = new Set<string>();
  const usedUdhaariIds = new Set<string>();

  let sourceLoanPrincipal = 0n;
  let sourceUdhaariOutstanding = 0n;
  let customerCount = 0;
  let loanCount = 0;
  let udhaariCount = 0;
  let promiseCount = 0;
  let skippedRows = 0;
  let defaultedRateCount = 0;
  let missingOrigCount = 0;

  // 1. Map borrowers -> profile.create + loan.open (if positive principal)
  for (let i = 0; i < borrowers.length; i++) {
    const row = borrowers[i]!;
    const rawName = typeof row['name'] === 'string' ? row['name'].trim() : '';
    if (!rawName) {
      skippedRows++;
      warnings.push(`Borrower #${i + 1} वगळला: नाव रिकामे आहे.`);
      continue;
    }

    const legacyKey = String(row['id'] ?? row['borrowerId'] ?? i + 1);
    let profileId = safeId('leg_c', row['id'] ?? row['borrowerId'], i + 1);
    while (usedProfileIds.has(profileId)) profileId = `${profileId}_${i + 1}`;
    usedProfileIds.add(profileId);
    customerIdMap.set(legacyKey, profileId);

    const mobileRaw = typeof row['mobile'] === 'string' || typeof row['phone'] === 'string'
      ? String(row['mobile'] ?? row['phone']).replace(/[^0-9]/g, '').slice(0, 15)
      : '';

    const originalPrincipal = parseLegacyMoneyField(row['originalPrincipal']);
    const currentPrincipal = parseLegacyMoneyField(row['principal'] ?? row['currentPrincipal'] ?? row['amount']);
    if (originalPrincipal === null) missingOrigCount++;

    const noteParts: string[] = [];
    if (typeof row['note'] === 'string' && row['note'].trim()) noteParts.push(row['note'].trim());
    noteParts.push(`[Legacy v16 ID:${legacyKey}]`);
    if (originalPrincipal !== null && currentPrincipal !== null && originalPrincipal !== currentPrincipal) {
      noteParts.push(`[Legacy OriginalPaise:${originalPrincipal.toString()}]`);
    }

    events.push({
      kind: 'profile.create',
      id: `mig_prof_${i + 1}`,
      date: migrationDate,
      profileId,
      role: 'customer',
      fields: {
        name: rawName.slice(0, 120),
        mobile: mobileRaw,
        jobType: safeJobType(row['jobType'] ?? row['occupation']),
        companyDept: typeof row['companyDept'] === 'string' ? row['companyDept'].trim().slice(0, 120) : '',
        retirementDate: '',
        note: noteParts.join(' ').slice(0, 500),
        guarantorText: typeof row['guarantor'] === 'string' ? row['guarantor'].trim().slice(0, 120) : '',
        extraGuarantorsText: ''
      }
    });
    customerCount++;

    if (currentPrincipal !== null && currentPrincipal > 0n) {
      sourceLoanPrincipal = money(sourceLoanPrincipal + currentPrincipal);
      let loanId = safeId('leg_ln', row['loanId'] ?? row['id'], i + 1);
      while (usedLoanIds.has(loanId)) loanId = `${loanId}_${i + 1}`;
      usedLoanIds.add(loanId);

      const {rate, defaulted} = parseLegacyRateUnits(row['rate'] ?? row['interestRate'], fallbackRate);
      if (defaulted) defaultedRateCount++;

      const method: InterestMethod = row['method'] === 'flat' ? 'flat' : 'reducing';
      const period: Period = row['period'] === 'daily' ? 'daily' : row['period'] === 'yearly' ? 'yearly' : 'monthly';
      const fixedMonthly = parseLegacyMoneyField(row['fixedInterest'] ?? row['fixedMonthly']);

      events.push({
        kind: 'loan.open',
        id: `mig_ln_${i + 1}`,
        date: migrationDate,
        accountId: loanId,
        customerId: profileId,
        label: typeof row['label'] === 'string' && row['label'].trim() ? row['label'].trim().slice(0, 80) : 'मायग्रेटेड कर्ज',
        principal: currentPrincipal,
        terms: {
          rate,
          period,
          method,
          flatBase: method === 'flat' ? currentPrincipal : null,
          fixedMonthly: fixedMonthly !== null && fixedMonthly > 0n ? fixedMonthly : null
        },
        medium: 'cash',
        compoundEnabled: Boolean(row['compoundEnabled'] === true)
      });
      loanCount++;
    }
  }

  // 2. Map Udhaari rows -> udhaari.open (only positive outstanding)
  for (let i = 0; i < udhaariRows.length; i++) {
    const row = udhaariRows[i]!;
    const out = parseLegacyMoneyField(row['outstanding'] ?? row['balance'] ?? row['amount']);
    if (out === null || out <= 0n) {
      skippedRows++;
      continue;
    }
    sourceUdhaariOutstanding = money(sourceUdhaariOutstanding + out);

    const legacyCustKey = String(row['borrowerId'] ?? row['customerId'] ?? '');
    let profileId = customerIdMap.get(legacyCustKey);
    if (!profileId) {
      const uName = typeof row['name'] === 'string' && row['name'].trim() ? row['name'].trim() : `उधारी ग्राहक #${i + 1}`;
      profileId = safeId('leg_uc', row['id'], i + 1);
      while (usedProfileIds.has(profileId)) profileId = `${profileId}_${i + 1}`;
      usedProfileIds.add(profileId);
      events.push({
        kind: 'profile.create',
        id: `mig_uprof_${i + 1}`,
        date: migrationDate,
        profileId,
        role: 'customer',
        fields: {
          name: uName.slice(0, 120),
          mobile: typeof row['mobile'] === 'string' ? row['mobile'].replace(/[^0-9]/g, '').slice(0, 15) : '',
          jobType: '',
          companyDept: '',
          retirementDate: '',
          note: '[Legacy v16 Udhaari Customer]',
          guarantorText: '',
          extraGuarantorsText: ''
        }
      });
      customerCount++;
    }

    let udId = safeId('leg_ud', row['id'], i + 1);
    while (usedUdhaariIds.has(udId)) udId = `${udId}_${i + 1}`;
    usedUdhaariIds.add(udId);

    events.push({
      kind: 'udhaari.open',
      id: `mig_ud_${i + 1}`,
      date: migrationDate,
      accountId: udId,
      customerId: profileId,
      label: typeof row['label'] === 'string' && row['label'].trim() ? row['label'].trim().slice(0, 80) : 'मायग्रेटेड उधारी',
      amount: out,
      medium: 'cash',
      note: typeof row['note'] === 'string' ? row['note'].trim().slice(0, 200) : '[Legacy v16]'
    });
    udhaariCount++;
  }

  // 3. Map pending promises
  for (let i = 0; i < promiseRows.length; i++) {
    const row = promiseRows[i]!;
    if (row['status'] && row['status'] !== 'pending') continue;
    const custKey = String(row['borrowerId'] ?? row['customerId'] ?? '');
    const profileId = customerIdMap.get(custKey);
    if (!profileId) {
      skippedRows++;
      continue;
    }
    const amt = parseLegacyMoneyField(row['amount'] ?? row['expectedAmount']) ?? 0n;
    events.push({
      kind: 'promise.create',
      id: `mig_pr_${i + 1}`,
      date: migrationDate,
      promiseId: safeId('leg_pr', row['id'], i + 1),
      customerId: profileId,
      accountId: null,
      dueDate: safeIsoDate(row['dueDate'] ?? row['date'], migrationDate),
      expectedAmount: amt < 0n ? 0n : amt,
      note: typeof row['note'] === 'string' ? row['note'].trim().slice(0, 200) : '[Legacy v16]'
    });
    promiseCount++;
  }

  if (missingOrigCount > 0) {
    warnings.push(`${missingOrigCount} कर्ज नोंदींमध्ये originalPrincipal नव्हते; सध्याची नोंदवलेली शिल्लक वापरली आहे (स्वतंत्र तपासणी करा).`);
  }
  if (defaultedRateCount > 0) {
    warnings.push(`${defaultedRateCount} कर्ज नोंदींमध्ये व्याज दर नव्हता; ${fallbackRate}% वापरले आहे — इम्पोर्टनंतर तपासा.`);
  }
  warnings.push('हे मायग्रेशन नवीन स्वतंत्र Stream मध्ये होईल; तुमचा जुना डेटा कधीही पुसला जाणार नाही (Instant Rollback शक्य).');

  // 4. Isolated BusinessLedger dry-run replay & exact BigInt reconciliation
  const sandbox = new BusinessLedger(args.targetOwnerId);
  for (let i = 0; i < events.length; i += 64) {
    sandbox.commit(events.slice(i, i + 64), sandbox.revision);
  }
  const recon = sandbox.reconcile();
  const sum = sandbox.dashboardSummary(migrationDate, migrationDate.slice(0, 7));

  const exactReconciled =
    recon.ok &&
    sum.totalLoanPrincipal === sourceLoanPrincipal &&
    sum.totalUdhaariOutstanding === sourceUdhaariOutstanding;

  return Object.freeze({
    fileFingerprint: decoded.fileFingerprint,
    migrationDate,
    events: Object.freeze(events),
    counts: Object.freeze({
      customers: customerCount,
      loans: loanCount,
      udhaaris: udhaariCount,
      promises: promiseCount,
      skippedRows
    }),
    sourceTotals: Object.freeze({
      loanPrincipal: sourceLoanPrincipal,
      udhaariOutstanding: sourceUdhaariOutstanding
    }),
    importedTotals: Object.freeze({
      loanPrincipal: sum.totalLoanPrincipal,
      udhaariOutstanding: sum.totalUdhaariOutstanding
    }),
    exactReconciled,
    trialBalanced: recon.ok,
    warnings: Object.freeze(warnings)
  });
}
