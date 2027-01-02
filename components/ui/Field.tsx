'use client';

import { useEffect, useRef } from 'react';
import type { ChangeEvent, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';

/** 56px minimum, because this is a fingertip on a bagging counter. */
const CONTROL =
  'w-full min-h-touch rounded-lg border border-rule bg-paper px-3 text-base text-ink ' +
  'placeholder:text-muted focus-visible:border-ink';

export function Field({
  htmlFor,
  label,
  sublabel,
  hint,
  error,
  children,
}: {
  htmlFor: string;
  /** Primary language */
  label: string;
  /** The other language, shown underneath in muted */
  sublabel: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="flex flex-col leading-tight">
        <span className="ethiopic text-sm font-medium">{label}</span>
        <span className="text-xs text-muted">{sublabel}</span>
      </label>

      {children}

      {hint && !error ? <p className="ethiopic text-xs text-muted">{hint}</p> : null}
      {/* Ochre, not alarm: a mistyped price needs attention, it has destroyed nothing. */}
      {error ? <p className="ethiopic text-xs font-medium text-ochre-ink">{error}</p> : null}
    </div>
  );
}

/**
 * On a slow connection people type before the page's script has arrived. React
 * starts from the value it was given, and the next keystroke anywhere wiped
 * what they had typed. So a field that already holds something reports it.
 */
function useTypedEarly({ value, onChange }: InputHTMLAttributes<HTMLInputElement>) {
  const field = useRef<HTMLInputElement>(null);
  const start = useRef({ value, onChange });

  useEffect(() => {
    const target = field.current;
    if (!target?.value || target.value === String(start.current.value ?? '')) return;
    start.current.onChange?.({ target, currentTarget: target } as ChangeEvent<HTMLInputElement>);
  }, []);

  return field;
}

export function TextInput({
  invalid,
  className = '',
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  const field = useTypedEarly(props);
  return (
    <input
      {...props}
      ref={field}
      aria-invalid={invalid || undefined}
      className={`${CONTROL} ${invalid ? 'border-ochre' : ''} ${className}`}
    />
  );
}

/** Prices and quantities: mono, tabular, and a numeric keypad on a tablet. */
export function NumberInput({
  invalid,
  className = '',
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  const field = useTypedEarly(props);
  return (
    <input
      {...props}
      ref={field}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      aria-invalid={invalid || undefined}
      className={`${CONTROL} num text-right ${invalid ? 'border-ochre' : ''} ${className}`}
    />
  );
}

export function Select({
  className = '',
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...props} className={`${CONTROL} ${className}`}>
      {children}
    </select>
  );
}
