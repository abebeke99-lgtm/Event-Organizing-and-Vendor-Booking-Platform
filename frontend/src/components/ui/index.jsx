import { useEffect, useId, useRef, useState } from 'react';

function joinClasses(...values) {
  return values.filter(Boolean).join(' ');
}

const buttonVariants = {
  primary: 'ui-btn-primary',
  secondary: 'ui-btn-secondary',
  outline: 'ui-btn-outline',
};

export function Button({ variant = 'primary', className = '', type = 'button', ...props }) {
  const variantClass = buttonVariants[variant];
  if (!variantClass) throw new Error(`Unknown button variant: ${variant}`);
  return <button type={type} className={joinClasses(variantClass, className)} {...props} />;
}

export function PrimaryButton(props) {
  return <Button {...props} variant="primary" />;
}

export function SecondaryButton(props) {
  return <Button {...props} variant="secondary" />;
}

export function OutlineButton(props) {
  return <Button {...props} variant="outline" />;
}

export function IconButton({ 'aria-label': ariaLabel, title, className = '', ...props }) {
  return (
    <button
      type="button"
      aria-label={ariaLabel || title}
      title={title}
      className={joinClasses('ui-btn-icon', className)}
      {...props}
    />
  );
}

export function Card({ as: Element = 'article', interactive = false, className = '', ...props }) {
  return (
    <Element
      className={joinClasses('ui-card', interactive && 'ui-card-interactive', className)}
      {...props}
    />
  );
}

function MarketplaceCard({ kind, className = '', ...props }) {
  return (
    <Card
      className={joinClasses('ui-marketplace-card', `ui-${kind}-card`, className)}
      data-card-kind={kind}
      {...props}
    />
  );
}

export function EventCard(props) {
  return <MarketplaceCard {...props} kind="event" />;
}

export function VendorCard(props) {
  return <MarketplaceCard {...props} kind="vendor" />;
}

export function ServiceCard(props) {
  return <MarketplaceCard {...props} kind="service" />;
}

const badgeVariants = {
  neutral: 'ui-badge-neutral',
  primary: 'ui-badge-primary',
  success: 'ui-badge-success',
  warning: 'ui-badge-warning',
  danger: 'ui-badge-danger',
};

export function Badge({ tone = 'neutral', className = '', ...props }) {
  const variantClass = badgeVariants[tone];
  if (!variantClass) throw new Error(`Unknown badge tone: ${tone}`);
  return (
    <span
      className={joinClasses('ui-badge', variantClass, className)}
      {...props}
    />
  );
}

function Field({ as: Element, label, hint, error, id, className = '', ...props }) {
  const generatedId = useId();
  const controlId = id || generatedId;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const descriptionIds = [hintId, errorId].filter(Boolean).join(' ') || undefined;

  return (
    <div className="ui-field">
      {label && (
        <label className="ui-label" htmlFor={controlId}>
          {label}
          {props.required && <span aria-hidden="true"> *</span>}
        </label>
      )}
      <Element
        id={controlId}
        className={joinClasses(
          Element === 'textarea' ? 'ui-textarea' : Element === 'select' ? 'ui-select' : 'ui-input',
          error && 'border-eventhub-danger focus:border-eventhub-danger focus:ring-eventhub-danger',
          className,
        )}
        {...props}
        aria-invalid={error ? 'true' : props['aria-invalid']}
        aria-describedby={descriptionIds || props['aria-describedby']}
      />
      {hint && <p id={hintId} className="mt-1.5 text-xs text-eventhub-muted">{hint}</p>}
      {error && <p id={errorId} className="mt-1.5 text-xs font-medium text-eventhub-danger" role="alert">{error}</p>}
    </div>
  );
}

export function Input(props) {
  return <Field as="input" {...props} />;
}

export function Select(props) {
  return <Field as="select" {...props} />;
}

export function Textarea(props) {
  return <Field as="textarea" {...props} />;
}

export function Modal({
  open,
  title,
  ariaLabel,
  description,
  closeLabel = 'Close dialog',
  onClose,
  children,
  className = '',
}) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef(null);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;
    const previousFocus = document.activeElement;
    const panel = panelRef.current;

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        onClose?.();
        return;
      }
      if (event.key !== 'Tab' || !panel) return;

      const focusable = [...panel.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )];
      if (!focusable.length) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    panel?.focus();
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    };
  }, [open, onClose]);

  if (!open) return null;
  if (!title && !ariaLabel) throw new Error('Modal requires a title or aria-label.');

  return (
    <div
      className="ui-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div
        ref={panelRef}
        className={joinClasses('ui-modal-panel', className)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : ariaLabel}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
      >
        {(title || onClose) && (
          <header className="mb-4 flex items-start justify-between gap-4">
            {title && <h2 id={titleId} className="font-display text-xl font-bold">{title}</h2>}
            {onClose && (
              <button type="button" className="ui-btn-outline ui-btn-icon" aria-label={closeLabel} onClick={onClose}>
                <span aria-hidden="true">×</span>
              </button>
            )}
          </header>
        )}
        {description && <p id={descriptionId} className="mb-4 text-sm text-eventhub-muted">{description}</p>}
        {children}
      </div>
    </div>
  );
}

