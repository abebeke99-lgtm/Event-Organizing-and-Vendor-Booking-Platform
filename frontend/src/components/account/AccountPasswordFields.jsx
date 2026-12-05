import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export default function AccountPasswordFields({ form, setForm, minLength = 8, maxLength = 128 }) {
  const [visible, setVisible] = useState({ current: false, next: false, confirm: false });
  const fields = [
    { key: 'currentPassword', visibility: 'current', label: 'Current password', autocomplete: 'current-password' },
    { key: 'newPassword', visibility: 'next', label: 'New password', autocomplete: 'new-password' },
    { key: 'confirmPassword', visibility: 'confirm', label: 'Confirm new password', autocomplete: 'new-password' },
  ];

  return <div className="account-password-fields">
    {fields.map((field) => <label className="field" key={field.key}>
      <span>{field.label}</span>
      <span className="account-password-input">
        <input
          type={visible[field.visibility] ? 'text' : 'password'}
          autoComplete={field.autocomplete}
          required
          maxLength={field.key === 'currentPassword' ? 256 : maxLength}
          minLength={field.key === 'currentPassword' ? undefined : minLength}
          value={form[field.key] || ''}
          onChange={(event) => setForm((current) => ({ ...current, [field.key]: event.target.value }))}
        />
        <button type="button" aria-label={visible[field.visibility] ? `Hide ${field.label.toLowerCase()}` : `Show ${field.label.toLowerCase()}`} aria-pressed={visible[field.visibility]} onClick={() => setVisible((current) => ({ ...current, [field.visibility]: !current[field.visibility] }))}>
          {visible[field.visibility] ? <EyeOff size={17} aria-hidden="true"/> : <Eye size={17} aria-hidden="true"/>}
        </button>
      </span>
    </label>)}
  </div>;
}
