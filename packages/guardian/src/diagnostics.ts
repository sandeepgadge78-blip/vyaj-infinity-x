// Guardian Read-Only Integrity Diagnostics, Time Machine Comparison & Sandbox Restore Diff.
// Never mutates, repairs, or deletes financial data.

import {calendarDay, money} from '@vyaj/financial-core';
import {BusinessLedger} from '@vyaj/domain';

export interface GuardianAuditReport {
  readonly ok: boolean;
  readonly revision: number;
  readonly checkedAccounts: number;
  readonly checkedEntries: number;
  readonly trialDebit: bigint;
  readonly trialCredit: bigint;
  readonly replayMatches: boolean;
  readonly mismatches: readonly string[];
  readonly missingPhones: number;
  readonly sharedPhoneGroups: number;
  readonly eventCounts: readonly Readonly<{kind: string; count: number}>[];
}

export interface TimeMachinePoint {
  readonly date: string;
  readonly revision: number;
  readonly customers: number;
  readonly activeLoans: number;
  readonly loanPrincipal: bigint;
  readonly interestDue: bigint;
  readonly wallet: bigint;
  readonly udhaari: bigint;
  readonly cashNet: bigint;
  readonly bankNet: bigint;
}

export interface TimeMachineComparison {
  readonly before: TimeMachinePoint;
  readonly after: TimeMachinePoint;
  readonly delta: Readonly<{
    revision: number;
    loanPrincipal: bigint;
    interestDue: bigint;
    wallet: bigint;
    udhaari: bigint;
    cashNet: bigint;
    bankNet: bigint;
  }>;
}

export interface SandboxDiffGroup {
  readonly missing: number;
  readonly added: number;
  readonly changed: number;
}

export interface SandboxRestorePreview {
  readonly relationship: 'identical' | 'archive-ahead' | 'archive-older' | 'diverged';
  readonly sharedPrefix: number;
  readonly currentRevision: number;
  readonly archiveRevision: number;
  readonly groups: Readonly<{
    profiles: SandboxDiffGroup;
    loans: SandboxDiffGroup;
    udhaaris: SandboxDiffGroup;
    events: SandboxDiffGroup;
  }>;
  readonly currentTotals: Readonly<{principal: bigint; interestDue: bigint; udhaari: bigint; liquidNet: bigint}>;
  readonly archiveTotals: Readonly<{principal: bigint; interestDue: bigint; udhaari: bigint; liquidNet: bigint}>;
  readonly warningOlderArchive: boolean;
}

export function guardianAudit(ledger: BusinessLedger, asOfDate: string): GuardianAuditReport {
  calendarDay(asOfDate);
  const log = ledger.snapshot();
  const recon = ledger.reconcile();
  const replayed = BusinessLedger.restore(ledger.owner, log);
  const replayedLog = replayed.snapshot();
  const replayedRecon = replayed.reconcile();

  const replayMatches =
    replayed.revision === ledger.revision &&
    replayedLog.length === log.length &&
    log.every((w, i) => w === replayedLog[i]) &&
    replayedRecon.ok &&
    replayedRecon.trialDebit === recon.trialDebit &&
    replayedRecon.trialCredit === recon.trialCredit;

  const phoneCounts = new Map<string, number>();
  let missingPhones = 0;
  for (const p of ledger.listProfiles({role: 'all'})) {
    if (!p.mobile) {
      missingPhones++;
    } else {
      phoneCounts.set(p.mobile, (phoneCounts.get(p.mobile) ?? 0) + 1);
    }
  }
  let sharedPhoneGroups = 0;
  for (const count of phoneCounts.values()) {
    if (count > 1) sharedPhoneGroups++;
  }

  const kinds = new Map<string, number>();
  for (const ev of ledger.history()) {
    kinds.set(ev.kind, (kinds.get(ev.kind) ?? 0) + 1);
  }
  const eventCounts = [...kinds.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([kind, count]) => Object.freeze({kind, count}));

  return Object.freeze({
    ok: recon.ok && replayMatches,
    revision: ledger.revision,
    checkedAccounts: recon.checkedAccounts,
    checkedEntries: ledger.entries().length,
    trialDebit: recon.trialDebit,
    trialCredit: recon.trialCredit,
    replayMatches,
    mismatches: recon.mismatches,
    missingPhones,
    sharedPhoneGroups,
    eventCounts: Object.freeze(eventCounts)
  });
}

