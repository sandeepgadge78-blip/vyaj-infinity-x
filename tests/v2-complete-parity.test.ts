import {describe, expect, it} from 'vitest';
import {DEFAULT_ALLOCATION_ORDER, parseRate, parseRupees} from '@vyaj/financial-core';
import {ALWAYS_ON_GUARDS, defaultPreferences, isFeatureActive, sanitizePreferences} from '@vyaj/security';
import {BusinessLedger} from '@vyaj/domain';
import {buildBigIntUpiUri, buildQrMatrix, generateQrSvgDataUrl} from '@vyaj/reports';
import {
  captureVersionBaseline,
  compareWithVersionBaseline,
  runFinancialErrorScan,
  runInAppFinancialSelfTests
} from '@vyaj/guardian';
import {computeBusinessHealthScore, parseMarathiVoiceDraft, parseOcrReceiptText} from '@vyaj/intelligence';

describe('VYAJ INFINITY X v2.0.0 — Complete 10-Group Enterprise 360 Parity Suite', () => {
  it('generates 100% offline ISO-18004 QR SVG and zero-float BigInt UPI URI', () => {
    const uri = buildBigIntUpiUri({
      upiId: 'sandeep@okaxis',
      payeeName: 'Vyaj Hishob',
      amountPaise: 125050n,
      note: 'Dec Interest'
    });
    expect(uri).toContain('pa=sandeep%40okaxis');
    expect(uri).toContain('am=1250.50');
    const matrix = buildQrMatrix(uri);
    expect(matrix.size).toBeGreaterThanOrEqual(21);
    const svgUrl = generateQrSvgDataUrl(uri);
    expect(svgUrl.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
  });

  it('supports manual due, late fee assess/waive, receipt correction, open-month payment reset, atomic foreclosure settle, encrypted docs, Recycle Bin & Audit Log', () => {
    const b = new BusinessLedger('owner1');
    b.commit(
      [
        {
          kind: 'profile.create',
          id: 'p1',
          date: '2026-11-01',
          profileId: 'c1',
          role: 'customer',
          fields: {name: 'किरण पाटील', mobile: '9876543210', jobType: 'govt', companyDept: 'BMC', retirementDate: '', note: '', guarantorText: '', extraGuarantorsText: ''}
        },
        {
          kind: 'loan.open',
          id: 'l1',
          date: '2026-11-01',
          accountId: 'LN1',
          customerId: 'c1',
          label: 'मुख्य कर्ज',
          principal: parseRupees('10000'),
          terms: {rate: parseRate('5'), period: 'monthly', method: 'reducing', flatBase: null, fixedMonthly: parseRupees('600')},
          medium: 'cash',
          compoundEnabled: false,
          interestDay: 5,
          lateFeePerDay: parseRupees('10')
        },
        {kind: 'loan.assess', id: 'a1', date: '2026-11-01', accountId: 'LN1', month: '2026-11'},
        {kind: 'loan.manual_due', id: 'md1', date: '2026-11-02', accountId: 'LN1', month: '2026-11', action: 'add', amount: parseRupees('200'), note: 'जुनी बाकी'},
        {kind: 'loan.late_fee', id: 'lf1', date: '2026-11-10', accountId: 'LN1', action: 'assess', amount: parseRupees('50'), note: 'उशीर'},
        {kind: 'loan.late_fee', id: 'lf2', date: '2026-11-10', accountId: 'LN1', action: 'waive', amount: parseRupees('20'), note: 'सूट'}
      ],
      0
    );

    let loan = b.getCustomer360('c1', '2026-11')!.loans[0]!;
    expect(loan.totalInterestDue).toBe(parseRupees('800')); // 600 fixed + 200 manual
    expect(loan.lateFeeDue).toBe(parseRupees('30')); // 50 - 20 waived
    expect(b.reconcile().ok).toBe(true);

    // Pay ₹500, then correct receipt to ₹400, then reset November payment cleanly
    b.commit(
      [{kind: 'loan.payment', id: 'pay1', date: '2026-11-12', accountId: 'LN1', amount: parseRupees('500'), medium: 'upi', allocationOrder: DEFAULT_ALLOCATION_ORDER, note: 'UPI Ref 434999888777'}],
      b.revision
    );
    b.commit(
      [{kind: 'loan.receipt_correct', id: 'adj1', date: '2026-11-12', accountId: 'LN1', targetReceiptId: 'pay1', newAmount: parseRupees('400'), reason: 'टायपिंग चूक'}],
      b.revision
    );
    expect(b.reconcile().ok).toBe(true);

    b.commit(
      [{kind: 'loan.reset_month_payment', id: 'rst1', date: '2026-11-13', accountId: 'LN1', month: '2026-11', reason: 'चुकीची नोंद रीसेट'}],
      b.revision
    );
    expect(b.reconcile().ok).toBe(true);

    // Encrypted document attach -> remove -> Recycle Bin -> restore
    b.commit(
      [
        {kind: 'document.attach', id: 'd1', date: '2026-11-14', docId: 'doc_1', customerId: 'c1', name: 'ID.png', mime: 'image/png', dataBase64: 'iVBORw0KGgo='},
        {kind: 'document.remove', id: 'd2', date: '2026-11-14', docId: 'doc_1', customerId: 'c1'}
      ],
      b.revision
    );
    expect(b.listDocuments('c1').length).toBe(0);
    expect(b.listRecycledItems().some(x => x.kind === 'document' && x.id === 'doc_1')).toBe(true);
    b.commit([{kind: 'document.restore', id: 'd3', date: '2026-11-14', docId: 'doc_1', customerId: 'c1'}], b.revision);
    expect(b.listDocuments('c1').length).toBe(1);

    // Atomic Foreclosure Settlement (zeroes principal, dues, lateFee, wallet & closes account)
    loan = b.getCustomer360('c1', '2026-11')!.loans[0]!;
    const gross = loan.currentPrincipal + loan.totalInterestDue + loan.lateFeeDue;
    const waiver = parseRupees('100');
    const payable = gross - waiver;
    b.commit(
      [{
        kind: 'loan.settle',
        id: 'settle1',
        date: '2026-11-15',
        accountId: 'LN1',
        proration: 'pro-rata',
        interestAccrued: 0n,
        waiver,
        walletApplied: loan.wallet,
        cashCollected: payable,
        medium: 'bank',
        note: 'Full settlement'
      }],
      b.revision
    );

    loan = b.getCustomer360('c1', '2026-11')!.loans[0]!;
    expect(loan.status).toBe('closed');
    expect(loan.currentPrincipal).toBe(0n);
    expect(loan.totalInterestDue).toBe(0n);
    expect(loan.lateFeeDue).toBe(0n);
    expect(b.reconcile().ok).toBe(true);
    expect(b.listAuditLogs().length).toBeGreaterThanOrEqual(10);
  });

  it('verifies Operating Modes, Dual-Ring Split, Business Health Score, Error Detector, Version Compare, Self-Tests & Voice/OCR Drafts', () => {
    const simplePrefs = sanitizePreferences({mode: 'simple', theme: 'light'});
    expect(isFeatureActive(simplePrefs, 'cashbook')).toBe(false);
    expect(isFeatureActive(simplePrefs, 'udhaari')).toBe(true);
    expect(ALWAYS_ON_GUARDS.securityPinAndAuth).toBe(true);

    const b = new BusinessLedger('owner1');
    b.commit(
      [
        {
          kind: 'profile.create',
          id: 'p1',
          date: '2026-12-01',
          profileId: 'c1',
          role: 'customer',
          fields: {name: 'किरण पाटील', mobile: '9876543210', jobType: 'govt', companyDept: '', retirementDate: '', note: '', guarantorText: '', extraGuarantorsText: ''}
        },
        {
          kind: 'loan.open',
          id: 'l1',
          date: '2026-12-01',
          accountId: 'LN1',
          customerId: 'c1',
          label: 'कर्ज १',
          principal: parseRupees('10000'),
          terms: {rate: parseRate('0'), period: 'monthly', method: 'reducing', flatBase: null, fixedMonthly: null},
          medium: 'cash',
          compoundEnabled: false
        }
      ],
      0
    );

    const split = b.dashboardSplitBreakdown('2026-12');
    expect(split.groups.zeroInterest.length).toBe(1);

    const scan = runFinancialErrorScan(b, '2026-12');
    expect(scan.zeroInterestCount).toBe(1);
    expect(scan.criticalCount).toBe(0);

    const health = computeBusinessHealthScore(b, '2026-12-06', '2026-12');
    expect(health.score).toBe(100);

    const base = captureVersionBaseline(b, '2026-12-06', 'Before');
    const diff = compareWithVersionBaseline(b, base, '2026-12-06');
    expect(diff.allMatched).toBe(true);

    const selfTests = runInAppFinancialSelfTests();
    expect(selfTests.allPassed).toBe(true);
    expect(selfTests.total).toBe(12);

    const vDraft = parseMarathiVoiceDraft(b, 'किरण १५०० रुपये फोनपे जमा', '2026-12-06');
    expect(vDraft.amount).toBe(parseRupees('1500'));
    expect(vDraft.medium).toBe('upi');
    expect(vDraft.candidates[0]?.id).toBe('c1');
    expect(vDraft.autoPostPermitted).toBe(false);

    const oDraft = parseOcrReceiptText(b, 'Paid Rs. 2,500.00 Ref 434111222333 Kiran', '2026-12-06');
    expect(oDraft.amount).toBe(parseRupees('2500'));
    expect(oDraft.utr).toBe('UTR434111222333');
    expect(defaultPreferences().mode).toBe('enterprise360');
  });
});
