// Transparent Business Health Score (0-100) computed purely from posted BigInt ledger data.
// Pillars: Collection Rate (40), Promise Discipline (25), Past-Due Ratio (20), Accounting Integrity (15).

import type {BusinessLedger} from '@vyaj/domain';

export interface HealthPillar {
  readonly id: string;
  readonly labelMr: string;
  readonly score: number;
  readonly max: number;
  readonly detailMr: string;
}

export interface BusinessHealthReport {
  readonly score: number;
  readonly gradeMr: 'उत्कृष्ट' | 'चांगली' | 'लक्ष आवश्यक' | 'धोकादायक';
  readonly pillars: readonly HealthPillar[];
}

export function computeBusinessHealthScore(ledger: BusinessLedger, asOfDate: string, month: string): BusinessHealthReport {
  const split = ledger.dashboardSplitBreakdown(month);
  const sum = ledger.dashboardSummary(asOfDate, month);
  const recon = ledger.reconcile();

  // 1. Collection Rate (40 pts)
  const colPts = split.expectedInterest > 0n
    ? Math.min(40, Math.trunc((split.collectionPct * 40) / 100))
    : 40;

  // 2. Promise Discipline (25 pts)
  const totalAlerts = sum.overdueCount + sum.todayCount + sum.tomorrowCount;
  const promPts = sum.overdueCount === 0
    ? 25
    : Math.max(0, 25 - sum.overdueCount * 5);

  // 3. Past-Due Control (20 pts)
  const pastPts = split.totalDue === 0n
    ? 20
    : Math.max(0, 20 - Math.trunc((split.pastSharePct * 20) / 100));

  // 4. Accounting Integrity (15 pts)
  const intPts = recon.ok ? 15 : 0;

  const score = colPts + promPts + pastPts + intPts;
  const gradeMr: BusinessHealthReport['gradeMr'] =
    score >= 85 ? 'उत्कृष्ट' : score >= 65 ? 'चांगली' : score >= 45 ? 'लक्ष आवश्यक' : 'धोकादायक';

  return Object.freeze({
    score,
    gradeMr,
    pillars: Object.freeze([
      Object.freeze({id: 'collection', labelMr: 'मासिक वसुली प्रमाण', score: colPts, max: 40, detailMr: `चालू महिना वसुली: ${split.collectionPct}%`}),
      Object.freeze({id: 'promises', labelMr: 'वायदा शिस्त', score: promPts, max: 25, detailMr: `मुदत उलटलेले: ${sum.overdueCount} (एकूण अलर्ट: ${totalAlerts})`}),
      Object.freeze({id: 'pastdue', labelMr: 'मागील थकबाकी नियंत्रण', score: pastPts, max: 20, detailMr: `मागील बाकी हिस्सा: ${split.pastSharePct}%`}),
      Object.freeze({id: 'integrity', labelMr: 'दुहेरी नोंद अचूकता', score: intPts, max: 15, detailMr: recon.ok ? '१००% संतुलित' : 'ताळमेळ तपासा'})
    ])
  });
}