function pointAt(ledger: BusinessLedger, date: string): TimeMachinePoint {
  calendarDay(date);
  const snap = ledger.viewAt(date);
  const sum = snap.dashboardSummary(date, date.slice(0, 7));
  return Object.freeze({
    date,
    revision: snap.revision,
    customers: sum.customersCount,
    activeLoans: sum.activeLoans,
    loanPrincipal: sum.totalLoanPrincipal,
    interestDue: sum.totalInterestDue,
    wallet: sum.totalWallet,
    udhaari: sum.totalUdhaariOutstanding,
    cashNet: sum.cashNet,
    bankNet: sum.bankNet
  });
}

export function guardianTimeMachine(ledger: BusinessLedger, baselineDate: string, asOfDate: string): TimeMachineComparison {
  if (calendarDay(baselineDate) > calendarDay(asOfDate)) {
    throw new RangeError('TIMEMACHINE_DATE_ORDER');
  }
  const before = pointAt(ledger, baselineDate);
  const after = pointAt(ledger, asOfDate);
  return Object.freeze({
    before,
    after,
    delta: Object.freeze({
      revision: after.revision - before.revision,
      loanPrincipal: money(after.loanPrincipal - before.loanPrincipal),
      interestDue: money(after.interestDue - before.interestDue),
      wallet: money(after.wallet - before.wallet),
      udhaari: money(after.udhaari - before.udhaari),
      cashNet: money(after.cashNet - before.cashNet),
      bankNet: money(after.bankNet - before.bankNet)
    })
  });
}

const ser = (v: unknown): string => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));

function diffMaps(left: readonly (readonly [string, string])[], right: readonly (readonly [string, string])[]): SandboxDiffGroup {
  const a = new Map(left);
  const b = new Map(right);
  let missing = 0;
  let added = 0;
  let changed = 0;
  for (const [k, v] of a) {
    if (!b.has(k)) missing++;
    else if (b.get(k) !== v) changed++;
  }
  for (const k of b.keys()) {
    if (!a.has(k)) added++;
  }
  return Object.freeze({missing, added, changed});
}

export function compareSandboxBackup(current: BusinessLedger, archive: BusinessLedger, asOfDate: string): SandboxRestorePreview {
  calendarDay(asOfDate);
  const month = asOfDate.slice(0, 7);
  const local = current.snapshot();
  const remote = archive.snapshot();

  let shared = 0;
  while (shared < local.length && shared < remote.length && local[shared] === remote[shared]) {
    shared++;
  }

  let relationship: SandboxRestorePreview['relationship'];
  if (local.length === remote.length && shared === local.length) relationship = 'identical';
  else if (shared === local.length && remote.length > local.length) relationship = 'archive-ahead';
  else if (shared === remote.length && local.length > remote.length) relationship = 'archive-older';
  else relationship = 'diverged';

  const curSum = current.dashboardSummary(asOfDate, month);
  const arcSum = archive.dashboardSummary(asOfDate, month);

  const curEvents = current.history().map((e, i) => [e.id, local[i]!] as const);
  const arcEvents = archive.history().map((e, i) => [e.id, remote[i]!] as const);

  return Object.freeze({
    relationship,
    sharedPrefix: shared,
    currentRevision: current.revision,
    archiveRevision: archive.revision,
    groups: Object.freeze({
      profiles: diffMaps(
        current.listProfiles({role: 'all'}).map(p => [p.id, ser(p)] as const),
        archive.listProfiles({role: 'all'}).map(p => [p.id, ser(p)] as const)
      ),
      loans: diffMaps(
        current.listAllLoans(month).map(l => [l.id, ser(l)] as const),
        archive.listAllLoans(month).map(l => [l.id, ser(l)] as const)
      ),
      udhaaris: diffMaps(
        current.listAllUdhaaris().map(u => [u.id, ser(u)] as const),
        archive.listAllUdhaaris().map(u => [u.id, ser(u)] as const)
      ),
      events: diffMaps(curEvents, arcEvents)
    }),
    currentTotals: Object.freeze({
      principal: curSum.totalLoanPrincipal,
      interestDue: curSum.totalInterestDue,
      udhaari: curSum.totalUdhaariOutstanding,
      liquidNet: money(curSum.cashNet + curSum.bankNet)
    }),
    archiveTotals: Object.freeze({
      principal: arcSum.totalLoanPrincipal,
      interestDue: arcSum.totalInterestDue,
      udhaari: arcSum.totalUdhaariOutstanding,
      liquidNet: money(arcSum.cashNet + arcSum.bankNet)
    }),
    warningOlderArchive: relationship === 'archive-older' || archive.revision < current.revision
  });
}
