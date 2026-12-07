import {useDeferredValue, useEffect, useMemo, useState, type ChangeEvent} from 'react';
import {formatPaise} from '@vyaj/financial-core';
import type {BusinessLedger} from '@vyaj/domain';
import {
  buildManualWhatsAppQueue,
  buildReminderCentre,
  computeBusinessHealthScore,
  currentIstDateTime,
  parseMarathiVoiceDraft,
  parseOcrReceiptText,
  parseSmartSmsBatch,
  portfolioAgeingAndRisk,
  universalSearch,
  type SmartSmsDraft,
  type VoiceOrOcrDraft
} from '@vyaj/intelligence';

interface SmartRemindersViewProps {
  readonly ledger: BusinessLedger;
  readonly month: string;
  readonly mask: (rupees: string) => string;
  readonly onOpenCustomer: (customerId: string) => void;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  onresult: ((ev: {results: ArrayLike<ArrayLike<{transcript: string}>>}) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
}

export function SmartRemindersView({ledger, month, mask, onOpenCustomer}: SmartRemindersViewProps) {
  const ist = currentIstDateTime();
  const [tab, setTab] = useState<'reminders' | 'whatsapp' | 'sms' | 'voiceocr' | 'analytics'>('reminders');
  const [waType, setWaType] = useState<'all' | 'promise' | 'receipt'>('all');
  const [confirmedWaKeys, setConfirmedWaKeys] = useState<Readonly<Record<string, boolean>>>({});
  const [smsText, setSmsText] = useState('');
  const [smsDrafts, setSmsDrafts] = useState<readonly SmartSmsDraft[]>([]);
  const [searchQuery, setSearchQuery] = useState('');

  // Voice & OCR state
  const [voiceInput, setVoiceInput] = useState('');
  const [listening, setListening] = useState(false);
  const [ocrText, setOcrText] = useState('');
  const [ocrPreviewUrl, setOcrPreviewUrl] = useState('');
  const [voiceOcrDraft, setVoiceOcrDraft] = useState<VoiceOrOcrDraft | null>(null);

  const centre = useMemo(() => buildReminderCentre(ledger, ist.date, ist.time), [ledger, ist.date, ist.time]);
  const waQueue = useMemo(() => buildManualWhatsAppQueue(ledger, ist.date), [ledger, ist.date]);
  const ageing = useMemo(() => portfolioAgeingAndRisk(ledger, ist.date), [ledger, ist.date]);
  const health = useMemo(() => computeBusinessHealthScore(ledger, ist.date, month), [ledger, ist.date, month]);
  const deferredSearch = useDeferredValue(searchQuery);
  const searchHits = useMemo(() => universalSearch(ledger, deferredSearch, month), [ledger, deferredSearch, month]);

  useEffect(() => {
    return () => {
      if (ocrPreviewUrl) URL.revokeObjectURL(ocrPreviewUrl);
    };
  }, [ocrPreviewUrl]);

  const filteredWa = waQueue.filter(item => waType === 'all' || item.type === waType);

  function handleStartMic() {
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      setVoiceOcrDraft(parseMarathiVoiceDraft(ledger, voiceInput || 'किरण 1500 रुपये UPI जमा', ist.date));
      return;
    }
    const rec = new Ctor();
    rec.lang = 'mr-IN';
    rec.interimResults = false;
    setListening(true);
    rec.onresult = ev => {
      const spoken = ev.results[0]?.[0]?.transcript ?? '';
      setVoiceInput(spoken);
      setVoiceOcrDraft(parseMarathiVoiceDraft(ledger, spoken, ist.date));
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  }

  function handleOcrImage(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (ocrPreviewUrl) URL.revokeObjectURL(ocrPreviewUrl);
    setOcrPreviewUrl(URL.createObjectURL(file));
  }

  return (
    <section className="stack">
      <div className="card">
        <div className="topbar">
          <div>
            <h2>स्मार्ट साधने, रिमाइंडर सेंटर, व्हॉईस व OCR</h2>
            <div className="muted">IST: {centre.date} {centre.time} · सर्व स्मार्ट साधने फक्त रीड-ओन्ली ड्राफ्ट देतात (२-Step Confirmation).</div>
          </div>
        </div>
        <div className="actions">
          <button type="button" aria-pressed={tab === 'reminders'} onClick={() => setTab('reminders')}>🔔 रिमाइंडर ({centre.dueSlots.length})</button>
          <button type="button" aria-pressed={tab === 'whatsapp'} onClick={() => setTab('whatsapp')}>💬 WhatsApp रांग ({waQueue.length})</button>
          <button type="button" aria-pressed={tab === 'sms'} onClick={() => setTab('sms')}>📩 SMS / UPI पार्सर</button>
          <button type="button" aria-pressed={tab === 'voiceocr'} onClick={() => setTab('voiceocr')}>🎙️ व्हॉईस व 📷 OCR</button>
          <button type="button" aria-pressed={tab === 'analytics'} onClick={() => setTab('analytics')}>📊 Health ({health.score}) व Ageing</button>
        </div>
      </div>

      {tab === 'reminders' && (
        <div className="stack">
          <div className="metrics">
            <article className="metric"><small>वेळ झालेले स्लॉट्स</small><strong>{centre.dueSlots.length}</strong><span className="muted">10:00 / 16:00 / 18:00 IST</span></article>
            <article className="metric"><small>आगामी स्लॉट्स</small><strong>{centre.upcomingSlots.length}</strong><span className="muted">३ / १ / ० दिवस आधी</span></article>
            <article className="metric"><small>मुदत उलटलेले वायदे</small><strong>{centre.overdue.length}</strong></article>
            <article className="metric"><small>आजचे क्लोजिंग निव्वळ</small><strong>{mask(formatPaise(centre.dailyClosing.net))}</strong></article>
          </div>
          <div className="card stack">
            <h3>मुदत उलटलेले वायदे ({centre.overdue.length})</h3>
            {centre.overdue.length === 0 ? (
              <p className="muted">कोणताही मुदत उलटलेला वायदा नाही.</p>
            ) : (
              centre.overdue.map(o => (
                <div key={o.promiseId} className="row-item row-main">
                  <div>
                    <strong>{o.customerName}</strong> · {o.dueDate} <span className="pill">{o.daysLate} दिवस उशीर</span>
                    <div className="muted">अपेक्षित: {mask(formatPaise(o.expectedAmount))}</div>
                  </div>
                  <button type="button" onClick={() => onOpenCustomer(o.customerId)}>360 →</button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'whatsapp' && (
        <div className="card stack">
          <div className="topbar">
            <div>
              <h3>मॅन्युअल WhatsApp संदेश रांग ({filteredWa.length})</h3>
              <div className="muted">खाजगी नोट्स, जामीनदार किंवा एकूण मुद्दल संदेशात नसते.</div>
            </div>
            <select value={waType} onChange={e => setWaType(e.target.value as 'all' | 'promise' | 'receipt')}>
              <option value="all">सर्व</option>
              <option value="promise">वायदे</option>
              <option value="receipt">पावत्या</option>
            </select>
          </div>
          {filteredWa.map(item => (
            <article key={item.key} className="row-item">
              <div className="row-main">
                <div>
                  <strong>{item.customerName}</strong> ({item.mobile}) <span className="pill">{item.type}</span>
                  {confirmedWaKeys[item.key] && <span className="pill">✓ पाठवले</span>}
                </div>
                <span className="muted">{item.referenceDate}</span>
              </div>
              <p style={{margin: 0}}>{item.body}</p>
              <div className="actions">
                <a className="btn-link" href={item.waUrl} target="_blank" rel="noreferrer">💬 WhatsApp</a>
                <button type="button" onClick={() => navigator.clipboard?.writeText(item.body)}>📋 कॉपी</button>
                <button type="button" onClick={() => setConfirmedWaKeys(prev => ({...prev, [item.key]: !prev[item.key]}))}>
                  {confirmedWaKeys[item.key] ? 'टिक काढा' : 'मॅन्युअल पुष्टी (✓)'}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {tab === 'sms' && (
        <div className="card stack">
          <h3>ऑफलाईन SMS / UPI / मराठी संदेश पार्सर</h3>
          <textarea
            rows={5}
            placeholder="बँक/UPI SMS किंवा मराठी ओळी पेस्ट करा..."
            value={smsText}
            onChange={e => setSmsText(e.target.value)}
          />
          <div className="actions">
            <button type="button" className="primary" onClick={() => setSmsDrafts(parseSmartSmsBatch(ledger, smsText, ist.date))} disabled={!smsText.trim()}>
              ड्राफ्ट्स तयार करा
            </button>
            <button type="button" onClick={() => { setSmsText(''); setSmsDrafts([]); }}>साफ करा</button>
          </div>
          {smsDrafts.map(d => (
            <article key={d.lineIndex} className="row-item">
              <div className="row-main">
                <div>
                  <strong>#{d.lineIndex}</strong> · {d.date} <span className="pill">{d.direction}</span> <span className="pill">{d.medium}</span>
                  {d.utr && <span className="pill">{d.utr}</span>}
                  {d.duplicateUtrInLedger && <span className="pill" style={{background: '#991b1b'}}>⚠️ डुप्लिकेट UTR</span>}
                </div>
                <strong>{d.amount !== null ? mask(formatPaise(d.amount)) : 'अस्पष्ट'}</strong>
              </div>
              <div className="muted">{d.rawText}</div>
              {d.candidateCustomers.length > 0 && (
                <div className="actions">
                  {d.candidateCustomers.map(c => (
                    <button key={c.id} type="button" className="primary" onClick={() => onOpenCustomer(c.id)}>
                      {c.name} वर नोंदवा →
                    </button>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      {tab === 'voiceocr' && (
        <div className="stack">
          <div className="card stack">
            <h3>🎙️ मराठी व्हॉईस एन्ट्री (२-Step Draft)</h3>
            <p className="muted">बोलून सांगा (उदा. &ldquo;किरण पाटील १५०० रुपये UPI जमा&rdquo;) किंवा खाली टाईप करा. कोणताही व्यवहार आपोआप सेव्ह होत नाही.</p>
            <div className="actions">
              <button type="button" className="primary" onClick={handleStartMic} disabled={listening}>
                {listening ? '🎙️ ऐकत आहे...' : '🎙️ माइक सुरू करा (मराठी)'}
              </button>
              <button
                type="button"
                onClick={() => setVoiceOcrDraft(parseMarathiVoiceDraft(ledger, voiceInput, ist.date))}
                disabled={!voiceInput.trim()}
              >
                ड्राफ्ट तपासा
              </button>
            </div>
            <input value={voiceInput} onChange={e => setVoiceInput(e.target.value)} placeholder="उदा. किरण 2000 रुपये रोख जमा" />
          </div>

          <div className="card stack">
            <h3>📷 पावती OCR स्कॅनर (On-Demand Review)</h3>
            <input type="file" accept="image/*" onChange={handleOcrImage} />
            {ocrPreviewUrl && <img src={ocrPreviewUrl} alt="Receipt Preview" style={{maxHeight: 200, objectFit: 'contain', borderRadius: 8}} />}
            <textarea
              rows={3}
              value={ocrText}
              onChange={e => setOcrText(e.target.value)}
              placeholder="पावतीवरील मजकूर / Google Lens मजकूर येथे पेस्ट करा (उदा. Paid ₹1,500 Ref 434123456789)..."
            />
            <button
              type="button"
              className="primary"
              disabled={!ocrText.trim()}
              onClick={() => setVoiceOcrDraft(parseOcrReceiptText(ledger, ocrText, ist.date))}
            >
              पावतीतील रक्कम व UTR ओळखा
            </button>
          </div>

          {voiceOcrDraft && (
            <div className="card stack">
              <h4>ओळखलेला ड्राफ्ट ({voiceOcrDraft.source.toUpperCase()} · Read-Only)</h4>
              <div className="metrics">
                <article className="metric"><small>ओळखलेली रक्कम</small><strong>{voiceOcrDraft.amount !== null ? mask(formatPaise(voiceOcrDraft.amount)) : 'सापडली नाही'}</strong></article>
                <article className="metric"><small>माध्यम / तारीख</small><strong>{voiceOcrDraft.medium.toUpperCase()}</strong><span className="muted">{voiceOcrDraft.date}</span></article>
                <article className="metric"><small>UTR स्थिती</small><strong>{voiceOcrDraft.utr ?? '-'}</strong><span className="muted">{voiceOcrDraft.duplicateUtr ? '⚠️ आधीच नोंदवलेला UTR' : 'नवीन'}</span></article>
              </div>
              {voiceOcrDraft.candidates.length > 0 && (
                <div className="actions">
                  {voiceOcrDraft.candidates.map(c => (
                    <button key={c.id} type="button" className="primary" onClick={() => onOpenCustomer(c.id)}>
                      {c.name} वर पुष्टी करून नोंदवा →
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'analytics' && (
        <div className="stack">
          <div className="card stack">
            <h3>🩺 Business Health Score: {health.score} / 100 ({health.gradeMr})</h3>
            <div className="metrics">
              {health.pillars.map(p => (
                <article key={p.id} className="metric">
                  <small>{p.labelMr}</small>
                  <strong>{p.score} / {p.max}</strong>
                  <span className="muted">{p.detailMr}</span>
                </article>
              ))}
            </div>
          </div>

          <div className="card stack">
            <h3>सर्वव्यापी शोध (Universal Search)</h3>
            <input value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="ग्राहक, जामीनदार, कर्ज ID, उधारी, मोबाईल..." />
            {searchHits.map(h => (
              <div key={`${h.kind}_${h.id}`} className="row-item row-main">
                <div>
                  <strong>{h.title}</strong> <span className="pill">{h.kind}</span>
                  <div className="muted">{h.subtitle}</div>
                </div>
                {h.kind !== 'guarantor' && <button type="button" onClick={() => onOpenCustomer(h.customerId)}>उघडा →</button>}
              </div>
            ))}
          </div>

          <div className="card stack">
            <h3>थकबाकी Ageing (High: {ageing.highRiskCount} · Watch: {ageing.watchCount})</h3>
            <div className="metrics">
              <article className="metric"><small>0–30 दिवस</small><strong>{mask(formatPaise(ageing.buckets['0-30']))}</strong></article>
              <article className="metric"><small>31–60 दिवस</small><strong>{mask(formatPaise(ageing.buckets['31-60']))}</strong></article>
              <article className="metric"><small>61–90 दिवस</small><strong>{mask(formatPaise(ageing.buckets['61-90']))}</strong></article>
              <article className="metric"><small>90+ दिवस</small><strong>{mask(formatPaise(ageing.buckets['90+']))}</strong></article>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
