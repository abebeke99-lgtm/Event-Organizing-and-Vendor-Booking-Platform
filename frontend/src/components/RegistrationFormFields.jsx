import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

const inputClassName = 'min-h-11 w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-400';

export function FormField({ id, label, required = false, error = '', className = '', children }) {
  const errorId = `${id}-error`;
  return (
    <div className={`min-w-0 ${className}`.trim()}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">
        {label}{required && <span className="ml-1 text-red-600" aria-hidden="true">*</span>}
      </label>
      {children}
      {error && <p id={errorId} className="mt-1 text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>}
    </div>
  );
}

export function RegistrationInput({ id, name, type, value, onChange, onBlur, autoComplete, required = false, minLength, maxLength, inputMode, placeholder, error = '', Icon }) {
  const input = (
    <input
      id={id}
      name={name}
      type={type}
      value={value}
      onChange={onChange}
      onBlur={onBlur}
      autoComplete={autoComplete}
      required={required}
      minLength={minLength}
      maxLength={maxLength}
      inputMode={inputMode}
      placeholder={placeholder}
      aria-invalid={Boolean(error)}
      aria-describedby={error ? `${id}-error` : undefined}
      className={`${inputClassName}${Icon ? ' registration-input-with-icon' : ''}`}
    />
  );
  if (!Icon) return input;
  return (
    <span className="registration-input-wrap">
      <Icon className="registration-input-icon" size={17} aria-hidden="true" />
      {input}
    </span>
  );
}

export function PasswordInput({ id, name, value, onChange, onBlur, autoComplete = 'new-password', minLength = 8, maxLength = 72, placeholder, error = '', showLabel, hideLabel, Icon }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className={`password-input-wrap${Icon ? ' registration-password-input-wrap' : ''}`}>
      {Icon && <Icon className="registration-input-icon" size={17} aria-hidden="true" />}
      <input
        id={id}
        name={name}
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={onChange}
        onBlur={onBlur}
        autoComplete={autoComplete}
        minLength={minLength}
        maxLength={maxLength}
        placeholder={placeholder}
        required
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        className={`${inputClassName} pr-14${Icon ? ' registration-input-with-icon' : ''}`}
      />
      <button
        type="button"
        aria-label={visible ? hideLabel : showLabel}
        title={visible ? hideLabel : showLabel}
        onClick={() => setVisible((current) => !current)}
        className="absolute right-1 top-1/2 inline-flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:text-slate-300 dark:hover:bg-slate-800"
      >
        {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>
    </div>
  );
}

export function RoleRadio({ id, name, value, checked, onChange, label, description, Icon }) {
  return (
    <div className="min-w-0">
      <input
        id={id}
        className="peer sr-only"
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={onChange}
        aria-label={label}
        aria-describedby={description ? `${id}-description` : undefined}
      />
      <label
        htmlFor={id}
        className="registration-role-card flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-700 transition hover:border-indigo-400 hover:bg-indigo-50 peer-checked:border-indigo-600 peer-checked:bg-indigo-50 peer-checked:text-indigo-800 peer-focus-visible:outline-none peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:peer-checked:border-indigo-400 dark:peer-checked:bg-indigo-950 dark:peer-checked:text-indigo-200"
      >
        <span className="registration-role-icon"><Icon size={18} aria-hidden="true" /></span>
        <span className="registration-role-copy">
          <span>{label}</span>
          {description && <small id={`${id}-description`}>{description}</small>}
        </span>
      </label>
    </div>
  );
}
