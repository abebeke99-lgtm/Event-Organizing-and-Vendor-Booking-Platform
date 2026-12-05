import { useEffect, useState } from 'react';
import { Eye, EyeOff, MailCheck } from 'lucide-react';

export default function AccountEmailChangeForm({ email, api, onEmailChanged, className = '' }) {
  const [emailDraft, setEmailDraft] = useState(email || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [verificationPending, setVerificationPending] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setEmailDraft(email || '');
  }, [email]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (!verificationPending) {
        const response = await api('/platform/account/email-change', {
          method: 'POST',
          body: JSON.stringify({ email: emailDraft, currentPassword }),
        });
        setCurrentPassword('');
        setVerificationPending(true);
        setNotice(response?.message || 'A verification code was sent to the new email address.');
        return;
      }

      const response = await api('/platform/account/email-change/verify', {
        method: 'POST',
        body: JSON.stringify({ otp }),
      });
      const verifiedEmail = response?.data?.email || emailDraft.trim().toLowerCase();
      onEmailChanged?.(verifiedEmail);
      setEmailDraft(verifiedEmail);
      setOtp('');
      setVerificationPending(false);
      setNotice(response?.message || 'Email address updated.');
    } catch (issue) {
      setError(issue.message || 'Email address could not be updated.');
    } finally {
      setBusy(false);
    }
  }

  return <form className={`account-email-change-form ${className}`} onSubmit={submit}>
    <h3><MailCheck size={17} aria-hidden="true"/> Change email address</h3>
    <p className="muted">Confirm your current password, then verify the code sent to your new address.</p>
    <label className="field">
      <span>New email address</span>
      <input type="email" required maxLength={254} autoComplete="email" value={emailDraft} disabled={verificationPending || busy} onChange={(event) => setEmailDraft(event.target.value)} />
    </label>
    {!verificationPending ? <label className="field">
      <span>Current password</span>
      <span className="account-email-password">
        <input type={passwordVisible ? 'text' : 'password'} required maxLength={256} autoComplete="current-password" value={currentPassword} disabled={busy} onChange={(event) => setCurrentPassword(event.target.value)} />
        <button type="button" aria-label={passwordVisible ? 'Hide password' : 'Show password'} aria-pressed={passwordVisible} onClick={() => setPasswordVisible((visible) => !visible)}>
          {passwordVisible ? <EyeOff size={17} aria-hidden="true"/> : <Eye size={17} aria-hidden="true"/>}
        </button>
      </span>
    </label> : <label className="field">
      <span>Six-digit verification code</span>
      <input type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={otp} disabled={busy} onChange={(event) => setOtp(event.target.value.replace(/\D/g, '').slice(0, 6))} />
    </label>}
    {error && <p className="account-email-message error" role="alert">{error}</p>}
    {notice && <p className="account-email-message success" role="status">{notice}</p>}
    <div className="account-email-actions">
      {verificationPending && <button className="button secondary" type="button" disabled={busy} onClick={() => { setVerificationPending(false); setOtp(''); setError(''); setNotice(''); }}>Change address</button>}
      <button className="button" type="submit" disabled={busy || (!verificationPending && !emailDraft.trim())}>
        {busy ? 'Please wait…' : verificationPending ? 'Verify email' : 'Send verification code'}
      </button>
    </div>
  </form>;
}
