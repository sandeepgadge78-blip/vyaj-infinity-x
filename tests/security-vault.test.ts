import {describe, expect, it} from 'vitest';
import {AppLockController, createMemoryVaultStore, createWebKeyVault, VaultPinError} from '@vyaj/security';

describe('Web Key Vault & AppLock', () => {
  it('wraps data key with PIN + Recovery Key, enforces progressive lockout, and never deletes data', async () => {
    let now = 1_000_000;
    const vault = createWebKeyVault({store: createMemoryVaultStore(), clock: () => now});
    const setup = await vault.setup({ownerId: 'owner1', pin: '123456', businessName: 'Test Biz'});
    expect(setup.recoveryKeyFormatted.split('-').length).toBe(16);

    // 5 wrong PINs trigger 30s lockout without losing vault
    for (let i = 1; i <= 5; i++) {
      await expect(vault.unlockWithPin('owner1', '000000')).rejects.toThrow(VaultPinError);
    }
    await expect(vault.unlockWithPin('owner1', '123456')).rejects.toThrow('PIN_LOCKED');

    now += 31_000;
    const unlocked = await vault.unlockWithPin('owner1', '123456');
    expect(unlocked.meta.businessName).toBe('Test Biz');

    // Reset PIN using Recovery Key
    await vault.resetPinWithRecovery('owner1', setup.recoveryKeyFormatted, '654321');
    const afterReset = await vault.unlockWithPin('owner1', '654321');
    expect(afterReset.ownerId).toBe('owner1');

    // Confirmed head monotonic protection
    const anchor = 'a'.repeat(64);
    await vault.saveConfirmedHead('owner1', 'ledger', {revision: 5, anchor});
    await expect(vault.saveConfirmedHead('owner1', 'ledger', {revision: 4, anchor})).rejects.toThrow('VAULT_HEAD_REWIND');
  });

  it('enforces 60s idle lock and single-use 30s critical action permits', async () => {
    let t = 1000;
    const lock = new AppLockController({owner: 'owner1', verifyPin: async p => p === '123456', clock: () => t});
    const session = await lock.unlock('123456');
    const digest = 'b'.repeat(64);
    const permit = await lock.authorizeCritical(session, 'settlement', digest, '123456');
    expect(lock.consumeCritical(session, permit, 'settlement', digest)).toBe(true);
    // Single-use only
    expect(() => lock.consumeCritical(session, permit, 'settlement', digest)).toThrow('CRITICAL_DENIED');
    t += 61_000;
    expect(() => lock.assert(session, 'owner1')).toThrow('SESSION_EXPIRED');
  });
});
