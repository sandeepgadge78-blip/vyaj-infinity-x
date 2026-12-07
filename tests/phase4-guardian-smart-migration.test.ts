import {describe, expect, it} from 'vitest';
import {DEFAULT_ALLOCATION_ORDER, parseRate, parseRupees} from '@vyaj/financial-core';
import {createMemorySegmentPort} from '@vyaj/data';
import {createMemoryVaultStore, createWebKeyVault} from '@vyaj/security';
import {BusinessLedger, openEncryptedBusinessRepo} from '@vyaj/domain';
import {
  compareSandboxBackup,
  computeLedgerHashProof,
  guardianAudit,
  guardianTimeMachine,
  verifyLedgerHashHead
} from '@vyaj/guardian';
import {
  buildManualWhatsAppQueue,
  buildReminderCentre,
  parseSmartSmsBatch,
  portfolioAgeingAndRisk,
  universalSearch
} from '@vyaj/intelligence';
import {createSyntheticLegacyV16Archive, reviewLegacyEncryptedArchive} from '@vyaj/migration';

describe('Phase 4: Guardian, Smart SMS/Reminders, Sandbox Restore & Legacy v16 Decoder', () => {
  function seedLedger(): BusinessLedger {
    const b = new BusinessLedger('owner1');
    b.commit(
      [
        {
          kind: 'profile.create',
          id: 'p1',
          date: '2026-10-01',
          profileId: 'c1',
          role: 'customer',
          fields: {name: 'किरण पाटील', mobile: '9876543210', jobType: 'govt', companyDept: 'BMC', retirementDate: '', note: 'SECRET_PRIVATE_NOTE', guarantorText: 'राजेश', extraGuarantorsText: ''}
        },
        {
          kind: 'loan.open',
          id: 'l1',
          date: '2026-10-01',
          accountId: 'LN1',
          customerId: 'c1',
          label: 'मुख्य कर्ज',
          principal: parseRupees('20000'),
          terms: {rate: parseRate('5'), period: 'monthly', method: 'reducing', flatBase: null, fixedMonthly: null},
          medium: 'cash',
          compoundEnabled: false
        },
        {kind: 'loan.assess', id: 'a1', date: '2026-10-01', accountId: 'LN1', month: '2026-10'},
        {kind: 'loan.payment', id: 'pay1', date: '2026-10-05', accountId: 'LN1', amount: parseRupees('1000'), medium: 'upi', allocationOrder: DEFAULT_ALLOCATION_ORDER, note: 'UPI Ref 434123456789'},
        {kind: 'loan.assess', id: 'a2', date: '2026-11-01', accountId: 'LN1', month: '2026-11'},
        {kind: 'promise.create', id: 'pr1', date: '2026-12-01', promiseId: 'PROM1', customerId: 'c1', accountId: 'LN1', dueDate: '2026-12-06', expectedAmount: parseRupees('1000'), note: 'खाजगी वायदा'}
      ],
      0
    );
    return b;
  }

  it('runs Guardian Audit, deterministic SHA-256 hash chain, and Time Machine read-only comparison', async () => {
    const b = seedLedger();
    const audit = guardianAudit(b, '2026-12-06');
    expect(audit.ok).toBe(true);
    expect(audit.replayMatches).toBe(true);
    expect(audit.mismatches.length).toBe(0);

    const proof = await computeLedgerHashProof(b, 'business-ledger-v1');
    expect(proof.head.length).toBe(64);
    expect(verifyLedgerHashHead(proof, proof.head)).toBe(true);
    expect(verifyLedgerHashHead(proof, '0'.repeat(64))).toBe(false);

    const tm = guardianTimeMachine(b, '2026-10-05', '2026-12-06');
    expect(tm.before.interestDue).toBe(0n);
    expect(tm.after.interestDue).toBe(parseRupees('1000'));
    expect(tm.delta.interestDue).toBe(parseRupees('1000'));
  });

  it('parses Indian Bank/UPI & Marathi SMS drafts without auto-writing, flags duplicate UTR, builds IST reminders & privacy-safe WhatsApp queue', () => {
    const b = seedLedger();
    const batch = [
      'Rs. 1,000.00 credited to A/c via UPI Ref 434123456789 from KIRAN on 06-12-2026',
      'किरण कडून 2500 रुपये जमा झाले'
    ].join('\n');

    const drafts = parseSmartSmsBatch(b, batch, '2026-12-06');
    expect(drafts.length).toBe(2);
    expect(drafts[0]?.amount).toBe(parseRupees('1000'));
    expect(drafts[0]?.utr).toBe('UTR434123456789');
    expect(drafts[0]?.duplicateUtrInLedger).toBe(true);
    expect(drafts[0]?.autoPostPermitted).toBe(false);
    expect(drafts[1]?.amount).toBe(parseRupees('2500'));
    expect(drafts[1]?.direction).toBe('in');
    expect(drafts[1]?.candidateCustomers[0]?.id).toBe('c1');

    const centre = buildReminderCentre(b, '2026-12-06', '16:30');
    // Promise on 2026-12-06 created 2026-12-01 has slots on Dec 3, Dec 5, Dec 6 (10:00, 16:00 due; 18:00 upcoming)
    expect(centre.dueSlots.length).toBe(8);
    expect(centre.upcomingSlots.length).toBe(1);

    const wa = buildManualWhatsAppQueue(b, '2026-12-06');
    expect(wa.length).toBe(2); // 1 promise + 1 receipt
    for (const msg of wa) {
      expect(msg.body).not.toContain('SECRET_PRIVATE_NOTE');
      expect(msg.body).not.toContain('राजेश');
      expect(msg.deliveryVerified).toBe(false);
    }

    const ageing = portfolioAgeingAndRisk(b, '2026-12-10');
    expect(ageing.highRiskCount).toBe(1);
    expect(universalSearch(b, 'Kiran', '2026-12').length).toBeGreaterThanOrEqual(2);
  });

  it('enforces Emergency Read-Only lock and performs staged VYAJBKP1 sandbox restore into a new stream without overwriting old stream', async () => {
    const vault = createWebKeyVault({store: createMemoryVaultStore()});
    const setup = await vault.setup({ownerId: 'owner1', pin: '123456', businessName: 'व्याज हिशोब'});
    const port = createMemorySegmentPort();

    const repo = await openEncryptedBusinessRepo({
      port,
      vault,
      owner: 'owner1',
      stream: 'business-ledger-v1',
      key: setup.dataKey
    });

    await repo.commit([
      {
        kind: 'profile.create',
        id: 'e1',
        date: '2026-12-01',
        profileId: 'c1',
        role: 'customer',
        fields: {name: 'किरण', mobile: '9876543210', jobType: 'govt', companyDept: '', retirementDate: '', note: '', guarantorText: '', extraGuarantorsText: ''}
      }
    ]);
    const backup = await repo.exportEncryptedBackup(setup.recoveryKeyHex);

    // Add newer commit after backup
    await repo.commit([
      {
        kind: 'profile.create',
        id: 'e2',
        date: '2026-12-02',
        profileId: 'c2',
        role: 'customer',
        fields: {name: 'मीरा', mobile: '9876500000', jobType: 'private', companyDept: '', retirementDate: '', note: '', guarantorText: '', extraGuarantorsText: ''}
      }
    ]);

    // Emergency Read-Only blocks writes
    repo.setEmergencyReadOnly(true);
    await expect(
      repo.commit([{kind: 'period.lock', id: 'lk1', date: '2026-12-03', throughMonth: '2026-11'}])
    ).rejects.toThrow('EMERGENCY_READ_ONLY');

    // Sandbox preview warns that backup is older
    const opened = await repo.openBackupForSandbox(backup.bytes, setup.recoveryKeyHex);
    const diff = compareSandboxBackup(repo.getLedger(), opened.sandboxLedger, '2026-12-06');
    expect(diff.relationship).toBe('archive-older');
    expect(diff.warningOlderArchive).toBe(true);
    expect(diff.groups.profiles.missing).toBe(1);

    // Staged restore writes cleanly into a new stream while keeping old stream intact
    const staged = await repo.stageRestoreIntoNewStream(backup.bytes, setup.recoveryKeyHex, {newStreamId: 'business-ledger-restored-1'});
    expect(staged.revision).toBe(1);

    const restoredRepo = await openEncryptedBusinessRepo({
      port,
      vault,
      owner: 'owner1',
      stream: staged.newStream,
      key: setup.dataKey
    });
    expect(restoredRepo.getLedger().listProfiles({role: 'customer'}).length).toBe(1);
    // Original stream still has 2 profiles!
    expect(repo.getLedger().listProfiles({role: 'customer'}).length).toBe(2);
    restoredRepo.close();
    repo.close();
  });

  it('decodes legacy v16 PBKDF2-150k AES-GCM encrypted archive read-only and rejects wrong passkey/owner', async () => {
    const encJson = await createSyntheticLegacyV16Archive(
      {
        partial: false,
        borrowers: [
          {id: 'b1', name: 'A', principal: '15000.00', originalPrincipal: '20000.00'},
          {id: 'b2', name: 'B', principal: 5000} // missing originalPrincipal
        ],
        udhaari: [{id: 'u1', outstanding: '2500.50'}],
        cashbook: [{id: 'c1'}],
        promises: [],
        documents: []
      },
      'strong-legacy-passkey',
      'legacy-owner-uid'
    );

    const rep = await reviewLegacyEncryptedArchive(encJson, 'strong-legacy-passkey', 'legacy-owner-uid');
    expect(rep.importPermitted).toBe(false);
    expect(rep.partial).toBe(false);
    expect(rep.counts.borrowers).toBe(2);
    expect(rep.recordedSumsPaise.borrowerPrincipal).toBe(parseRupees('20000'));
    expect(rep.recordedSumsPaise.udhaariOutstanding).toBe(parseRupees('2500.50'));
    expect(rep.missingOriginalPrincipalCount).toBe(1);

    await expect(reviewLegacyEncryptedArchive(encJson, 'wrong-passkey', 'legacy-owner-uid')).rejects.toThrow('LEGACY_DECRYPT_FAILED');
    await expect(reviewLegacyEncryptedArchive(encJson, 'strong-legacy-passkey', 'other-owner')).rejects.toThrow('LEGACY_OWNER_MISMATCH');
  });
});