export function Dropdown({ label, children, align = 'right', className = '', ...props }) {
  if (!['left', 'right'].includes(align)) throw new Error(`Unknown dropdown alignment: ${align}`);
  return (
    <details className={joinClasses('ui-dropdown group relative', className)} {...props}>
      <summary className="ui-btn-outline list-none [&::-webkit-details-marker]:hidden">
        <span>{label}</span>
        <span aria-hidden="true" className="transition group-open:rotate-180">⌄</span>
      </summary>
      <div className={joinClasses('ui-dropdown-menu', align === 'left' && 'left-0 right-auto')}>
        {children}
      </div>
    </details>
  );
}

export function Tabs({
  tabs = [],
  value,
  defaultValue,
  onChange,
  ariaLabel = 'Content tabs',
  className = '',
}) {
  const id = useId();
  const [uncontrolledValue, setUncontrolledValue] = useState(defaultValue ?? tabs[0]?.id);
  const selectedValue = value ?? uncontrolledValue;
  const selectedIndex = tabs.findIndex((tab) => tab.id === selectedValue);
  const activeIndex = selectedIndex >= 0 ? selectedIndex : 0;
  const tabRefs = useRef([]);

  if (!tabs.length) return null;

  function selectTab(index) {
    const nextTab = tabs[index];
    if (!nextTab || nextTab.disabled) return;
    if (value === undefined) setUncontrolledValue(nextTab.id);
    onChange?.(nextTab.id);
  }

  function handleKeyDown(event) {
    const enabledTabs = tabs.map((tab, index) => ({ tab, index })).filter(({ tab }) => !tab.disabled);
    const currentPosition = enabledTabs.findIndex(({ index }) => index === activeIndex);
    let nextPosition;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextPosition = (currentPosition + 1) % enabledTabs.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextPosition = (currentPosition - 1 + enabledTabs.length) % enabledTabs.length;
    else if (event.key === 'Home') nextPosition = 0;
    else if (event.key === 'End') nextPosition = enabledTabs.length - 1;
    else return;

    event.preventDefault();
    const nextIndex = enabledTabs[nextPosition]?.index;
    if (nextIndex !== undefined) {
      selectTab(nextIndex);
      tabRefs.current[nextIndex]?.focus();
    }
  }

  return (
    <div className={joinClasses('ui-tabs', className)}>
      <div className="ui-tabs-list" role="tablist" aria-label={ariaLabel} onKeyDown={handleKeyDown}>
        {tabs.map((tab, index) => (
          <button
            ref={(element) => { tabRefs.current[index] = element; }}
            key={tab.id}
            id={`${id}-tab-${index}`}
            type="button"
            className="ui-tab"
            role="tab"
            aria-selected={index === activeIndex}
            aria-controls={`${id}-panel-${index}`}
            tabIndex={index === activeIndex ? 0 : -1}
            disabled={tab.disabled}
            onClick={() => selectTab(index)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div
        id={`${id}-panel-${activeIndex}`}
        role="tabpanel"
        aria-labelledby={`${id}-tab-${activeIndex}`}
        tabIndex={0}
        className="pt-4"
      >
        {tabs[activeIndex]?.content}
      </div>
    </div>
  );
}

export function Breadcrumb({ items = [], className = '', ariaLabel = 'Breadcrumb' }) {
  if (!items.length) return null;
  return (
    <nav aria-label={ariaLabel} className={className}>
      <ol className="flex flex-wrap items-center gap-2 text-sm text-eventhub-muted">
        {items.map((item, index) => {
          const current = item.current ?? index === items.length - 1;
          return (
            <li key={`${item.label}-${index}`} className="flex min-w-0 items-center gap-2">
              {index > 0 && <span aria-hidden="true">/</span>}
              {current ? (
                <span aria-current="page" className="truncate font-medium text-eventhub-text">{item.label}</span>
              ) : (
                <a className="truncate hover:text-eventhub-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-eventhub-focus" href={item.href}>
                  {item.label}
                </a>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function Pagination({
  page,
  pageCount,
  onPageChange,
  maxVisible = 5,
  previousLabel = 'Previous',
  nextLabel = 'Next',
  className = '',
}) {
  const parsedPageCount = Number(pageCount);
  const totalPages = Number.isFinite(parsedPageCount)
    ? Math.max(0, Math.floor(parsedPageCount))
    : 0;
  if (totalPages < 2) return null;
  if (typeof onPageChange !== 'function') {
    throw new Error('Pagination requires an onPageChange callback.');
  }

  const parsedPage = Number(page);
  const currentPage = Math.min(
    totalPages,
    Math.max(1, Number.isFinite(parsedPage) ? Math.floor(parsedPage) : 1),
  );
  const parsedVisibleCount = Number(maxVisible);
  const visibleCount = Math.min(
    totalPages,
    Math.max(1, Number.isFinite(parsedVisibleCount) ? Math.floor(parsedVisibleCount) : 5),
  );
  const firstPage = Math.min(
    Math.max(1, currentPage - Math.floor(visibleCount / 2)),
    totalPages - visibleCount + 1,
  );
  const pages = Array.from({ length: visibleCount }, (_, index) => firstPage + index);

  return (
    <nav aria-label="Pagination" className={joinClasses('flex flex-wrap items-center gap-2', className)}>
      <Button variant="outline" disabled={currentPage === 1} onClick={() => onPageChange(currentPage - 1)}>
        {previousLabel}
      </Button>
      {pages.map((pageNumber) => (
        <button
          key={pageNumber}
          type="button"
          className={joinClasses(
            'ui-btn min-w-11 px-3',
            pageNumber === currentPage
              ? 'bg-eventhub-primary text-white'
              : 'border border-eventhub-border bg-eventhub-surface text-eventhub-text hover:border-eventhub-primary',
          )}
          aria-current={pageNumber === currentPage ? 'page' : undefined}
          aria-label={`Page ${pageNumber}`}
          onClick={() => onPageChange(pageNumber)}
        >
          {pageNumber}
        </button>
      ))}
      <Button variant="outline" disabled={currentPage === totalPages} onClick={() => onPageChange(currentPage + 1)}>
        {nextLabel}
      </Button>
    </nav>
  );
}

export function LoadingSpinner({ label = 'Loading', className = '' }) {
  return (
    <span className={joinClasses('inline-flex items-center gap-2 text-sm text-eventhub-muted', className)} role="status" aria-live="polite">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-eventhub-border border-t-eventhub-primary motion-reduce:animate-none" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function Skeleton({ className = '', width, height, ...props }) {
  return (
    <span
      aria-hidden="true"
      className={joinClasses('block animate-pulse rounded-lg bg-eventhub-border motion-reduce:animate-none', className)}
      style={{ ...(width ? { width } : {}), ...(height ? { height } : {}) }}
      {...props}
    />
  );
}

export function EmptyState({ title, description, action, className = '' }) {
  return (
    <section className={joinClasses('rounded-2xl border border-dashed border-eventhub-border bg-eventhub-surface p-6 text-center sm:p-8', className)} role="status">
      {title && <h2 className="font-display text-lg font-bold text-eventhub-text">{title}</h2>}
      {description && <p className="mx-auto mt-2 max-w-prose text-sm text-eventhub-muted">{description}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </section>
  );
}

export function ErrorState({ title = 'Something went wrong', message, onRetry, retryLabel = 'Try again', className = '' }) {
  return (
    <section className={joinClasses('ui-error-state', className)} role="alert">
      <h2 className="font-semibold">{title}</h2>
      {message && <p className="mt-1 text-sm text-eventhub-muted">{message}</p>}
      {onRetry && <Button variant="outline" className="mt-4" onClick={onRetry}>{retryLabel}</Button>}
    </section>
  );
}

export function PageHeader({ title, description, actions, eyebrow, className = '' }) {
  return (
    <header className={joinClasses('mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between', className)}>
      <div className="min-w-0">
        {eyebrow && <p className="mb-1 text-xs font-bold uppercase tracking-[0.14em] text-eventhub-primary">{eyebrow}</p>}
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-eventhub-text sm:text-3xl">{title}</h1>
        {description && <p className="mt-2 max-w-3xl text-sm leading-6 text-eventhub-muted sm:text-base">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

export function SectionHeader({ title, description, actions, className = '' }) {
  return (
    <div className={joinClasses('mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between', className)}>
      <div className="min-w-0">
        <h2 className="font-display text-xl font-bold tracking-tight text-eventhub-text">{title}</h2>
        {description && <p className="mt-1 text-sm text-eventhub-muted">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
