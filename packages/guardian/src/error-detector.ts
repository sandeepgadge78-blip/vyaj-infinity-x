// Financial Error Detection Engine (System Guardian):
// Detects negative/invalid balances, zero-interest active accounts (48 vs 47 check),
// unusually high monthly rates (>25%), missing 10-digit mobiles, and trial mismatches.

import {formatPaise} from '@vyaj/financial-core';
import type {BusinessLedger} from '@vyaj/domain';

export type ErrorSeverity = 'critical' | 'warning' | 'info';

export interface DetectedIssue {
  readonly severity: ErrorSeverity;
  readonly code: string;
  readonly title: string;
  readonly detail: string;
  readonly customerId: string | null;
}

export interface FinancialErrorScanReport {
  readonly month: string;
  readonly score: number;
  readonly activeLoans: number;
  readonly zeroInterestCount: number;
  readonly criticalCount: number;
  readonly warningCount: number;
  readonly infoCount: number;
  readonly issues: readonly DetectedIssue[];
}

export function runFinancialErrorScan(ledger: BusinessLedger, month: string): FinancialErrorScanReport {
  const issues: DetectedIssue[] = [];
  const push = (severity: ErrorSeverity, code: string, title: string, detail: string, customerId: string | null) => {
    issues.push(Object.freeze({severity, code, title, detail, customerId}));
  };

  const recon = ledger.reconcile();
  if (!recon.ok) {
    push(
      'critical',
      'JOURNAL_RECONCILE_MISMATCH',
      'दुहेरी नोंद (Double-Entry) ताळमेळ विसंगती',
      `खालील खात्यांत विसंगती आढळली: ${recon.mismatches.join(', ')}`,
      null
    );
  }

  const loans = ledger.listAllLoans(month).filter(l => l.status === 'active');
  let zeroInterestCount = 0;

  for (const l of loans) {
    if (l.currentPrincipal < 0n || l.originalPrincipal < 0n) {
      push('critical', 'NEGATIVE_PRINCIPAL', `${l.customerName}: नकारात्मक मुद्दल`, `मुद्दल शून्यापेक्षा कमी आढळले.`, l.customerId);
    }

    if (l.monthlyInterestEstimate === 0n) {
      zeroInterestCount++;
      const reason = l.currentPrincipal === 0n
        ? 'सध्याचे मुद्दल ₹0 आहे'
        : l.currentInterestRate.rate === 0n && l.currentInterestRate.fixedMonthly === null
          ? 'व्याज दर 0% सेव्ह आहे'
          : 'या महिन्याचे देय व्याज ₹0 आहे';
      push('info', 'ZERO_INTEREST_ACCOUNT', `${l.customerName} (${l.label}): ₹0 मासिक व्याज`, reason, l.customerId);
    }

    if (l.currentInterestRate.period === 'monthly' && l.currentInterestRate.rate > 250000n) {
      push(
        'warning',
        'HIGH_MONTHLY_RATE',
        `${l.customerName}: मासिक दर २५% पेक्षा जास्त`,
        `चुकून वार्षिक दर मासिक म्हणून टाकला नाही ना ते तपासा (मुद्दल ₹${formatPaise(l.currentPrincipal)}).`,
        l.customerId
      );
    }

    if (l.customerMobile.replace(/[^0-9]/g, '').length < 10) {
      push('info', 'MISSING_MOBILE', `${l.customerName}: वैध १०-अंकी मोबाईल नाही`, 'Call व WhatsApp रिमाइंडरसाठी मोबाईल नंबर नोंदवा.', l.customerId);
    }
  }

  for (const u of ledger.listAllUdhaaris()) {
    if (u.outstanding < 0n || u.given <= 0n) {
      push('critical', 'UDHAARI_INVALID_BALANCE', `उधारी (${u.customerName}): अवैध शिल्लक`, 'उधारी रक्कम किंवा परतफेड तपासा.', u.customerId);
    }
  }

  const criticalCount = issues.filter(i => i.severity === 'critical').length;
  const warningCount = issues.filter(i => i.severity === 'warning').length;
  const infoCount = issues.filter(i => i.severity === 'info').length;
  const score = Math.max(0, 100 - criticalCount * 25 - warningCount * 8 - Math.min(15, infoCount));

  return Object.freeze({
    month,
    score,
    activeLoans: loans.length,
    zeroInterestCount,
    criticalCount,
    warningCount,
    infoCount,
    issues: Object.freeze(issues)
  });
}
