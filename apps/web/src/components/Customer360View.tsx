import {useState, type ChangeEvent, type FormEvent} from 'react';
import {
  DEFAULT_ALLOCATION_ORDER,
  formatPaise,
  lateFee,
  parseRate,
  parseRupees,
  PrincipalTimeline,
  settlementQuote,
  type AllocationOrder,
  type InterestMethod,
  type PaymentMedium,
  type Period
} from '@vyaj/financial-core';
import {
  newStableId,
  shiftIsoDate,
  todayIstIso,
  type BusinessEvent,
  type BusinessLedger,
  type JobType,
  type LoanAccountView,
  type ReceiptRecord
} from '@vyaj/domain';
import {buildBigIntUpiUri, generateQrSvgDataUrl} from '@vyaj/reports';
import type {CustomerTab} from '../navigation/router.js';

interface Customer360ViewProps {
  readonly ledger: BusinessLedger;
  readonly customerId: string;
  readonly tab: CustomerTab;
  readonly month: string;
  readonly mask: (rupees: string) => string;
  readonly onSelectTab: (tab: CustomerTab) => void;
  readonly onBack: () => void;
  readonly onCommit: (events: readonly BusinessEvent[], successMsg: string) => Promise<void>;
  readonly onVerifyCriticalPin: (pin: string) => Promise<boolean>;
  readonly onNotifyError: (msg: string) => void;
}

const TABS: readonly Readonly<{id: CustomerTab; label: string}>[] = [
  {id: 'accounts', label: 'हिशोब (Accounts)'},
  {id: 'principal', label: 'मुद्दल / दर'},
  {id: 'promises', label: 'वायदे / संपर्क'},
  {id: 'tools', label: 'साधने (Tools)'}
];

const ALLOC_PRESETS: Readonly<Record<string, {label: string; order: AllocationOrder}>> = {
  interest_first: {label: 'आधी दंड/व्याज -> मुद्दल -> वॉलेट', order: DEFAULT_ALLOCATION_ORDER},
  principal_first: {label: 'आधी मुद्दल -> व्याज -> वॉलेट', order: ['principal', 'lateFee', 'pastDue', 'currentInterest', 'advanceWallet']},
  wallet_only: {label: 'थेट ॲडव्हान्स वॉलेटमध्ये जमा', order: ['advanceWallet']}
};

async function compressImageToBase64(file: File): Promise<{mime: 'image/jpeg' | 'image/png' | 'image/webp'; dataBase64: string}> {
  const allowed = ['image/jpeg', 'image/png', 'image/webp'] as const;
  const fallbackMime: 'image/jpeg' | 'image/png' | 'image/webp' =
    file.type === 'image/png' ? 'image/png' : file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';

  // Compress via canvas if browser supports it so encrypted event stays well under 64 KB
  if (typeof document !== 'undefined' && typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(file);
    try {
      const maxDim = 900;
      const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.trunc(bmp.width * scale));
      canvas.height = Math.max(1, Math.trunc(bmp.height * scale));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
        const b64 = dataUrl.split(',')[1] ?? '';
        if (b64.length > 0 && b64.length <= 90_000) {
          return {mime: 'image/jpeg', dataBase64: b64};
        }
      }
    } finally {
      bmp.close();
    }
  }

  const rawBuf = new Uint8Array(await file.arrayBuffer());
  if (rawBuf.byteLength > 64_000) throw new Error('फाईल ६४ KB पेक्षा मोठी आहे. लहान फोटो निवडा.');
  let bin = '';
  for (let i = 0; i < rawBuf.length; i++) bin += String.fromCharCode(rawBuf[i]!);
  const mime = allowed.includes(fallbackMime) ? fallbackMime : 'image/jpeg';
  return {mime, dataBase64: btoa(bin)};
}

