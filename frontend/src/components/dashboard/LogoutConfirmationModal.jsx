import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, LogOut, X } from 'lucide-react';

function LogoutConfirmationModal({ open, onCancel, onConfirm }) {
  const closeButtonRef = useRef(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) {
      setSubmitting(false);
      return undefined;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    function handleKeyDown(event) {
      if (event.key === 'Escape' && !submitting) onCancel();
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onCancel, submitting]);

  async function confirmLogout() {
    if (submitting) return;
    setSubmitting(true);
    try {
      const completed = await onConfirm();
      if (completed === false) onCancel();
    } finally {
      setSubmitting(false);
    }
  }

  if (!open) return null;

  return (
    <div
      className="logout-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onCancel();
      }}
    >
      <section
        className="logout-confirmation-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="logout-confirmation-title"
        aria-describedby="logout-confirmation-message"
      >
        <button
          ref={closeButtonRef}
          type="button"
          className="icon-button logout-modal-close"
          aria-label="Close logout confirmation"
          disabled={submitting}
          onClick={onCancel}
        >
          <X size={19} aria-hidden="true" />
        </button>
        <div className="logout-modal-icon" aria-hidden="true">
          <AlertTriangle size={26} />
        </div>
        <h2 id="logout-confirmation-title">Confirm Logout</h2>
        <p id="logout-confirmation-message">Are you sure you want to log out?</p>
        <div className="logout-modal-actions">
          <button type="button" className="button secondary" disabled={submitting} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="logout-modal-confirm" disabled={submitting} onClick={confirmLogout}>
            <LogOut size={17} aria-hidden="true" />
            {submitting ? 'Logging out...' : 'Yes, Logout'}
          </button>
        </div>
      </section>
    </div>
  );
}

export default LogoutConfirmationModal;
