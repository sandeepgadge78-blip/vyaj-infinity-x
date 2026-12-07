import {useEffect, useState, type FormEvent} from 'react';
import {
  checkBiometricSupport,
  promptNativeBiometricUnlock,
  VaultPinError,
  type BiometricCapability,
  type VaultMeta
} from '@vyaj/security';

interface LockScreenProps {
  readonly initialized: boolean;
  readonly businessName: string;
  readonly onSetup: (args: {businessName: string; pin: string}) => Promise<{recoveryKeyFormatted: string; meta: VaultMeta}>;
  readonly onConfirmSetupDone: () => void;
  readonly onUnlock: (pin: string) => Promise<void>;
  readonly onResetPin: (recoveryKey: string, newPin: string) => Promise<void>;
}

export function LockScreen({initialized, businessName, onSetup, onConfirmSetupDone, onUnlock, onResetPin}: LockScreenProps) {
  const [mode, setMode] = useState<'unlock' | 'setup' | 'recover'>(initialized ? 'unlock' : 'setup');
  const [bizName, setBizName] = useState(businessName || 'व्याज हिशोब वही');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [recoveryInput, setRecoveryInput] = useState('');
  const [generatedKey, setGeneratedKey] = useState<string | null>(null);
  const [bioCap, setBioCap] = useState<BiometricCapability>({available: false, enrolled: false, provider: 'none'});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    checkBiometricSupport().then(cap => {
      if (active) setBioCap(cap);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  async function handleBiometricUnlock() {
    setError('');
    setBusy(true);
    try {
      const unwrappedPin = await promptNativeBiometricUnlock();
      await onUnlock(unwrappedPin);
    } catch (err) {
      setError(err instanceof Error ? `Biometric अयशस्वी: ${err.message}. कृपया PIN वापरा.` : 'Biometric अयशस्वी.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (mode === 'setup') {
        if (!/^\d{6}$/.test(pin)) throw new Error('६ अंकी PIN टाका.');
        if (pin !== confirmPin) throw new Error('दोन्ही PIN सारखे नाहीत.');
        const res = await onSetup({businessName: bizName, pin});
        setGeneratedKey(res.recoveryKeyFormatted);
        setPin('');
        setConfirmPin('');
      } else if (mode === 'unlock') {
        if (!/^\d{6}$/.test(pin)) throw new Error('६ अंकी PIN टाका.');
        await onUnlock(pin);
        setPin('');
      } else {
        if (!/^\d{6}$/.test(pin)) throw new Error('नवीन ६ अंकी PIN टाका.');
        await onResetPin(recoveryInput, pin);
        setRecoveryInput('');
        setPin('');
        setMode('unlock');
        setError('PIN यशस्वीरित्या बदलला. नवीन PIN ने अनलॉक करा.');
      }
    } catch (err) {
      if (err instanceof VaultPinError) {
        if (err.message === 'PIN_LOCKED') {
          setError(`लॉक सक्रिय: ${Math.ceil(err.retryAfterMs / 1000)} सेकंद थांबा.`);
        } else {
          setError(`चुकीचा PIN (प्रयत्न #${err.failures}). डेटा सुरक्षित आहे.`);
        }
      } else {
        if (err instanceof Error && err.message === 'VAULT_ALREADY_EXISTS') { setMode('unlock'); setError('या ब्राउझरवर व्हॉल्ट आधीच तयार आहे. कृपया तुमचा ६-अंकी PIN टाकून अनलॉक करा.'); } else { if (err instanceof Error && err.message === 'VAULT_ALREADY_EXISTS') { setMode('unlock'); setError('या ब्राउझरवर व्हॉल्ट आधीच तयार आहे. कृपया तुमचा ६-अंकी PIN टाकून अनलॉक करा.'); } else { if (err instanceof Error && err.message === 'VAULT_ALREADY_EXISTS') { setMode('unlock'); setError('या ब्राउझरवर व्हॉल्ट आधीच तयार आहे. तुमचा ६-अंकी PIN टाकून अनलॉक करा.'); } else { setError(err instanceof Error ? err.message : 'कृती अयशस्वी झाली.'); } } }
      }
    } finally {
      setBusy(false);
    }
  }

  if (generatedKey) {
    return (
      <main className="lock-wrap">
        <section className="card lock-card">
          <h1>Recovery Key जपून ठेवा</h1>
          <p className="muted">
            PIN विसरल्यास तुमचा एन्क्रिप्टेड डेटा परत मिळवण्यासाठी फक्त ही Recovery Key उपयोगी पडेल. कागदावर किंवा सुरक्षित ठिकाणी लिहून ठेवा.
          </p>
          <pre className="recovery-box">{generatedKey}</pre>
          <div className="actions">
            <button type="button" onClick={() => navigator.clipboard?.writeText(generatedKey)}>
              कॉपी करा
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                setGeneratedKey(null);
                onConfirmSetupDone();
              }}
            >
              मी सुरक्षित जतन केले — पुढे जा
            </button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="lock-wrap">
      <section className="card lock-card">
        <span className="badge">VYAJ INFINITY X · AES-256-GCM</span>
        <h1>{mode === 'setup' ? 'नवीन सुरक्षित व्हॉल्ट सेटअप' : mode === 'recover' ? 'Recovery Key द्वारे PIN रीसेट' : businessName}</h1>
        <form onSubmit={handleSubmit} className="stack">
          {mode === 'setup' && (
            <label>
              व्यवसायाचे नाव
              <input value={bizName} onChange={e => setBizName(e.target.value)} maxLength={120} required />
            </label>
          )}
          {mode === 'recover' && (
            <label>
              Recovery Key (64-hex)
              <textarea value={recoveryInput} onChange={e => setRecoveryInput(e.target.value)} rows={3} required />
            </label>
          )}
          <label>
            {mode === 'recover' ? 'नवीन ६ अंकी PIN' : '६ अंकी PIN'}
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              pattern="[0-9]{6}"
              value={pin}
              onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              required
            />
          </label>
          {mode === 'setup' && (
            <label>
              PIN पुन्हा टाका
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                pattern="[0-9]{6}"
                value={confirmPin}
                onChange={e => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                required
              />
            </label>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'प्रक्रिया सुरू...' : mode === 'setup' ? 'व्हॉल्ट तयार करा' : mode === 'recover' ? 'PIN रीसेट करा' : 'अनलॉक करा'}
          </button>
          {initialized && mode === 'unlock' && bioCap.provider === 'android-keystore' && bioCap.enrolled && (
            <button type="button" onClick={handleBiometricUnlock} disabled={busy}>
              👆 Fingerprint / Face अनलॉक
            </button>
          )}
          {initialized && mode === 'setup' && (
            <button type="button" className="link-btn" onClick={() => { setError(''); setMode('unlock'); }}>
              आधीचा व्हॉल्ट आहे? PIN ने अनलॉक करा
            </button>
          )}
          {initialized && mode === 'setup' && (
            <button type="button" className="link-btn" onClick={() => { setError(''); setMode('unlock'); }}>
              आधीचा व्हॉल्ट आहे? PIN ने अनलॉक करा
            </button>
          )}
          {initialized && mode === 'setup' && (<button type="button" className="link-btn" onClick={() => { setError(''); setMode('unlock'); }}>आधीचा व्हॉल्ट आहे? PIN ने अनलॉक करा</button>)}
          {initialized && mode === 'unlock' && (
            <button type="button" className="link-btn" onClick={() => { setError(''); setMode('recover'); }}>
              PIN विसरलात? Recovery Key वापरा
            </button>
          )}
          {initialized && mode === 'recover' && (
            <button type="button" className="link-btn" onClick={() => { setError(''); setMode('unlock'); }}>
              परत PIN लॉगिनवर जा
            </button>
          )}
        </form>
      </section>
    </main>
  );
}
