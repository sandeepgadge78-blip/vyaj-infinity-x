import {describe, expect, it} from 'vitest';
import {DEFAULT_ALLOCATION_ORDER, parseRate, parseRupees} from '@vyaj/financial-core';
import {createMemorySegmentPort, createSegmentedStore} from '@vyaj/data';
import {createMemoryVaultStore, createWebKeyVault} from '@vyaj/security';
import {BusinessLedger, openEncryptedBusinessRepo, type BusinessEvent} from '@vyaj/domain';
import {masterReportCsv, masterReportXlsx, parseIndianBankStatement, reconcileBankStatement} from '@vyaj/reports';
import {computeLedgerHashProof, guardianAudit, guardianTimeMachine, verifyLedgerHashHead} from '@vyaj/guardian';
import {buildManualWhatsAppQueue, buildReminderCentre, parseSmartSmsBatch} from '@vyaj/intelligence';
import {buildLegacyImportPlan, createSyntheticLegacyV16Archive} from '@vyaj/migration';

describe('Phase 6: End-to-End Release Acceptance, Reversible Legacy Migration & 2,500-Event Scale Proof', () => {
  it('executes reversible Legacy v16 migration with exact BigInt reconciliation, blocks partial images, and supports instant stream rollback', async () => {
    const vault = createWebKeyVault({store: createMemoryVaultStore()});
    const setup = await vault.setup({ownerId: 'owner1', pin: '246810', businessName: 'व्याज हिशोब'});
    const port = createMemorySegmentPort();

    const liveRepo = await openEncryptedBusinessRepo({
      port,
      vault,
      owner: 'owner1',
      stream: 'business-ledger-v1',
      key: setup.dataKey
    });

    // Live stream has 1 existing customer
    await liveRepo.commit([
      {
        kind: 'profile.create',
        id: 'live_c1',
        date: '2026-12-01',
        profileId: 'c_live',
        role: 'customer',
        fields: {name: 'संदीप', mobile: '9800000001', jobType: 'business', companyDept: '', retirementDate: '', note: '', guarantorText: '', extraGuarantorsText: ''}
      }
    ]);

    // 1. Partial legacy export MUST be blocked from import
    const partialEnc = await createSyntheticLegacyV16Archive(
      {partial: true, borrowers: [{id: 'b1', name: 'Test', principal: '5000'}]},
      'legacy-pass-123',
      'legacy-uid-1'
    );
    await expect(
      buildLegacyImportPlan({
        rawText: partialEnc,
        passkey: 'legacy-pass-123',
        expectedOwnerUid: 'legacy-uid-1',
        targetOwnerId: 'owner1',
        migrationDate: '2026-12-06'
      })
    ).rejects.toThrow('LEGACY_PARTIAL_IMPORT_BLOCKED');

    // 2. Full Format-3 legacy export reconciles to the exact paisa
    const fullEnc = await createSyntheticLegacyV16Archive(
      {
        partial: false,
        borrowers: [
          {id: 'b1', name: 'किरण पाटील', mobile: '9876543210', principal: '45000.00', originalPrincipal: '65000.00', rate: '10', method: 'reducing', jobType: 'govt'},
          {id: 'b2', name: 'मीरा जोशी', mobile: '9876543211', principal: '12500.50', rate: '3', method: 'flat'} // missing originalPrincipal -> flagged
        ],
        udhaari: [
          {id: 'u1', borrowerId: 'b1', label: 'उधारी', outstanding: '7500.25'}
        ],
        promises: [
          {id: 'p1', borrowerId: 'b1', dueDate: '2026-12-10', amount: '4500.00', status: 'pending', note: 'देणार'}
        ]
      },
      'legacy-pass-123',
      'legacy-uid-1'
    );

    const plan = await buildLegacyImportPlan({
      rawText: fullEnc,
      passkey: 'legacy-pass-123',
      expectedOwnerUid: 'legacy-uid-1',
      targetOwnerId: 'owner1',
      migrationDate: '2026-12-06'
    });

    expect(plan.exactReconciled).toBe(true);
    expect(plan.trialBalanced).toBe(true);
    expect(plan.counts.customers).toBe(2);
    expect(plan.counts.loans).toBe(2);
    expect(plan.counts.udhaaris).toBe(1);
    expect(plan.counts.promises).toBe(1);
    expect(plan.importedTotals.loanPrincipal).toBe(parseRupees('57500.50'));
    expect(plan.importedTotals.udhaariOutstanding).toBe(parseRupees('7500.25'));
    expect(plan.warnings.some(w => w.includes('originalPrincipal'))).toBe(true);

    // 3. Stage into brand-new encrypted stream
    const staged = await liveRepo.stageEventsIntoNewStream(plan.events, {newStreamId: 'migration-v16-final'});
    expect(staged.revision).toBe(plan.events.length);

    // Both streams exist cleanly in vault listStreams()
    const streams = await vault.listStreams('owner1');
    expect(streams.length).toBe(2);
    expect(streams.find(s => s.stream === 'migration-v16-final')?.active).toBe(true);
    expect(streams.find(s => s.stream === 'business-ledger-v1')?.revision).toBe(1);

    // Verify migrated stream data
    const migratedRepo = await openEncryptedBusinessRepo({
      port,
      vault,
      owner: 'owner1',
      stream: 'migration-v16-final',
      key: setup.dataKey
    });
    expect(migratedRepo.getLedger().reconcile().ok).toBe(true);
    expect(migratedRepo.getLedger().dashboardSummary('2026-12-06', '2026-12').totalLoanPrincipal).toBe(parseRupees('57500.50'));

    // 4. Instant Rollback back to original live stream leaves live data 100% intact
    await vault.setActiveStream('owner1', 'business-ledger-v1');
    const rolledBack = await openEncryptedBusinessRepo({
      port,
      vault,
      owner: 'owner1',
      stream: 'business-ledger-v1',
      key: setup.dataKey
    });
    expect(rolledBack.getLedger().listProfiles({role: 'customer'}).map(p => p.name)).toEqual(['संदीप']);

    rolledBack.close();
    migratedRepo.close();
    liveRepo.close();
  });

  it('passes complete end-to-end production acceptance workflow across all 9 packages', async () => {
    const vault = createWebKeyVault({store: createMemoryVaultStore()});
    const setup = await vault.setup({ownerId: 'owner_e2e', pin: '135790', businessName: 'अद्विक फायनान्स'});
    const port = createMemorySegmentPort();
    const repo = await openEncryptedBusinessRepo({
      port,
      vault,
      owner: 'owner_e2e',
      stream: 'business-ledger-v1',
      key: setup.dataKey
    });

    await repo.commit([
      {
        kind: 'profile.create',
        id: 'e1',
        date: '2026-11-01',
        profileId: 'c1',
        role: 'customer',
        fields: {name: 'किरण पाटील', mobile: '9876543210', jobType: 'govt', companyDept: 'BMC', retirementDate: '', note: 'PRIVATE', guarantorText: 'राजेश', extraGuarantorsText: ''}
      },
      {
        kind: 'cashbook.entry',
        id: 'e2',
        date: '2026-11-01',
        classification: 'opening_balance',
        medium: 'bank',
        amount: parseRupees('100000'),
        category: 'आरंभी शिल्लक',
        note: ''
      },
      {
        kind: 'loan.open',
        id: 'e3',
        date: '2026-11-01',
        accountId: 'LN1',
        customerId: 'c1',
        label: 'मुख्य कर्ज',
        principal: parseRupees('50000'),
        terms: {rate: parseRate('5'), period: 'monthly', method: 'reducing', flatBase: null, fixedMonthly: null},
        medium: 'bank',
        compoundEnabled: false
      },
      {kind: 'loan.assess', id: 'e4', date: '2026-11-01', accountId: 'LN1', month: '2026-11'},
      {
        kind: 'loan.payment',
        id: 'e5',
        date: '2026-11-10',
        accountId: 'LN1',
        amount: parseRupees('2500'),
        medium: 'upi',
        allocationOrder: DEFAULT_ALLOCATION_ORDER,
        note: 'UPI Ref 434555666777'
      },
      {kind: 'period.lock', id: 'e6', date: '2026-12-01', throughMonth: '2026-11'},
      {kind: 'promise.create', id: 'e7', date: '2026-12-01', promiseId: 'PR1', customerId: 'c1', accountId: 'LN1', dueDate: '2026-12-06', expectedAmount: parseRupees('2500'), note: ''}
    ]);

    const ledger = repo.getLedger();
    // 1. Period lock blocks backdated edit into locked month
    await expect(
      repo.commit([{kind: 'cashbook.entry', id: 'bad', date: '2026-11-20', classification: 'expense', medium: 'cash', amount: parseRupees('100'), category: 'x', note: ''}])
    ).rejects.toThrow('MONTH_LOCKED');

    // 2. Reports & Bank reconciliation
    const master = ledger.masterMonthlyReport('2026-11');
    expect(master.trialBalanced).toBe(true);
    expect(masterReportCsv(master)).toContain('किरण पाटील');
    expect(masterReportXlsx(master)[0]).toBe(0x50);

    const parsedBank = parseIndianBankStatement(
      'Date,Narration,Ref,Debit,Credit\n01/11/2026,OPENING,REF001,,100000\n01/11/2026,LOAN DISB,REF002,50000,\n10/11/2026,UPI/CR/434555666777/KIRAN,,,2500'
    );
    const bankRec = reconcileBankStatement(ledger, parsedBank, '2026-11-01', '2026-11-30');
    expect(bankRec.exactMatch).toBe(true);

    // 3. Guardian & Intelligence
    const audit = guardianAudit(ledger, '2026-12-06');
    expect(audit.ok).toBe(true);
    const proof = await computeLedgerHashProof(ledger, 'business-ledger-v1');
    expect(verifyLedgerHashHead(proof, proof.head)).toBe(true);
    expect(guardianTimeMachine(ledger, '2026-11-01', '2026-11-10').delta.bankNet).toBe(parseRupees('2500'));
    expect(parseSmartSmsBatch(ledger, 'Rs 2500 credited UPI Ref 434555666777', '2026-12-06')[0]?.duplicateUtrInLedger).toBe(true);
    expect(buildReminderCentre(ledger, '2026-12-06', '18:00').dueSlots.length).toBe(9);
    expect(buildManualWhatsAppQueue(ledger, '2026-12-06').every(w => !w.body.includes('PRIVATE'))).toBe(true);

    // 4. Backup export & verify
    const bkp = await repo.exportEncryptedBackup(setup.recoveryKeyHex);
    const opened = await repo.openBackupForSandbox(bkp.bytes, setup.recoveryKeyHex);
    expect(opened.sandboxLedger.revision).toBe(7);
    repo.close();
  });

  it('proves 2,500+ events scale cleanly beyond old 2,000-event ceiling across 6 AES-256-GCM segments', async () => {
    const key = await crypto.subtle.generateKey({name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
    const port = createMemorySegmentPort();
    const store = createSegmentedStore({port, owner: 'scale_owner', stream: 'ledger', key, segmentSize: 500});
    const init = await store.initialize();
    let rev: number = init.revision;
    let anchor = init.anchor;

    const ledger = new BusinessLedger('scale_owner');
    const allEvents: BusinessEvent[] = [
      {
        kind: 'profile.create',
        id: 'sc_p1',
        date: '2026-01-01',
        profileId: 'c1',
        role: 'customer',
        fields: {name: 'स्केल ग्राहक', mobile: '9999999999', jobType: 'business', companyDept: '', retirementDate: '', note: '', guarantorText: '', extraGuarantorsText: ''}
      }
    ];
    for (let i = 1; i <= 2510; i++) {
      allEvents.push({
        kind: 'cashbook.entry',
        id: `sc_cb_${i}`,
        date: '2026-01-01',
        classification: 'income',
        medium: 'cash',
        amount: 100n, // ₹1.00 each
        category: 'scale',
        note: ''
      });
    }

    for (let i = 0; i < allEvents.length; i += 64) {
      const res = ledger.commit(allEvents.slice(i, i + 64), ledger.revision);
      const written = await store.appendWires(res.newWires, rev, anchor);
      rev = written.revision;
      anchor = written.anchor;
    }

    const reloaded = await store.readAll(anchor);
    expect(reloaded.revision).toBe(2511);
    expect(reloaded.segments).toBe(6); // ceil(2511 / 500) = 6 segments!
    const restoredLedger = BusinessLedger.restore('scale_owner', reloaded.log);
    expect(restoredLedger.reconcile().ok).toBe(true);
    expect(restoredLedger.cashbookSummary('2026-01-01', '2026-01-31').cashClosing).toBe(251000n);
    store.close();
  });
});
