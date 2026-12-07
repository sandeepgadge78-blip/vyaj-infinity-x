import {describe, expect, it} from 'vitest';
import {createMemorySegmentPort, createSegmentedStore, openBackupArchive, sealBackupArchive} from '@vyaj/data';

describe('Segmented Store (100k+ Capacity) & VYAJBKP1 Archive', () => {
  it('rolls over across multiple encrypted segments cleanly and rejects stale anchors', async () => {
    const key = await crypto.subtle.generateKey({name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
    const store = createSegmentedStore({port: createMemorySegmentPort(), owner: 'owner1', stream: 'ledger', key, segmentSize: 20});

    const init = await store.initialize();
    let rev: number = init.revision;
    let anchor = init.anchor;

    // Append 55 events in batches (crosses 3 segments of size 20)
    for (let batch = 0; batch < 11; batch++) {
      const wires = Array.from({length: 5}, (_, i) => JSON.stringify({id: `ev_${batch}_${i}`, amt: '1000'}));
      const res = await store.appendWires(wires, rev, anchor);
      rev = res.revision;
      anchor = res.anchor;
    }

    const loaded = await store.readAll(anchor);
    expect(loaded.revision).toBe(55);
    expect(loaded.segments).toBe(3);
    expect(loaded.log.length).toBe(55);

    // Stale anchor rejected
    await expect(store.appendWires(['{"id":"x"}'], rev, init.anchor)).rejects.toThrow('ANCHOR_CONFLICT');

    // Seal & verify VYAJBKP1 archive
    const recoveryHex = 'f'.repeat(64);
    const sealed = await sealBackupArchive(
      {version: 1, owner: 'owner1', stream: 'ledger', createdBusinessDate: '2026-12-06', headRevision: rev, headAnchor: anchor, log: loaded.log},
      recoveryHex
    );
    const opened = await openBackupArchive(sealed.bytes, recoveryHex, 'owner1', 'ledger');
    expect(opened.fingerprint).toBe(sealed.fingerprint);
    expect(opened.payload.log.length).toBe(55);
  });
});
