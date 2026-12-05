import { Circle, CircleCheck } from 'lucide-react';
import { getPasswordPolicyChecks } from '../passwordPolicy.js';

export default function PasswordPolicyChecklist({ password, rules, loading = false, error = '' }) {
  if (loading) return <p className="password-policy-state" role="status">Loading password requirements…</p>;
  if (error || !rules) {
    return <p className="password-policy-state password-policy-error" role="alert">
      {error || 'Password requirements could not be loaded.'}
    </p>;
  }
  return (
    <ul className="password-policy-checklist" aria-label="Password requirements" aria-live="polite">
      {getPasswordPolicyChecks(password, rules).map(({ key, label, passed }) => (
        <li className={passed ? 'is-passed' : ''} key={key}>
          {passed
            ? <CircleCheck size={16} aria-hidden="true" />
            : <Circle size={16} aria-hidden="true" />}
          <span>{label}</span>
        </li>
      ))}
    </ul>
  );
}
