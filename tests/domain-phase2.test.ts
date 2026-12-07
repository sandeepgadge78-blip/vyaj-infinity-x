import {describe, expect, it} from 'vitest';
import {DEFAULT_ALLOCATION_ORDER, parseRate, parseRupees} from '@vyaj/financial-core';
import {createMemorySegmentPort, openBackupArchive} from '@vyaj/data';
import {createMemoryVaultStore, createWebKeyVault} from '@vyaj/security';
import {BusinessLedger, openEncryptedBusinessRepo, type BusinessEvent} from '@vyaj/domain';

describe('Phase 2 Domain: Customer 360, Loans, Udhaari, Promises & Encrypted Persistence', () => {
  it('supports Marathi + Roman Marathi smart search and keeps identical phone profiles distinct', () => {
    const b = new BusinessLedger('owner1');
    b.commit(
      [
        {
          kind: 'profile.create',
          id: 'p1',
          date: '2026-12-01',
          profileId: 'c1',
          role: 'customer',
          fields: {name: 'किरण पाटील', mobile: '9876543210', jobType: 'govt', companyDept: 'BMC', retirementDate: '', note: '', guarantorText: '', extraGuarantorsText: ''}
        },
        {
          kind: 'profile.create',
          id: 'p2',
          date: '2026-12-01',
          profileId: 'c2',
          role: 'customer',
          fields: {name: 'मीरा जोशी', mobile: '9876543210', jobType: 'private', companyDept: '', retirementDate: '', note: '', guarantorText: '', extraGuarantorsText: ''}
        }
      ],
      0
    );

    expect(b.listProfiles({role: 'customer'}).length).toBe(2);
    expect(b.listProfiles({query: 'Kiran'}).map(p => p.id)).toEqual(['c1']);
    expect(b.listProfiles({query: '9876543210'}).length).toBe(2);
  });

  it('executes full Loan lifecycle: open -> assess -> payment -> wallet apply -> compound -> principal change -> close/recycle', () => {
    const b = new BusinessLedger('owner1');
    const events: BusinessEvent[] = [
      {
        kind: 'profile.create',
        id: 'e1',
        date: '2026-01-01',
        profileId: 'c1',
        role: 'customer',
        fields: {name: 'रमेश शिंदे', mobile: '9811111111', jobType: 'business', companyDept: '', retirementDate: '', note: '', guarantorText: '', extraGuarantorsText: ''}
      },
      {
        kind: 'loan.open',
        id: 'e2',
        date: '2026-01-01',
        accountId: 'L1',
        customerId: 'c1',
        label: 'मुख्य कर्ज',
        principal: parseRupees('10000'),
        terms: {rate: parseRate('10'), period: 'monthly', method: 'reducing', flatBase: null, fixedMonthly: null},
        medium: 'cash',
        compoundEnabled: true
      },
      {kind: 'loan.assess', id: 'e3', date: '2026-01-01', accountId: 'L1', month: '2026-01'},
      {kind: 'loan.compound', id: 'e4', date: '2026-02-01', accountId: 'L1', month: '2026-02'},
      {kind: 'loan.assess', id: 'e5', date: '2026-02-01', accountId: 'L1', month: '2026-02'},
      {
        kind: 'loan.payment',
        id: 'e6',
        date: '2026-02-05',
        accountId: 'L1',
        amount: parseRupees('1500'),
        medium: 'upi',
        allocationOrder: ['currentInterest', 'advanceWallet'],
        note: 'UTR123456789012'
      },
      {kind: 'loan.assess', id: 'e7', date: '2026-03-01', accountId: 'L1', month: '2026-03'},
      {kind: 'loan.wallet_apply', id: 'e8', date: '2026-03-02', accountId: 'L1', amount: parseRupees('400'), note: 'Wallet adjust'}
    ];
    b.commit(events, 0);

    const view = b.getCustomer360('c1', '2026-03');
    expect(view?.loans[0]?.originalPrincipal).toBe(parseRupees('10000'));
    expect(view?.loans[0]?.currentPrincipal).toBe(parseRupees('11000'));
    expect(view?.loans[0]?.wallet).toBe(0n);
    expect(view?.loans[0]?.totalInterestDue).toBe(parseRupees('700'));
    expect(b.reconcile().ok).toBe(true);

    // Non-zero loan cannot be closed
    expect(() =>
      b.commit([{kind: 'loan.status', id: 'bad_close', date: '2026-03-03', accountId: 'L1', action: 'close', note: ''}], b.revision)
    ).toThrow('ACCOUNT_NONZERO_BALANCE');

    // Pay off remaining balance and close
    b.commit(
      [
        {
          kind: 'loan.payment',
          id: 'e9',
          date: '2026-03-03',
          accountId: 'L1',
          amount: parseRupees('11700'),
          medium: 'bank',
          allocationOrder: DEFAULT_ALLOCATION_ORDER,
          note: 'Full payoff'
        },
        {kind: 'loan.status', id: 'e10', date: '2026-03-03', accountId: 'L1', action: 'close', note: 'Closed'}
      ],
      b.revision
    );
    expect(b.getCustomer360('c1', '2026-03')?.loans[0]?.status).toBe('closed');
    expect(b.reconcile().ok).toBe(true);
  });

  it('handles Udhaari top-up after payoff and atomic non-cash partial conversion into Loan', () => {
    const b = new BusinessLedger('owner1');
    b.commit(
      [
        {
          kind: 'profile.create',
          id: 'u0',
          date: '2026-01-01',
          profileId: 'c1',
          role: 'customer',
          fields: {name: 'सुनील पवार', mobile: '', jobType: 'other', companyDept: '', retirementDate: '', note: '', guarantorText: '', extraGuarantorsText: ''}
        },
        {kind: 'udhaari.open', id: 'u1', date: '2026-01-01', accountId: 'U1', customerId: 'c1', label: 'उधारी १', amount: parseRupees('5000'), medium: 'cash', note: ''},
        {kind: 'udhaari.repay', id: 'u2', date: '2026-01-05', accountId: 'U1', amount: parseRupees('5000'), medium: 'upi', note: ''},
        {kind: 'udhaari.topup', id: 'u3', date: '2026-01-10', accountId: 'U1', amount: parseRupees('4000'), medium: 'cash', note: 'पुन्हा उधारी'},
        {
          kind: 'udhaari.convert',
          id: 'u4',
          date: '2026-01-15',
          accountId: 'U1',
          destinationLoanId: 'LN_CONV',
          destinationLabel: 'रूपांतरित कर्ज',
          amount: parseRupees('1500'),
          partial: true,
          terms: {rate: parseRate('5'), period: 'monthly', method: 'reducing', flatBase: null, fixedMonthly: null},
          compoundEnabled: false
        }
      ],
      0
    );

    const c360 = b.getCustomer360('c1', '2026-01');
    expect(c360?.udhaaris[0]?.original).toBe(parseRupees('5000'));
    expect(c360?.udhaaris[0]?.outstanding).toBe(parseRupees('2500'));
    expect(c360?.loans[0]?.id).toBe('LN_CONV');
    expect(c360?.loans[0]?.currentPrincipal).toBe(parseRupees('1500'));
    expect(b.dayLedger('2026-01-15').noncash).toBe(parseRupees('1500'));
    expect(b.reconcile().ok).toBe(true);
  });

  it('persists encrypted commits across segmented store reloads and exports verified VYAJBKP1 archive', async () => {
    const vault = createWebKeyVault({store: createMemoryVaultStore()});
    const setup = await vault.setup({ownerId: 'owner1', pin: '123456', businessName: 'व्याज हिशोब'});
    const port = createMemorySegmentPort();

    const repo1 = await openEncryptedBusinessRepo({
      port,
      vault,
      owner: 'owner1',
      stream: 'business-ledger-v1',
      key: setup.dataKey,
      segmentSize: 10
    });

    await repo1.commit([
      {
        kind: 'profile.create',
        id: 'c_ev',
        date: '2026-12-06',
        profileId: 'cust_1',
        role: 'customer',
        fields: {name: 'अमित देशमुख', mobile: '9822000000', jobType: 'govt', companyDept: '', retirementDate: '', note: '', guarantorText: '', extraGuarantorsText: ''}
      },
      {
        kind: 'promise.create',
        id: 'p_ev',
        date: '2026-12-06',
        promiseId: 'prom_1',
        customerId: 'cust_1',
        accountId: null,
        dueDate: '2026-12-06',
        expectedAmount: parseRupees('2000'),
        note: 'आज देणार'
      }
    ]);
    const backup = await repo1.exportEncryptedBackup(setup.recoveryKeyHex);
    repo1.close();

    // Reload from encrypted store with PIN unlock
    const unlocked = await vault.unlockWithPin('owner1', '123456');
    const repo2 = await openEncryptedBusinessRepo({
      port,
      vault,
      owner: 'owner1',
      stream: 'business-ledger-v1',
      key: unlocked.dataKey,
      segmentSize: 10
    });
    expect(repo2.getStorageStatus().revision).toBe(2);
    expect(repo2.getLedger().dashboardSummary('2026-12-06', '2026-12').todayCount).toBe(1);

    const openedBackup = await openBackupArchive(backup.bytes, setup.recoveryKeyHex, 'owner1', 'business-ledger-v1');
    expect(openedBackup.fingerprint).toBe(backup.fingerprint);
    expect(openedBackup.payload.log.length).toBe(2);
    repo2.close();
  });
});
