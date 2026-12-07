import {useDeferredValue, useEffect, useMemo, useState, type FormEvent} from 'react';
import {formatPaise} from '@vyaj/financial-core';
import {
  newStableId,
  todayIstIso,
  type BusinessEvent,
  type BusinessLedger,
  type JobType,
  type ProfileRole
} from '@vyaj/domain';

interface CustomersViewProps {
  readonly ledger: BusinessLedger;
  readonly month: string;
  readonly mask: (rupees: string) => string;
  readonly onCommit: (events: readonly BusinessEvent[], successMsg: string) => Promise<void>;
  readonly onOpenCustomer: (customerId: string) => void;
  readonly initialShowCreate?: boolean;
}

const PAGE_SIZE = 25;

export function CustomersView({
  ledger,
  month,
  mask,
  onCommit,
  onOpenCustomer,
  initialShowCreate = false
}: CustomersViewProps) {
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<ProfileRole | 'all'>('customer');
  const [jobFilter, setJobFilter] = useState<JobType | 'all'>('all');
  const [page, setPage] = useState(1);
  const [showForm, setShowForm] = useState(initialShowCreate);

  useEffect(() => {
    if (initialShowCreate) setShowForm(true);
  }, [initialShowCreate]);

  const [role, setRole] = useState<ProfileRole>('customer');
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [jobType, setJobType] = useState<JobType>('');
  const [companyDept, setCompanyDept] = useState('');
  const [retirementDate, setRetirementDate] = useState('');
  const [guarantorText, setGuarantorText] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const deferredQuery = useDeferredValue(query);

  const filtered = useMemo(
    () => ledger.listProfiles({role: roleFilter, query: deferredQuery, jobType: jobFilter}),
    [ledger, roleFilter, deferredQuery, jobFilter]
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const profileId = newStableId(role === 'customer' ? 'cust' : 'guar');
      const ev: BusinessEvent = {
        kind: 'profile.create',
        id: newStableId('ev'),
        date: todayIstIso(),
        profileId,
        role,
        fields: {
          name,
          mobile,
          jobType,
          companyDept,
          retirementDate,
          note,
          guarantorText,
          extraGuarantorsText: ''
        }
      };
      await onCommit([ev], role === 'customer' ? 'नवीन ग्राहक यशस्वीरित्या जोडला.' : 'नवीन जामीनदार जोडला.');
      setName('');
      setMobile('');
      setCompanyDept('');
      setRetirementDate('');
      setGuarantorText('');
      setNote('');
      setShowForm(false);
      if (role === 'customer') onOpenCustomer(profileId);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="stack">
      <div className="card">
        <div className="topbar">
          <h2>ग्राहक व जामीनदार यादी ({filtered.length})</h2>
          <button type="button" className="primary" onClick={() => setShowForm(v => !v)}>
            {showForm ? 'फॉर्म बंद करा' : '+ नवीन ग्राहक / जामीनदार'}
          </button>
        </div>

        <div className="grid-form">
          <label>
            स्मार्ट शोध (मराठी / Roman / मोबाईल)
            <input
              placeholder="उदा. Kiran, किरण, 9876..."
              value={query}
              onChange={e => { setQuery(e.target.value); setPage(1); }}
            />
          </label>
          <label>
            प्रकार
            <select value={roleFilter} onChange={e => { setRoleFilter(e.target.value as ProfileRole | 'all'); setPage(1); }}>
              <option value="customer">फक्त ग्राहक</option>
              <option value="guarantor">फक्त जामीनदार</option>
              <option value="all">सर्व</option>
            </select>
          </label>
          <label>
            नोकरी / व्यवसाय
            <select value={jobFilter} onChange={e => { setJobFilter(e.target.value as JobType | 'all'); setPage(1); }}>
              <option value="all">सर्व</option>
              <option value="govt">सरकारी</option>
              <option value="private">खाजगी</option>
              <option value="business">व्यवसाय</option>
              <option value="other">इतर</option>
            </select>
          </label>
        </div>
      </div>

      {showForm && (
        <form className="card stack" onSubmit={handleCreate}>
          <h3>नवीन प्रोफाइल तयार करा (मोबाईलवरून स्वयंचलित मर्ज नाही)</h3>
          <div className="grid-form">
            <label>
              भूमिका
              <select value={role} onChange={e => setRole(e.target.value as ProfileRole)}>
                <option value="customer">ग्राहक (Customer)</option>
                <option value="guarantor">स्वतंत्र जामीनदार (Guarantor)</option>
              </select>
            </label>
            <label>
              पूर्ण नाव *
              <input value={name} onChange={e => setName(e.target.value)} required maxLength={120} />
            </label>
            <label>
              मोबाईल नंबर
              <input inputMode="tel" value={mobile} onChange={e => setMobile(e.target.value)} maxLength={15} />
            </label>
            <label>
              नोकरी प्रकार
              <select value={jobType} onChange={e => setJobType(e.target.value as JobType)}>
                <option value="">निवडलेले नाही</option>
                <option value="govt">सरकारी</option>
                <option value="private">खाजगी</option>
                <option value="business">व्यवसाय</option>
                <option value="other">इतर</option>
              </select>
            </label>
            <label>
              कंपनी / विभाग
              <input value={companyDept} onChange={e => setCompanyDept(e.target.value)} maxLength={120} />
            </label>
            <label>
              निवृत्ती तारीख (ऐच्छिक)
              <input type="date" value={retirementDate} onChange={e => setRetirementDate(e.target.value)} />
            </label>
            <label>
              जामीनदार संदर्भ नाव
              <input value={guarantorText} onChange={e => setGuarantorText(e.target.value)} maxLength={120} />
            </label>
          </div>
          <label>
            टीप (Note)
            <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} maxLength={500} />
          </label>
          <div className="actions">
            <button type="submit" className="primary" disabled={busy}>
              {busy ? 'जतन होत आहे...' : 'एन्क्रिप्टेड सेव्ह करा'}
            </button>
          </div>
        </form>
      )}

      <div className="card">
        {pageItems.length === 0 ? (
          <p className="muted">कोणताही ग्राहक सापडला नाही. वरच्या बटनावरून पहिला ग्राहक जोडा.</p>
        ) : (
          <div className="list-rows">
            {pageItems.map(p => {
              const c360 = p.role === 'customer' ? ledger.getCustomer360(p.id, month) : null;
              return (
                <article key={p.id} className="row-item">
                  <div className="row-main">
                    <div>
                      <strong>{p.name}</strong>{' '}
                      <span className="pill">{p.role === 'customer' ? 'ग्राहक' : 'जामीनदार'}</span>
                      {p.jobType && <span className="pill">{p.jobType}</span>}
                      <div className="muted">
                        {p.mobile || 'मोबाईल नाही'} {p.companyDept ? `· ${p.companyDept}` : ''}
                      </div>
                    </div>
                    {c360 && (
                      <div className="row-nums">
                        <span>मुद्दल: <b>{mask(formatPaise(c360.totalLoanPrincipal))}</b></span>
                        <span>व्याज बाकी: <b>{mask(formatPaise(c360.totalInterestDue))}</b></span>
                        <span>उधारी: <b>{mask(formatPaise(c360.totalUdhaariOutstanding))}</b></span>
                      </div>
                    )}
                  </div>
                  {p.role === 'customer' && (
                    <div className="actions">
                      <button type="button" className="primary" onClick={() => onOpenCustomer(p.id)}>
                        Customer 360 उघडा →
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}

        {totalPages > 1 && (
          <div className="actions" style={{marginTop: 12}}>
            <button type="button" disabled={safePage <= 1} onClick={() => setPage(p => p - 1)}>← मागील</button>
            <span className="muted" style={{alignSelf: 'center'}}>पान {safePage} / {totalPages}</span>
            <button type="button" disabled={safePage >= totalPages} onClick={() => setPage(p => p + 1)}>पुढील →</button>
          </div>
        )}
      </div>
    </section>
  );
}