export function Customer360View({
  ledger,
  customerId,
  tab,
  month,
  mask,
  onSelectTab,
  onBack,
  onCommit,
  onVerifyCriticalPin,
  onNotifyError
}: Customer360ViewProps) {
  const today = todayIstIso();
  const c360 = ledger.getCustomer360(customerId, month);
  const biz = ledger.businessProfile();
  const allGuarantors = ledger.listProfiles({role: 'guarantor'});
  const docs = ledger.listDocuments(customerId, false);

  // Payment form state
  const [payLoanId, setPayLoanId] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [payMedium, setPayMedium] = useState<PaymentMedium>('cash');
  const [allocPreset, setAllocPreset] = useState<string>('interest_first');
  const [payNote, setPayNote] = useState('');

  // Manual Past Due / Late Fee controls
  const [manualDueAmt, setManualDueAmt] = useState('');
  const [manualDueAction, setManualDueAction] = useState<'add' | 'remove'>('add');
  const [lateFeeAmt, setLateFeeAmt] = useState('');
  const [lateFeeAction, setLateFeeAction] = useState<'assess' | 'waive'>('assess');

  // Digital Receipt + Correction modal state
  const [activeReceipt, setActiveReceipt] = useState<ReceiptRecord | null>(null);
  const [correctingReceipt, setCorrectingReceipt] = useState<ReceiptRecord | null>(null);
  const [correctAmt, setCorrectAmt] = useState('');
  const [correctReason, setCorrectReason] = useState('');

  // Promissory Note (वचनचिठ्ठी) & Full Passbook A4 Print modals
  const [showVachan, setShowVachan] = useState(false);
  const [showPassbook, setShowPassbook] = useState(false);

  // New loan form state (with Fixed Monthly Interest & Late Fee options)
  const [loanLabel, setLoanLabel] = useState('');
  const [loanPrincipal, setLoanPrincipal] = useState('');
  const [loanRate, setLoanRate] = useState(biz.defaultRate || '3');
  const [loanPeriod, setLoanPeriod] = useState<Period>('monthly');
  const [loanMethod, setLoanMethod] = useState<InterestMethod>('reducing');
  const [loanFixedMonthly, setLoanFixedMonthly] = useState('');
  const [loanInterestDay, setLoanInterestDay] = useState('0');
  const [loanLateFeePerDay, setLoanLateFeePerDay] = useState('0');
  const [loanMedium, setLoanMedium] = useState<PaymentMedium>('cash');
  const [loanCompound, setLoanCompound] = useState(false);

  // Principal & Terms change form state
  const [chgLoanId, setChgLoanId] = useState('');
  const [chgKind, setChgKind] = useState<'add' | 'reduce'>('add');
  const [chgAmount, setChgAmount] = useState('');
  const [chgMedium, setChgMedium] = useState<PaymentMedium>('cash');
  const [chgMonth, setChgMonth] = useState(month);
  const [newRateText, setNewRateText] = useState('');
  const [newFixedText, setNewFixedText] = useState('');
  const [newTermsMonth, setNewTermsMonth] = useState(month);

  // Quick Profile Edit state
  const [editingProfile, setEditingProfile] = useState(false);
  const [editName, setEditName] = useState(c360?.profile.name ?? '');
  const [editMobile, setEditMobile] = useState(c360?.profile.mobile ?? '');
  const [editJob, setEditJob] = useState<JobType>(c360?.profile.jobType ?? '');
  const [editGuarantor, setEditGuarantor] = useState(c360?.profile.guarantorText ?? '');
  const [editNote, setEditNote] = useState(c360?.profile.note ?? '');

  // Guarantor link
  const [guarantorPick, setGuarantorPick] = useState('');

  // Promise & UPI QR state
  const [promiseDate, setPromiseDate] = useState(shiftIsoDate(today, 3));
  const [promiseAmt, setPromiseAmt] = useState('0');
  const [promiseNote, setPromiseNote] = useState('');
  const [qrAmountText, setQrAmountText] = useState('');

  // Atomic Foreclosure Execution state
  const [quoteLoanId, setQuoteLoanId] = useState('');
  const [settleProration, setSettleProration] = useState<'pro-rata' | 'full-month'>('pro-rata');
  const [waiverText, setWaiverText] = useState('0');
  const [settleMedium, setSettleMedium] = useState<PaymentMedium>('cash');
  const [settleNote, setSettleNote] = useState('संपूर्ण हिशोब पूर्ण');
  const [settlePin, setSettlePin] = useState('');

  // New Udhaari form
  const [udLabel, setUdLabel] = useState('');
  const [udAmount, setUdAmount] = useState('');
  const [udMedium, setUdMedium] = useState<PaymentMedium>('cash');

  // Document Vault state
  const [docName, setDocName] = useState('');
  const [docBusy, setDocBusy] = useState(false);

  if (!c360) {
    return (
      <section className="card">
        <p className="error">ग्राहक सापडला नाही.</p>
        <button type="button" onClick={onBack}>← परत जा</button>
      </section>
    );
  }

  const activeLoans = c360.loans.filter(l => l.status === 'active');
  const effectivePayLoanId = payLoanId || activeLoans[0]?.id || '';
  const effectiveChgLoanId = chgLoanId || activeLoans[0]?.id || '';
  const effectiveQuoteLoan: LoanAccountView | undefined =
    c360.loans.find(l => l.id === quoteLoanId) ?? activeLoans[0];

  // Offline UPI Payment Request QR
  let upiQrUrl = '';
  let upiUri = '';
  if (biz.upiId) {
    try {
      const reqPaise = qrAmountText.trim()
        ? parseRupees(qrAmountText)
        : c360.totalInterestDue > 0n
          ? c360.totalInterestDue
          : 0n;
      upiUri = buildBigIntUpiUri({
        upiId: biz.upiId,
        payeeName: biz.name,
        amountPaise: reqPaise,
        note: `${c360.profile.name} Vyaj`
      });
      if (upiUri) upiQrUrl = generateQrSvgDataUrl(upiUri);
    } catch {
      upiQrUrl = '';
    }
  }

  // Live Settlement Quote Calculation
  let quotePreview: ReturnType<typeof settlementQuote> | null = null;
  if (effectiveQuoteLoan && tab === 'tools') {
    try {
      const tl = new PrincipalTimeline(
        effectiveQuoteLoan.currentPrincipal,
        month,
        effectiveQuoteLoan.currentInterestRate
      );
      quotePreview = settlementQuote({
        month: tl.view(month),
        startDate: `${month}-01`,
        asOf: today.slice(0, 7) === month ? today : `${month}-01`,
        paidCurrent: 0n,
        pastDue: effectiveQuoteLoan.pastDueInterest,
        lateFee: effectiveQuoteLoan.lateFeeDue,
        wallet: effectiveQuoteLoan.wallet,
        waiver: parseRupees(waiverText || '0'),
        proration: 'assessed-month'
      });
    } catch {
      quotePreview = null;
    }
  }

  async function handleOpenLoan(e: FormEvent) {
    e.preventDefault();
    let principal: bigint;
    let rate: bigint;
    let fixedMonthly: bigint | null = null;
    let feePerDay = 0n;
    try {
      principal = parseRupees(loanPrincipal);
      rate = parseRate(loanRate);
      if (loanFixedMonthly.trim() && loanFixedMonthly.trim() !== '0') {
        fixedMonthly = parseRupees(loanFixedMonthly);
      }
      if (loanLateFeePerDay.trim() && loanLateFeePerDay.trim() !== '0') {
        feePerDay = parseRupees(loanLateFeePerDay);
      }
    } catch {
      onNotifyError('कृपया योग्य मुद्दल (₹), व्याज दर (%) किंवा निश्चित व्याज टाका.');
      return;
    }
    const iDay = Math.max(0, Math.min(31, parseInt(loanInterestDay, 10) || 0));
    const ev: BusinessEvent = {
      kind: 'loan.open',
      id: newStableId('ev'),
      date: today,
      accountId: newStableId('ln'),
      customerId,
      label: loanLabel || 'व्याज खाते',
      principal,
      terms: {rate, period: loanPeriod, method: loanMethod, flatBase: loanMethod === 'flat' ? principal : null, fixedMonthly},
      medium: loanMedium,
      compoundEnabled: loanCompound,
      interestDay: iDay,
      lateFeePerDay: feePerDay
    };
    await onCommit([ev], 'नवीन कर्ज खाते उघडले.');
    setLoanLabel('');
    setLoanPrincipal('');
    setLoanFixedMonthly('');
    onSelectTab('accounts');
  }

  async function handleOpenUdhaari(e: FormEvent) {
    e.preventDefault();
    let amt: bigint;
    try { amt = parseRupees(udAmount); } catch { onNotifyError('कृपया योग्य उधारी रक्कम टाका.'); return; }
    const ev: BusinessEvent = {
      kind: 'udhaari.open',
      id: newStableId('ev'),
      date: today,
      accountId: newStableId('ud'),
      customerId,
      label: udLabel || 'उधारी खाते',
      amount: amt,
      medium: udMedium,
      note: ''
    };
    await onCommit([ev], 'नवीन उधारी खाते उघडले.');
    setUdLabel('');
    setUdAmount('');
  }

  async function handleCollect(e: FormEvent) {
    e.preventDefault();
    if (!effectivePayLoanId) return;
    let amt: bigint;
    try { amt = parseRupees(payAmount); } catch { onNotifyError('कृपया योग्य वसुली रक्कम टाका.'); return; }
    const preset = ALLOC_PRESETS[allocPreset] ?? ALLOC_PRESETS['interest_first']!;
    const ev: BusinessEvent = {
      kind: 'loan.payment',
      id: newStableId('pay'),
      date: today,
      accountId: effectivePayLoanId,
      amount: amt,
      medium: payMedium,
      allocationOrder: preset.order,
      note: payNote
    };
    await onCommit([ev], 'पेमेंट अचूक जमा झाले (Double-Entry Verified).');
    setPayAmount('');
    setPayNote('');
  }

  async function handleManualDue(e: FormEvent) {
    e.preventDefault();
    if (!effectivePayLoanId) return;
    let amt: bigint;
    try { amt = parseRupees(manualDueAmt); } catch { onNotifyError('योग्य मॅन्युअल बाकी रक्कम टाका.'); return; }
    await onCommit(
      [{kind: 'loan.manual_due', id: newStableId('md'), date: today, accountId: effectivePayLoanId, month, action: manualDueAction, amount: amt, note: ''}],
      manualDueAction === 'add' ? 'मॅन्युअल बाकी जोडली.' : 'मॅन्युअल बाकी कमी केली.'
    );
    setManualDueAmt('');
  }

  async function handleLateFeeAction(e: FormEvent) {
    e.preventDefault();
    if (!effectivePayLoanId) return;
    let amt: bigint;
    try { amt = parseRupees(lateFeeAmt); } catch { onNotifyError('योग्य विलंब दंड रक्कम टाका.'); return; }
    await onCommit(
      [{kind: 'loan.late_fee', id: newStableId('lf'), date: today, accountId: effectivePayLoanId, action: lateFeeAction, amount: amt, note: ''}],
      lateFeeAction === 'assess' ? 'विलंब दंड आकारला.' : 'विलंब दंड माफ (Waive) केला.'
    );
    setLateFeeAmt('');
  }

  async function handleCorrectReceipt(e: FormEvent) {
    e.preventDefault();
    if (!correctingReceipt) return;
    let amt: bigint;
    try { amt = parseRupees(correctAmt); } catch { onNotifyError('योग्य सुधारित रक्कम टाका.'); return; }
    await onCommit(
      [{
        kind: 'loan.receipt_correct',
        id: newStableId('adj'),
        date: today,
        accountId: correctingReceipt.accountId,
        targetReceiptId: correctingReceipt.id,
        newAmount: amt,
        reason: correctReason
      }],
      'पावती दुरुस्ती अचूक नोंदवली (मूळ पावती सुरक्षित ठेवली).'
    );
    setCorrectingReceipt(null);
    setCorrectAmt('');
    setCorrectReason('');
  }

  async function handleResetMonth(loanId: string) {
    await onCommit(
      [{kind: 'loan.reset_month_payment', id: newStableId('rst'), date: today, accountId: loanId, month, reason: 'खुल्या महिन्याची जमा रीसेट'}],
      `${month} महिन्याची वसुली सुरक्षित रीसेट केली (जर्नल व वॉलेट परत आणले).`
    );
  }

  async function handleExecuteSettlement(e: FormEvent) {
    e.preventDefault();
    if (!effectiveQuoteLoan || !quotePreview) return;
    if (!/^\d{6}$/.test(settlePin)) {
      onNotifyError('खाते बंद सेटलमेंटसाठी ६ अंकी Critical PIN आवश्यक आहे.');
      return;
    }
    const pinOk = await onVerifyCriticalPin(settlePin);
    setSettlePin('');
    if (!pinOk) {
      onNotifyError('चुकीचा ६ अंकी PIN — खाते बंद सेटलमेंट नाकारले.');
      return;
    }

    const chosen = settleProration === 'pro-rata' ? quotePreview.proRata : quotePreview.fullMonth;
    // Unassessed additional interest needed to reach the quote's interest figure
    const unassessedDelta = chosen.interest > effectiveQuoteLoan.currentMonthDue
      ? chosen.interest - effectiveQuoteLoan.currentMonthDue
      : 0n;

    const events: BusinessEvent[] = [
      {
        kind: 'loan.settle',
        id: newStableId('settle'),
        date: today,
        accountId: effectiveQuoteLoan.id,
        proration: settleProration,
        interestAccrued: unassessedDelta,
        waiver: chosen.waiver,
        walletApplied: chosen.walletApplied,
        cashCollected: chosen.payable,
        medium: chosen.payable > 0n ? settleMedium : 'none',
        note: settleNote
      }
    ];
    await onCommit(events, 'खाते बंद सेटलमेंट अखंड (Atomic) पूर्ण झाले! शिल्लक ₹0.00.');
  }

  async function handlePrincipalChange(e: FormEvent) {
    e.preventDefault();
    if (!effectiveChgLoanId) return;
    let amt: bigint;
    try { amt = parseRupees(chgAmount); } catch { onNotifyError('कृपया योग्य मुद्दल रक्कम टाका.'); return; }
    await onCommit(
      [{
        kind: 'loan.principal_change',
        id: newStableId('pc'),
        date: today,
        accountId: effectiveChgLoanId,
        effectiveMonth: chgMonth,
        changeKind: chgKind,
        amount: amt,
        medium: chgMedium,
        note: chgKind === 'add' ? 'मुद्दल वाढ' : 'मुद्दल परतफेड'
      }],
      'मुद्दल बदल नोंदवला (मूळ मुद्दल सुरक्षित ठेवले).'
    );
    setChgAmount('');
  }

  async function handleTermsChange(e: FormEvent) {
    e.preventDefault();
    const target = activeLoans.find(l => l.id === effectiveChgLoanId);
    if (!target) return;
    let rateVal = target.currentInterestRate.rate;
    let fixedVal: bigint | null = target.currentInterestRate.fixedMonthly;
    try {
      if (newRateText.trim()) rateVal = parseRate(newRateText);
      if (newFixedText.trim() === '0') fixedVal = null;
      else if (newFixedText.trim()) fixedVal = parseRupees(newFixedText);
    } catch {
      onNotifyError('कृपया योग्य दर (%) किंवा निश्चित व्याज (₹) टाका.');
      return;
    }
    await onCommit(
      [{
        kind: 'loan.terms_change',
        id: newStableId('tc'),
        date: today,
        accountId: target.id,
        effectiveMonth: newTermsMonth,
        terms: {...target.currentInterestRate, rate: rateVal, fixedMonthly: fixedVal},
        note: 'दर / निश्चित व्याज बदल'
      }],
      `${newTermsMonth} पासून नवीन व्याज दर/निश्चित व्याज लागू झाले (मागील महिने अबाधित).`
    );
    setNewRateText('');
    setNewFixedText('');
  }

  async function handleProfileSave(e: FormEvent) {
    e.preventDefault();
    if (!c360) return;
    await onCommit(
      [{
        kind: 'profile.update',
        id: newStableId('pu'),
        date: today,
        profileId: customerId,
        fields: {
          ...c360.profile,
          name: editName,
          mobile: editMobile,
          jobType: editJob,
          guarantorText: editGuarantor,
          note: editNote
        }
      }],
      'ग्राहक प्रोफाइल अपडेट झाले (आर्थिक नोंदी अबाधित).'
    );
    setEditingProfile(false);
  }

  async function handleDocUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setDocBusy(true);
    try {
      const {mime, dataBase64} = await compressImageToBase64(file);
      await onCommit(
        [{
          kind: 'document.attach',
          id: newStableId('ev'),
          date: today,
          docId: newStableId('doc'),
          customerId,
          name: docName.trim() || file.name.slice(0, 60),
          mime,
          dataBase64
        }],
        'कागदपत्र AES-256-GCM एन्क्रिप्टेड स्टोरेजमध्ये जतन झाले.'
      );
      setDocName('');
    } catch (err) {
      onNotifyError(err instanceof Error ? err.message : 'कागदपत्र अपलोड अयशस्वी.');
    } finally {
      setDocBusy(false);
    }
  }

  async function handleCreatePromise(e: FormEvent) {
    e.preventDefault();
    let amt: bigint;
    try { amt = parseRupees(promiseAmt || '0'); } catch { onNotifyError('कृपया योग्य अपेक्षित रक्कम टाका.'); return; }
    await onCommit(
      [{
        kind: 'promise.create',
        id: newStableId('ev'),
        date: today,
        promiseId: newStableId('pr'),
        customerId,
        accountId: activeLoans[0]?.id ?? null,
        dueDate: promiseDate,
        expectedAmount: amt,
        note: promiseNote
      }],
      'नवीन वायदा नोंदवला.'
    );
    setPromiseNote('');
  }

  async function handleLinkGuarantor() {
    if (!guarantorPick) return;
    await onCommit(
      [{kind: 'guarantor.link', id: newStableId('gl'), date: today, customerId, guarantorId: guarantorPick, accountId: null}],
      'जामीनदार जोडला.'
    );
    setGuarantorPick('');
  }

  return (
    <section className="stack">
      <div className="card no-print">
        <div className="topbar">
          <div>
            <button type="button" onClick={onBack} style={{marginRight: 8}}>← यादी</button>
            <strong style={{fontSize: '1.15rem'}}>{c360.profile.name}</strong>
            <div className="muted">
              {c360.profile.mobile || 'मोबाईल नाही'} · {c360.profile.companyDept || c360.profile.jobType || 'ग्राहक'}
            </div>
          </div>
          <div className="actions">
            <button
              type="button"
              onClick={() => {
                setActiveReceipt(null);
                setShowVachan(false);
                setShowPassbook(true);
              }}
            >
              📖 A4 पासबुक
            </button>
            {c360.profile.mobile.replace(/\D/g, '').length >= 10 && (
              <>
                <a className="btn-link" href={`tel:${c360.profile.mobile.replace(/[^\d+]/g, '')}`}>📞 कॉल</a>
                <a
                  className="btn-link"
                  target="_blank"
                  rel="noreferrer"
                  href={`https://wa.me/91${c360.profile.mobile.replace(/\D/g, '').slice(-10)}?text=${encodeURIComponent(
                    `मिनी स्टेटमेंट (${biz.name})\nदिनांक: ${today}\nग्राहक: ${c360.profile.name}\nचालू व्याज बाकी: ₹${formatPaise(c360.totalInterestDue)}\nॲडव्हान्स वॉलेट: ₹${formatPaise(c360.totalWallet)}\nउधारी बाकी: ₹${formatPaise(c360.totalUdhaariOutstanding)}${biz.upiId ? `\nUPI: ${biz.upiId}` : ''}`
                  )}`}
                >
                  📄 WA स्टेटमेंट
                </a>
                <a
                  className="btn-link"
                  target="_blank"
                  rel="noreferrer"
                  href={`https://wa.me/91${c360.profile.mobile.replace(/\D/g, '').slice(-10)}?text=${encodeURIComponent(
                    `नमस्कार ${c360.profile.name}, कृपया आपल्या व्याज हिशोबाबाबत संपर्क साधावा.${biz.upiId ? `\nUPI: ${biz.upiId}` : ''}`
                  )}`}
                >
                  💬 WhatsApp
                </a>
              </>
            )}
          </div>
        </div>

        <div className="metrics">
          <article className="metric"><small>सध्याचे मुद्दल</small><strong>{mask(formatPaise(c360.totalLoanPrincipal))}</strong></article>
          <article className="metric"><small>एकूण व्याज बाकी</small><strong>{mask(formatPaise(c360.totalInterestDue))}</strong></article>
          <article className="metric"><small>ॲडव्हान्स वॉलेट</small><strong>{mask(formatPaise(c360.totalWallet))}</strong></article>
          <article className="metric"><small>उधारी बाकी</small><strong>{mask(formatPaise(c360.totalUdhaariOutstanding))}</strong></article>
        </div>

        <div className="actions" style={{marginTop: 12}}>
          {TABS.map(t => (
            <button key={t.id} type="button" aria-pressed={tab === t.id} onClick={() => onSelectTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Digital Receipt Modal + Offline UPI QR */}
      {activeReceipt && (
        <div className="card print-sheet">
          <div className="topbar no-print">
            <h3>🧾 डिजिटल जमा पावती (Pure White A4)</h3>
            <div className="actions">
              <button type="button" className="primary" onClick={() => window.print()}>🖨️ प्रिंट / PDF</button>
              <button type="button" onClick={() => setActiveReceipt(null)}>बंद करा ✕</button>
            </div>
          </div>
          <div className="receipt-box">
            <h2 style={{margin: '0 0 4px'}}>{biz.name}</h2>
            <div className="muted">{biz.ownerName || ''} {biz.address ? `· ${biz.address}` : ''}</div>
            <hr />
            <p><b>पावती क्र.:</b> {activeReceipt.id}</p>
            <p><b>दिनांक:</b> {activeReceipt.date} · <b>माध्यम:</b> {activeReceipt.medium}</p>
            <p><b>ग्राहक:</b> {c360.profile.name} ({c360.profile.mobile || '-'})</p>
            <p><b>जमा रक्कम:</b> <strong>₹{formatPaise(activeReceipt.amount)}</strong></p>
            {activeReceipt.note && <p><b>तपशील:</b> {activeReceipt.note}</p>}
            {activeReceipt.reversed && <p className="error">ही पावती नंतर रीसेट/रद्द करण्यात आली आहे.</p>}
            {biz.upiId && upiQrUrl && (
              <div style={{marginTop: 8}}>
                <img src={upiQrUrl} alt="Offline UPI QR" style={{width: 140, height: 140, background: '#fff', padding: 4, borderRadius: 8}} />
                <div className="muted">UPI ID: {biz.upiId} (१००% ऑफलाईन Vector QR)</div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Full Customer Passbook Pure-White A4 Print Sheet */}
      {showPassbook && (
        <div className="card print-sheet">
          <div className="topbar no-print">
            <h3>📖 ग्राहक संपूर्ण पासबुक (Pure-White A4)</h3>
            <div className="actions">
              <button
                type="button"
                className="primary"
                onClick={() => {
                  document.body.classList.remove('print-landscape');
                  document.body.classList.add('print-portrait');
                  window.setTimeout(() => window.print(), 60);
                }}
              >
                🖨️ A4 प्रिंट / PDF
              </button>
              <button type="button" onClick={() => setShowPassbook(false)}>बंद करा ✕</button>
            </div>
          </div>
          <div className="receipt-box">
            <h2 style={{margin: '0 0 4px'}}>{biz.name} — ग्राहक पासबुक</h2>
            <div className="muted">
              दिनांक: {today} · ग्राहक: <b>{c360.profile.name}</b> ({c360.profile.mobile || '-'})
            </div>
            <div className="row-nums" style={{margin: '10px 0'}}>
              <span>सध्याचे मुद्दल: <b>₹{formatPaise(c360.totalLoanPrincipal)}</b></span>
              <span>एकूण व्याज बाकी: <b>₹{formatPaise(c360.totalInterestDue)}</b></span>
              <span>वॉलेट: <b>₹{formatPaise(c360.totalWallet)}</b></span>
              <span>उधारी बाकी: <b>₹{formatPaise(c360.totalUdhaariOutstanding)}</b></span>
            </div>
            <div className="table-scroll">
              <table className="report-table">
                <thead>
                  <tr>
                    <th>दिनांक</th>
                    <th>प्रकार</th>
                    <th>माध्यम</th>
                    <th>रक्कम (₹)</th>
                    <th>तपशील</th>
                  </tr>
                </thead>
                <tbody>
                  {c360.loans.flatMap(l => l.receipts).slice().sort((a, b) => a.date.localeCompare(b.date)).map(r => (
                    <tr key={r.id}>
                      <td>{r.date}</td>
                      <td>{r.kind}{r.reversed ? ' (REVERSED)' : ''}</td>
                      <td>{r.medium}</td>
                      <td>₹{formatPaise(r.amount)}</td>
                      <td>{r.note || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Promissory Note (वचनचिठ्ठी) Print Box */}
      {showVachan && (
        <div className="card print-sheet">
          <div className="topbar no-print">
            <h3>📜 वचनचिठ्ठी (Promissory Note)</h3>
            <div className="actions">
              <button type="button" className="primary" onClick={() => window.print()}>🖨️ A4 प्रिंट / PDF</button>
              <button type="button" onClick={() => setShowVachan(false)}>बंद करा ✕</button>
            </div>
          </div>
          <div className="receipt-box">
            <h2 style={{textAlign: 'center', margin: '0 0 8px'}}>वचनचिठ्ठी (Promissory Note — संदर्भ मसुदा)</h2>
            <p>दिनांक: <b>{today}</b> · ठिकाण: {biz.address || '____________'}</p>
            <p>
              मी खाली सही करणारा/करणारी <b>{c360.profile.name}</b> (मोबाईल: {c360.profile.mobile || '__________'}),
              या वचनचिठ्ठीद्वारे लिहून देतो की, <b>{biz.name}</b> ({biz.ownerName || 'मालक'}) यांजकडून मी वैयक्तिक/व्यावसायिक कारणासाठी
              एकूण मुद्दल रक्कम <b>₹{formatPaise(c360.totalLoanPrincipal)}</b> रोख/बँक स्वरूपात स्वीकारली आहे.
              ठरलेल्या व्याजदरानुसार व अटींनुसार सदर रक्कम व्याजासह परतफेड करण्याचे मी मान्य करतो.
            </p>
            {c360.linkedGuarantors.length > 0 && (
              <p><b>संदर्भ जामीनदार:</b> {c360.linkedGuarantors.map(g => `${g.name} (${g.mobile || '-'})`).join(', ')}</p>
            )}
            <div className="row-main" style={{marginTop: 28}}>
              <span>देणार सही: ________________</span>
              <span>घेणार सही ({c360.profile.name}): ________________</span>
            </div>
            <p className="muted" style={{marginTop: 12}}>टीप: हा स्वाक्षरी नसलेला संदर्भ मसुदा आहे; कायदेशीर वापरासाठी योग्य मुद्रांकावर स्वाक्षरी आवश्यक.</p>
          </div>
        </div>
      )}

      {/* Receipt Correction Form */}
      {correctingReceipt && (
        <form className="card stack no-print" onSubmit={handleCorrectReceipt}>
          <h3>✏️ पावती दुरुस्ती ({correctingReceipt.id}) — मूळ पावती सुरक्षित राहील</h3>
          <div className="muted">मूळ रक्कम: ₹{formatPaise(correctingReceipt.amount)} · तारीख: {correctingReceipt.date}</div>
          <div className="grid-form">
            <label>योग्य सुधारित रक्कम (₹) *<input value={correctAmt} onChange={e => setCorrectAmt(e.target.value)} required /></label>
            <label>दुरुस्तीचे कारण *<input value={correctReason} onChange={e => setCorrectReason(e.target.value)} placeholder="उदा. टायपिंग चूक" required /></label>
          </div>
          <div className="actions">
            <button type="submit" className="primary">दुरुस्ती नोंदवा</button>
            <button type="button" onClick={() => setCorrectingReceipt(null)}>रद्द</button>
          </div>
        </form>
      )}

      {tab === 'accounts' && (
        <>
          <div className="card stack no-print">
            <h3>सक्रिय व मागील कर्ज खाती ({c360.loans.length})</h3>
            {c360.loans.length === 0 ? (
              <p className="muted">या ग्राहकाचे कर्ज खाते नाही. &ldquo;साधने&rdquo; टॅबमधून नवीन कर्ज खाते उघडा.</p>
            ) : (
              c360.loans.map(l => {
                const lfEstimate = l.interestDay > 0 && l.lateFeePerDay > 0n
                  ? lateFee(month, l.interestDay, today, l.lateFeePerDay, l.currentMonthDue === 0n, l.status !== 'active')
                  : null;
                return (
                  <article key={l.id} className="row-item">
                    <div className="row-main">
                      <div>
                        <strong>{l.label}</strong> <span className="pill">{l.status}</span>
                        {l.compoundEnabled && <span className="pill">Compound ON</span>}
                        {l.currentInterestRate.fixedMonthly !== null && (
                          <span className="pill">निश्चित: ₹{formatPaise(l.currentInterestRate.fixedMonthly)}</span>
                        )}
                        <div className="muted">
                          मूळ मुद्दल: {mask(formatPaise(l.originalPrincipal))} · सध्याचे: <b>{mask(formatPaise(l.currentPrincipal))}</b>
                        </div>
                        <div className="muted">
                          मासिक व्याज: {mask(formatPaise(l.monthlyInterestEstimate))} · व्याज बाकी: <b>{mask(formatPaise(l.totalInterestDue))}</b> · दंड बाकी: <b>{mask(formatPaise(l.lateFeeDue))}</b> · वॉलेट: {mask(formatPaise(l.wallet))}
                        </div>
                        {lfEstimate && lfEstimate.fee > 0n && (
                          <div className="muted">अंदाजित विलंब दंड ({lfEstimate.daysLate} दिवस उशीर): ₹{formatPaise(lfEstimate.fee)}</div>
                        )}
                      </div>
                    </div>
                    {l.status === 'active' && (
                      <div className="actions">
                        {!l.currentMonthAssessed && (
                          <button type="button" className="primary" onClick={() => onCommit([{kind: 'loan.assess', id: newStableId('as'), date: today, accountId: l.id, month}], `${month} चे व्याज आकारले.`)}>
                            {month} चे व्याज आकारा
                          </button>
                        )}
                        {l.wallet > 0n && l.totalInterestDue > 0n && (
                          <button
                            type="button"
                            onClick={() => onCommit([{kind: 'loan.wallet_apply', id: newStableId('wal'), date: today, accountId: l.id, amount: l.wallet < l.totalInterestDue ? l.wallet : l.totalInterestDue, note: 'वॉलेट समायोजन'}], 'वॉलेटमधून व्याज जमा झाले (Non-cash).')}
                          >
                            वॉलेटमधून व्याज जमा
                          </button>
                        )}
                        {l.compoundEnabled && l.pastDueInterest > 0n && (
                          <button type="button" onClick={() => onCommit([{kind: 'loan.compound', id: newStableId('cmp'), date: today, accountId: l.id, month}], 'मागील बाकी व्याज मुद्दलात जमा (Non-cash).')}>
                            चक्रवाढ करा
                          </button>
                        )}
                        <button type="button" onClick={() => handleResetMonth(l.id)}>
                          ↺ {month} जमा रीसेट
                        </button>
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>

          {activeLoans.length > 0 && (
            <>
              <form className="card stack no-print" onSubmit={handleCollect}>
                <h3>व्याज / दंड / मुद्दल वसुली नोंदवा</h3>
                <div className="grid-form">
                  <label>
                    खाते निवडा
                    <select value={effectivePayLoanId} onChange={e => setPayLoanId(e.target.value)}>
                      {activeLoans.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
                    </select>
                  </label>
                  <label>रक्कम (₹) *<input value={payAmount} onChange={e => setPayAmount(e.target.value)} placeholder="उदा. 1500" required /></label>
                  <label>
                    माध्यम
                    <select value={payMedium} onChange={e => setPayMedium(e.target.value as PaymentMedium)}>
                      <option value="cash">रोख (Cash)</option>
                      <option value="upi">UPI (बँक)</option>
                      <option value="bank">बँक (Bank)</option>
                    </select>
                  </label>
                  <label>
                    विभागणी क्रम
                    <select value={allocPreset} onChange={e => setAllocPreset(e.target.value)}>
                      {Object.entries(ALLOC_PRESETS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                    </select>
                  </label>
                </div>
                <label>टीप / UTR संदर्भ<input value={payNote} onChange={e => setPayNote(e.target.value)} maxLength={120} /></label>
                <button type="submit" className="primary">पावती नोंदवा</button>
              </form>

              <div className="grid-form no-print">
                <form className="card stack" onSubmit={handleManualDue}>
                  <h4>मॅन्युअल बाकी जोडा / कमी करा ({month})</h4>
                  <select value={manualDueAction} onChange={e => setManualDueAction(e.target.value as 'add' | 'remove')}>
                    <option value="add">मॅन्युअल बाकी जोडा (+)</option>
                    <option value="remove">मॅन्युअल बाकी कमी करा (-)</option>
                  </select>
                  <input value={manualDueAmt} onChange={e => setManualDueAmt(e.target.value)} placeholder="रक्कम (₹)" required />
                  <button type="submit">मॅन्युअल बाकी सेव्ह</button>
                </form>

                <form className="card stack" onSubmit={handleLateFeeAction}>
                  <h4>विलंब दंड आकारणी / माफी (Late Fee)</h4>
                  <select value={lateFeeAction} onChange={e => setLateFeeAction(e.target.value as 'assess' | 'waive')}>
                    <option value="assess">विलंब दंड आकारा (+)</option>
                    <option value="waive">विलंब दंड माफ करा (Waive)</option>
                  </select>
                  <input value={lateFeeAmt} onChange={e => setLateFeeAmt(e.target.value)} placeholder="रक्कम (₹)" required />
                  <button type="submit">विलंब दंड सेव्ह</button>
                </form>
              </div>
            </>
          )}

          <div className="card no-print">
            <h3>पासबुक नोंदी व डिजिटल पावत्या</h3>
            {c360.loans.flatMap(l => l.receipts).length === 0 ? (
              <p className="muted">अजून नोंदी नाहीत.</p>
            ) : (
              c360.loans.flatMap(l => l.receipts).slice().reverse().slice(0, 25).map(r => (
                <div key={r.id} className="row-item">
                  <div className="row-main">
                    <span>
                      <b>{r.date}</b> · {r.kind} ({r.medium}) {r.reversed && <span className="pill">REVERSED</span>}
                    </span>
                    <strong>{mask(formatPaise(r.amount))}</strong>
                  </div>
                  {r.note && <div className="muted">{r.note}</div>}
                  <div className="actions">
                    <button type="button" onClick={() => { setShowPassbook(false); setShowVachan(false); setActiveReceipt(r); }}>🧾 पावती + QR</button>
                    {r.kind === 'payment' && !r.reversed && (
                      <button
                        type="button"
                        onClick={() => {
                          setCorrectingReceipt(r);
                          setCorrectAmt((r.amount / 100n).toString());
                          setCorrectReason('');
                        }}
                      >
                        ✏️ रक्कम दुरुस्ती
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}

      {tab === 'principal' && (
        <div className="stack no-print">
          {activeLoans.length > 0 && (
            <>
              <form className="card stack" onSubmit={handlePrincipalChange}>
                <h3>मुद्दल वाढ / परतफेड (मूळ मुद्दल अबाधित राहील)</h3>
                <div className="grid-form">
                  <label>
                    खाते
                    <select value={effectiveChgLoanId} onChange={e => setChgLoanId(e.target.value)}>
                      {activeLoans.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
                    </select>
                  </label>
                  <label>
                    प्रकार
                    <select value={chgKind} onChange={e => setChgKind(e.target.value as 'add' | 'reduce')}>
                      <option value="add">मुद्दल वाढवा (Top-up)</option>
                      <option value="reduce">मुद्दल कमी करा (Repay)</option>
                    </select>
                  </label>
                  <label>रक्कम (₹)<input value={chgAmount} onChange={e => setChgAmount(e.target.value)} required /></label>
                  <label>प्रभावी महिना<input type="month" value={chgMonth} onChange={e => setChgMonth(e.target.value)} required /></label>
                  <label>
                    माध्यम
                    <select value={chgMedium} onChange={e => setChgMedium(e.target.value as PaymentMedium)}>
                      <option value="cash">रोख</option>
                      <option value="upi">UPI</option>
                      <option value="bank">बँक</option>
                    </select>
                  </label>
                </div>
                <button type="submit" className="primary">मुद्दल बदल नोंदवा</button>
              </form>

              <form className="card stack" onSubmit={handleTermsChange}>
                <h3>व्याज दर व निश्चित मासिक व्याज बदला (Effective Month Lock)</h3>
                <div className="grid-form">
                  <label>प्रभावी महिना<input type="month" value={newTermsMonth} onChange={e => setNewTermsMonth(e.target.value)} required /></label>
                  <label>नवीन व्याज दर (%)<input value={newRateText} onChange={e => setNewRateText(e.target.value)} placeholder="उदा. 2.5" /></label>
                  <label>निश्चित मासिक व्याज (₹ — 0 टाकल्यास बंद)<input value={newFixedText} onChange={e => setNewFixedText(e.target.value)} placeholder="उदा. 1500 किंवा 0" /></label>
                </div>
                <button type="submit" className="primary">नवीन दर / अटी सेव्ह करा</button>
              </form>
            </>
          )}

          <div className="card stack">
            <div className="topbar">
              <h3>ग्राहक प्रोफाइल माहिती</h3>
              <button type="button" onClick={() => setEditingProfile(v => !v)}>{editingProfile ? 'बंद' : '✏️ प्रोफाइल एडिट'}</button>
            </div>
            {editingProfile ? (
              <form className="stack" onSubmit={handleProfileSave}>
                <div className="grid-form">
                  <label>नाव *<input value={editName} onChange={e => setEditName(e.target.value)} required /></label>
                  <label>मोबाईल<input value={editMobile} onChange={e => setEditMobile(e.target.value)} /></label>
                  <label>
                    नोकरी
                    <select value={editJob} onChange={e => setEditJob(e.target.value as JobType)}>
                      <option value="">निवडलेले नाही</option>
                      <option value="govt">सरकारी</option>
                      <option value="private">खाजगी</option>
                      <option value="business">व्यवसाय</option>
                      <option value="other">इतर</option>
                    </select>
                  </label>
                  <label>जामीनदार मजकूर<input value={editGuarantor} onChange={e => setEditGuarantor(e.target.value)} /></label>
                </div>
                <label>टीप<textarea rows={2} value={editNote} onChange={e => setEditNote(e.target.value)} /></label>
                <button type="submit" className="primary">बदल जतन करा</button>
              </form>
            ) : (
              <div className="muted">जामीनदार: {c360.profile.guarantorText || '-'} · टीप: {c360.profile.note || '-'}</div>
            )}
          </div>

          <div className="card stack">
            <h3>जोडलेले स्वतंत्र जामीनदार ({c360.linkedGuarantors.length})</h3>
            {c360.linkedGuarantors.map(g => (
              <div key={g.id} className="row-item row-main">
                <span><b>{g.name}</b> ({g.mobile || 'मोबाईल नाही'})</span>
                <button type="button" onClick={() => onCommit([{kind: 'guarantor.unlink', id: newStableId('gu'), date: today, customerId, guarantorId: g.id, accountId: null}], 'जामीनदार वेगळा केला.')}>काढा</button>
              </div>
            ))}
            {allGuarantors.length > 0 && (
              <div className="actions">
                <select value={guarantorPick} onChange={e => setGuarantorPick(e.target.value)}>
                  <option value="">जामीनदार निवडा...</option>
                  {allGuarantors.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
                <button type="button" className="primary" onClick={handleLinkGuarantor}>जोडा</button>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'promises' && (
        <div className="stack no-print">
          <div className="card stack">
            <h3>१००% ऑफलाईन UPI पेमेंट QR विनंती (Non-Posting)</h3>
            {biz.upiId ? (
              <>
                <div className="grid-form">
                  <label>
                    विनंती रक्कम (₹ — रिकामे ठेवल्यास एकूण व्याज बाकी)
                    <input value={qrAmountText} onChange={e => setQrAmountText(e.target.value)} placeholder={(c360.totalInterestDue / 100n).toString()} />
                  </label>
                </div>
                {upiQrUrl && (
                  <div className="actions">
                    <img src={upiQrUrl} alt="Offline UPI QR" style={{width: 170, height: 170, background: '#fff', padding: 6, borderRadius: 10}} />
                    <div className="stack">
                      <div className="muted">UPI ID: <b>{biz.upiId}</b></div>
                      <button type="button" onClick={() => navigator.clipboard?.writeText(upiUri)}>UPI लिंक कॉपी करा</button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <p className="muted">UPI QR कोडसाठी &ldquo;अधिक → व्यवसाय प्रोफाइल&rdquo; मध्ये तुमचा UPI ID सेव्ह करा.</p>
            )}
          </div>

          <form className="card stack" onSubmit={handleCreatePromise}>
            <h3>नवीन वायदा नोंदवा</h3>
            <div className="grid-form">
              <label>वायद्याची तारीख<input type="date" value={promiseDate} onChange={e => setPromiseDate(e.target.value)} required /></label>
              <label>अपेक्षित रक्कम (₹)<input value={promiseAmt} onChange={e => setPromiseAmt(e.target.value)} /></label>
              <label>टीप<input value={promiseNote} onChange={e => setPromiseNote(e.target.value)} maxLength={200} /></label>
            </div>
            <button type="submit" className="primary">वायदा जतन करा</button>
          </form>

          <div className="card stack">
            <h3>सर्व वायदे ({c360.promises.length})</h3>
            {c360.promises.map(p => (
              <article key={p.id} className="row-item">
                <div className="row-main">
                  <span><b>{p.dueDate}</b> · {mask(formatPaise(p.expectedAmount))}</span>
                  <span className="pill">{p.status}</span>
                </div>
                {p.note && <div className="muted">{p.note}</div>}
                <div className="actions">
                  {p.status === 'pending' ? (
                    <>
                      <button type="button" onClick={() => onCommit([{kind: 'promise.reschedule', id: newStableId('pr'), date: today, promiseId: p.id, dueDate: shiftIsoDate(p.dueDate, 3), note: '+3 दिवस वाढवले'}], 'वायदा +३ दिवस वाढवला.')}>+३ दिवस</button>
                      <button type="button" onClick={() => onCommit([{kind: 'promise.reschedule', id: newStableId('pr'), date: today, promiseId: p.id, dueDate: shiftIsoDate(p.dueDate, 7), note: '+7 दिवस वाढवले'}], 'वायदा +७ दिवस वाढवला.')}>+७ दिवस</button>
                      <button type="button" className="primary" onClick={() => onCommit([{kind: 'promise.status', id: newStableId('ps'), date: today, promiseId: p.id, status: 'completed', note: 'पूर्ण'}], 'वायदा पूर्ण झाला.')}>पूर्ण</button>
                      <button type="button" onClick={() => onCommit([{kind: 'promise.status', id: newStableId('ps'), date: today, promiseId: p.id, status: 'cancelled', note: 'रद्द'}], 'वायदा रद्द केला.')}>रद्द</button>
                    </>
                  ) : (
                    <button type="button" onClick={() => onCommit([{kind: 'promise.status', id: newStableId('ps'), date: today, promiseId: p.id, status: 'pending', note: 'पुन्हा सक्रिय'}], 'वायदा पुन्हा सुरू केला.')}>पुन्हा सुरू करा</button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {tab === 'tools' && (
        <div className="stack no-print">
          <div className="card">
            <h3>द्रुत कागदपत्रे व वचनचिठ्ठी</h3>
            <div className="actions">
              <button type="button" className="primary" onClick={() => { setActiveReceipt(null); setShowPassbook(false); setShowVachan(true); }}>📜 वचनचिठ्ठी (Promissory Note) प्रिंट</button>
            </div>
          </div>

          <div className="card stack">
            <h3>🔒 एन्क्रिप्टेड कागदपत्रे व्हॉल्ट ({docs.length})</h3>
            <div className="grid-form">
              <label>कागदपत्राचे नाव<input value={docName} onChange={e => setDocName(e.target.value)} placeholder="उदा. ओळखपत्र / करार फोटो" /></label>
              <label>
                फोटो निवडा (JPEG/PNG/WebP — ऑटो-कम्प्रेस व AES-256-GCM एन्क्रिप्टेड)
                <input type="file" accept="image/jpeg,image/png,image/webp" disabled={docBusy} onChange={handleDocUpload} />
              </label>
            </div>
            {docs.map(d => (
              <article key={d.docId} className="row-item">
                <div className="row-main">
                  <span><b>{d.name}</b> ({d.uploadedDate})</span>
                  <button
                    type="button"
                    onClick={() => onCommit([{kind: 'document.remove', id: newStableId('dr'), date: today, docId: d.docId, customerId}], 'कागदपत्र Recycle Bin मध्ये हलवले.')}
                  >
                    Recycle Bin
                  </button>
                </div>
                <img
                  src={`data:${d.mime};base64,${d.dataBase64}`}
                  alt={d.name}
                  style={{maxWidth: '100%', maxHeight: 220, objectFit: 'contain', borderRadius: 8}}
                />
              </article>
            ))}
          </div>

          <form className="card stack" onSubmit={handleOpenLoan}>
            <h3>नवीन व्याज कर्ज खाते उघडा</h3>
            <div className="grid-form">
              <label>खात्याचे नाव<input value={loanLabel} onChange={e => setLoanLabel(e.target.value)} placeholder="उदा. मुख्य कर्ज" /></label>
              <label>मुद्दल (₹) *<input value={loanPrincipal} onChange={e => setLoanPrincipal(e.target.value)} required /></label>
              <label>व्याज दर (%) *<input value={loanRate} onChange={e => setLoanRate(e.target.value)} required /></label>
              <label>निश्चित मासिक व्याज (₹ — ऐच्छिक)<input value={loanFixedMonthly} onChange={e => setLoanFixedMonthly(e.target.value)} placeholder="0" /></label>
              <label>व्याज तारीख (1-31)<input type="number" min={0} max={31} value={loanInterestDay} onChange={e => setLoanInterestDay(e.target.value)} /></label>
              <label>विलंब दंड/दिवस (₹)<input value={loanLateFeePerDay} onChange={e => setLoanLateFeePerDay(e.target.value)} placeholder="0" /></label>
              <label>
                कालावधी
                <select value={loanPeriod} onChange={e => setLoanPeriod(e.target.value as Period)}>
                  <option value="monthly">मासिक (%)</option>
                  <option value="daily">दैनिक</option>
                  <option value="yearly">वार्षिक (Actual/365)</option>
                </select>
              </label>
              <label>
                पद्धत
                <select value={loanMethod} onChange={e => setLoanMethod(e.target.value as InterestMethod)}>
                  <option value="reducing">Reducing</option>
                  <option value="flat">Flat</option>
                </select>
              </label>
              <label>
                माध्यम
                <select value={loanMedium} onChange={e => setLoanMedium(e.target.value as PaymentMedium)}>
                  <option value="cash">रोख</option>
                  <option value="upi">UPI</option>
                  <option value="bank">बँक</option>
                </select>
              </label>
            </div>
            <label className="check-row">
              <input type="checkbox" checked={loanCompound} onChange={e => setLoanCompound(e.target.checked)} />
              <span>चक्रवाढ व्याज पर्याय सक्षम ठेवा (Opt-in Compound)</span>
            </label>
            <button type="submit" className="primary">कर्ज खाते उघडा</button>
          </form>

          <form className="card stack" onSubmit={handleOpenUdhaari}>
            <h3>नवीन उधारी खाते उघडा (बिनव्याजी)</h3>
            <div className="grid-form">
              <label>तपशील<input value={udLabel} onChange={e => setUdLabel(e.target.value)} placeholder="उदा. तात्पुरती उधारी" /></label>
              <label>रक्कम (₹) *<input value={udAmount} onChange={e => setUdAmount(e.target.value)} required /></label>
              <label>
                माध्यम
                <select value={udMedium} onChange={e => setUdMedium(e.target.value as PaymentMedium)}>
                  <option value="cash">रोख</option>
                  <option value="upi">UPI</option>
                  <option value="bank">बँक</option>
                </select>
              </label>
            </div>
            <button type="submit" className="primary">उधारी खाते उघडा</button>
          </form>

          {effectiveQuoteLoan && (
            <form className="card stack" onSubmit={handleExecuteSettlement}>
              <h3>⚡ प्रत्यक्ष खाते बंद सेटलमेंट (Atomic Foreclosure + Critical PIN)</h3>
              <div className="grid-form">
                <label>
                  खाते
                  <select value={effectiveQuoteLoan.id} onChange={e => setQuoteLoanId(e.target.value)}>
                    {c360.loans.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
                  </select>
                </label>
                <label>
                  व्याज पद्धत
                  <select value={settleProration} onChange={e => setSettleProration(e.target.value as 'pro-rata' | 'full-month')}>
                    <option value="pro-rata">Pro-Rata (दिवसांनुसार)</option>
                    <option value="full-month">पूर्ण महिना व्याज</option>
                  </select>
                </label>
                <label>सूट / Waiver (₹)<input value={waiverText} onChange={e => setWaiverText(e.target.value)} /></label>
                <label>
                  माध्यम
                  <select value={settleMedium} onChange={e => setSettleMedium(e.target.value as PaymentMedium)}>
                    <option value="cash">रोख</option>
                    <option value="upi">UPI</option>
                    <option value="bank">बँक</option>
                  </select>
                </label>
              </div>
              {quotePreview && (
                <>
                  <div className="metrics">
                    <article className="metric"><small>पूर्ण महिना देय</small><strong>{mask(formatPaise(quotePreview.fullMonth.payable))}</strong></article>
                    <article className="metric"><small>Pro-Rata ({quotePreview.elapsedDays}/{quotePreview.monthDays} दिवस) देय</small><strong>{mask(formatPaise(quotePreview.proRata.payable))}</strong></article>
                    <article className="metric"><small>वॉलेट वजा होईल</small><strong>{mask(formatPaise(quotePreview.proRata.walletApplied))}</strong></article>
                  </div>
                  <div className="grid-form">
                    <label>टीप<input value={settleNote} onChange={e => setSettleNote(e.target.value)} /></label>
                    <label>
                      पुष्टीसाठी ६ अंकी Critical PIN *
                      <input type="password" inputMode="numeric" maxLength={6} value={settlePin} onChange={e => setSettlePin(e.target.value.replace(/\D/g, '').slice(0, 6))} required />
                    </label>
                  </div>
                  <div className="actions">
                    {effectiveQuoteLoan.status === 'active' && (
                      <button type="submit" className="primary">✅ खाते कायमचे बंद (Settle) करा</button>
                    )}
                    {c360.profile.mobile && (
                      <a
                        className="btn-link"
                        target="_blank"
                        rel="noreferrer"
                        href={`https://wa.me/91${c360.profile.mobile.slice(-10)}?text=${encodeURIComponent(
                          `खाते बंद कोटेशन (${biz.name}):\nग्राहक: ${c360.profile.name}\nदिनांक: ${today}\nअंतिम देय रक्कम: ₹${formatPaise((settleProration === 'pro-rata' ? quotePreview.proRata : quotePreview.fullMonth).payable)}`
                        )}`}
                      >
                        💬 WA कोटेशन पाठवा
                      </a>
                    )}
                    {effectiveQuoteLoan.status === 'active' ? (
                      <button type="button" onClick={() => onCommit([{kind: 'loan.status', id: newStableId('st'), date: today, accountId: effectiveQuoteLoan.id, action: 'recycle', note: 'Recycle Bin'}], 'Recycle Bin मध्ये हलवले.')}>Recycle Bin</button>
                    ) : (
                      <button type="button" onClick={() => onCommit([{kind: 'loan.status', id: newStableId('st'), date: today, accountId: effectiveQuoteLoan.id, action: 'restore', note: 'पुन्हा सक्रिय'}], 'खाते पुन्हा सक्रिय केले.')}>पुन्हा सक्रिय (Restore)</button>
                    )}
                  </div>
                </>
              )}
            </form>
          )}
        </div>
      )}
    </section>
  );
}
