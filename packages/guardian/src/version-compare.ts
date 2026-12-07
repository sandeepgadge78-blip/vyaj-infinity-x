// Smart Version Baseline Comparison (BigInt paise exact delta before vs after app/data changes).

import {decodePaise, encodePaise, money} from '@vyaj/financial-core';
import type {BusinessLedger} from '@vyaj/domain';

export interface AccountBaselineSnap {
  readonly name: string;
  readonly principalPaise: string;
  readonly duePaise: string;
  readonly walletPaise: string;
}

export interface VersionBaseline {
  readonly version: 1;
  readonly label: string;
  readonly savedAt: number;
  readonly month: string;
  readonly revision: number;
  readonly totals: Readonly<{
    activeLoans: number;
    loanPrincipalPaise: string;
    interestDuePaise: string;
    walletPaise: string;
    udhaariPaise: string;
    liquidNetPaise: string;
  }>;
  readonly accounts: Readonly<Record<string, AccountBaselineSnap>>;
}

export interface BaselineMetricDiff {
  readonly key: string;
  readonly labelMr: string;
  readonly before: bigint;
  readonly after: bigint;
  readonly delta: bigint;
  readonly matched: boolean;
}

export interface VersionCompareResult {
  readonly baselineLabel: string;
  readonly baselineSavedAt: number;
  readonly month: string;
  readonly allMatched: boolean;
  readonly metrics: readonly BaselineMetricDiff[];
  readonly changedAccounts: readonly Readonly<{accountId: string; name: string; change: string}>[];
}

const BASELINE_STORAGE_KEY = 'vyaj-version-baseline-v1';

export function captureVersionBaseline(ledger: BusinessLedger, asOfDate: string, label = 'अपडेटपूर्वीचा Snapshot'): VersionBaseline {
  const month = asOfDate.slice(0, 7);
  const sum = ledger.dashboardSummary(asOfDate, month);
  const accounts: Record<string, AccountBaselineSnap> = {};
  for (const l of ledger.listAllLoans(month)) {
    accounts[l.id] = Object.freeze({
      name: `${l.customerName} (${l.label})`,
      principalPaise: encodePaise(l.currentPrincipal),
      duePaise: encodePaise(l.totalInterestDue),
      walletPaise: encodePaise(l.wallet)
    });
  }
  return Object.freeze({
    version: 1,
    label: label.trim().slice(0, 80) || 'Snapshot',
    savedAt: Date.now(),
    month,
    revision: ledger.revision,
    totals: Object.freeze({
      activeLoans: sum.activeLoans,
      loanPrincipalPaise: encodePaise(sum.totalLoanPrincipal),
      interestDuePaise: encodePaise(sum.totalInterestDue),
      walletPaise: encodePaise(sum.totalWallet),
      udhaariPaise: encodePaise(sum.totalUdhaariOutstanding),
      liquidNetPaise: encodePaise(money(sum.cashNet + sum.bankNet))
    }),
    accounts: Object.freeze(accounts)
  });
}

export function saveBaselineLocal(baseline: VersionBaseline): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(BASELINE_STORAGE_KEY, JSON.stringify(baseline));
  } catch {
    // ignore storage quota errors
  }
}

export function loadBaselineLocal(): VersionBaseline | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(BASELINE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VersionBaseline;
    return parsed && parsed.version === 1 ? parsed : null;
  } catch {
    return null;
  }
}

export function compareWithVersionBaseline(ledger: BusinessLedger, baseline: VersionBaseline, asOfDate: string): VersionCompareResult {
  const sum = ledger.dashboardSummary(asOfDate, baseline.month);
  const diff = (key: string, labelMr: string, beforeStr: string, after: bigint): BaselineMetricDiff => {
    const before = decodePaise(beforeStr);
    const delta = money(after - before);
    return Object.freeze({key, labelMr, before, after, delta, matched: delta === 0n});
  };

  const metrics: BaselineMetricDiff[] = [
    diff('principal', 'एकूण कर्ज मुद्दल', baseline.totals.loanPrincipalPaise, sum.totalLoanPrincipal),
    diff('due', 'एकूण व्याज बाकी', baseline.totals.interestDuePaise, sum.totalInterestDue),
    diff('wallet', 'ॲडव्हान्स वॉलेट', baseline.totals.walletPaise, sum.totalWallet),
    diff('udhaari', 'स्वतंत्र उधारी बाकी', baseline.totals.udhaariPaise, sum.totalUdhaariOutstanding),
    diff('liquid', 'रोख + बँक निव्वळ', baseline.totals.liquidNetPaise, money(sum.cashNet + sum.bankNet))
  ];

  const afterMap = new Map(ledger.listAllLoans(baseline.month).map(l => [l.id, l]));
  const allIds = new Set([...Object.keys(baseline.accounts), ...afterMap.keys()]);
  const changedAccounts: {accountId: string; name: string; change: string}[] = [];

  for (const id of allIds) {
    const b = baseline.accounts[id];
    const a = afterMap.get(id);
    if (!b && a) {
      changedAccounts.push(Object.freeze({accountId: id, name: a.customerName, change: 'नवीन खाते जोडले'}));
    } else if (b && !a) {
      changedAccounts.push(Object.freeze({accountId: id, name: b.name, change: 'खाते काढले गेले'}));
    } else if (b && a) {
      const pDiff = money(a.currentPrincipal - decodePaise(b.principalPaise));
      const dDiff = money(a.totalInterestDue - decodePaise(b.duePaise));
      const wDiff = money(a.wallet - decodePaise(b.walletPaise));
      if (pDiff !== 0n || dDiff !== 0n || wDiff !== 0n) {
        const parts: string[] = [];
        if (pDiff !== 0n) parts.push(`मुद्दल Δ ${pDiff.toString()}p`);
        if (dDiff !== 0n) parts.push(`बाकी Δ ${dDiff.toString()}p`);
        if (wDiff !== 0n) parts.push(`वॉलेट Δ ${wDiff.toString()}p`);
        changedAccounts.push(Object.freeze({accountId: id, name: a.customerName, change: parts.join(' | ')}));
      }
    }
  }

  return Object.freeze({
    baselineLabel: baseline.label,
    baselineSavedAt: baseline.savedAt,
    month: baseline.month,
    allMatched: metrics.every(m => m.matched) && changedAccounts.length === 0,
    metrics: Object.freeze(metrics),
    changedAccounts: Object.freeze(changedAccounts)
  });
}
