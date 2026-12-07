// Posted-Balance Portfolio Ageing, Transparent Repayment Risk Indicators & Bounded Universal Search.

import {calendarDay, money} from '@vyaj/financial-core';
import {matchesSmartQuery, type BusinessLedger} from '@vyaj/domain';

export type RiskLevel = 'low' | 'watch' | 'high';

export interface LoanAgeingRow {
  readonly accountId: string;
  readonly customerId: string;
  readonly customerName: string;
  readonly label: string;
  readonly principal: bigint;
  readonly totalDue: bigint;
  readonly daysSinceLastPayment: number;
  readonly bucket: '0-30' | '31-60' | '61-90' | '90+';
  readonly risk: RiskLevel;
}

export interface UniversalSearchHit {
  readonly kind: 'customer' | 'guarantor' | 'loan' | 'udhaari' | 'promise';
  readonly id: string;
  readonly customerId: string;
  readonly title: string;
  readonly subtitle: string;
}

export function portfolioAgeingAndRisk(ledger: BusinessLedger, asOfDate: string) {
  const nowDay = calendarDay(asOfDate);
  const month = asOfDate.slice(0, 7);
  const rows: LoanAgeingRow[] = [];
  const buckets = {'0-30': 0n, '31-60': 0n, '61-90': 0n, '90+': 0n};

  for (const l of ledger.listAllLoans(month)) {
    if (l.status !== 'active') continue;
    const lastPay = l.receipts
      .filter(r => r.kind === 'payment' || r.kind === 'principal_reduce')
      .map(r => r.date)
      .sort()
      .at(-1);
    const refDate = lastPay ?? l.startDate;
    const days = Math.max(0, nowDay - calendarDay(refDate));
    const bucket: LoanAgeingRow['bucket'] =
      days <= 30 ? '0-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+';
    const risk: RiskLevel =
      l.pastDueInterest > 0n && days > 60
        ? 'high'
        : l.totalInterestDue > 0n && days > 30
          ? 'watch'
          : 'low';

    buckets[bucket] = money(buckets[bucket] + l.totalInterestDue);
    rows.push(Object.freeze({
      accountId: l.id,
      customerId: l.customerId,
      customerName: l.customerName,
      label: l.label,
      principal: l.currentPrincipal,
      totalDue: l.totalInterestDue,
      daysSinceLastPayment: days,
      bucket,
      risk
    }));
  }

  rows.sort((a, b) => b.daysSinceLastPayment - a.daysSinceLastPayment);
  return Object.freeze({
    asOfDate,
    buckets: Object.freeze(buckets),
    highRiskCount: rows.filter(r => r.risk === 'high').length,
    watchCount: rows.filter(r => r.risk === 'watch').length,
    rows: Object.freeze(rows)
  });
}

export function universalSearch(ledger: BusinessLedger, query: string, month: string): readonly UniversalSearchHit[] {
  const q = query.trim();
  if (!q) return Object.freeze([]);
  const hits: UniversalSearchHit[] = [];

  for (const p of ledger.listProfiles({role: 'all', query: q})) {
    hits.push(Object.freeze({
      kind: p.role,
      id: p.id,
      customerId: p.id,
      title: p.name,
      subtitle: `${p.role === 'customer' ? 'ग्राहक' : 'जामीनदार'} · ${p.mobile || 'मोबाईल नाही'}`
    }));
    if (hits.length >= 40) return Object.freeze(hits);
  }

  for (const l of ledger.listAllLoans(month)) {
    if (matchesSmartQuery(q, [l.id, l.label, l.customerName, l.customerMobile])) {
      hits.push(Object.freeze({
        kind: 'loan',
        id: l.id,
        customerId: l.customerId,
        title: `${l.customerName} — ${l.label}`,
        subtitle: `कर्ज (${l.status}) · ID: ${l.id}`
      }));
      if (hits.length >= 40) return Object.freeze(hits);
    }
  }

  for (const u of ledger.listAllUdhaaris()) {
    if (matchesSmartQuery(q, [u.id, u.label, u.customerName, u.customerMobile, u.note])) {
      hits.push(Object.freeze({
        kind: 'udhaari',
        id: u.id,
        customerId: u.customerId,
        title: `${u.customerName} — ${u.label}`,
        subtitle: `उधारी (${u.status}) · ID: ${u.id}`
      }));
      if (hits.length >= 40) return Object.freeze(hits);
    }
  }

  return Object.freeze(hits);
}
