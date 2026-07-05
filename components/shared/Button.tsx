'use client'

import type { ButtonHTMLAttributes, ReactNode } from 'react'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost'
  size?: 'md' | 'lg'
  loading?: boolean
  children: ReactNode
}

/** Touch-first button: ≥44px targets, no tap-highlight, subtle press. */
export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const variants = {
    primary:
      'bg-accent text-parchment shadow-panel enabled:hover:bg-accent-deep enabled:active:bg-accent-deep',
    secondary:
      'bg-surface-raised text-ink border border-ink/15 shadow-panel enabled:hover:border-ink/30',
    ghost: 'bg-transparent text-ink-muted enabled:hover:text-ink',
  }
  const sizes = {
    md: 'min-h-11 px-5 text-sm',
    lg: 'min-h-13 px-7 text-base',
  }
  return (
    <button
      disabled={disabled || loading}
      className={`touch-card focus-visible:ring-accent focus-visible:ring-offset-surface inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-all duration-150 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none enabled:active:scale-[0.98] disabled:opacity-45 ${variants[variant]} ${sizes[size]} ${className}`}
      {...rest}
    >
      {loading && (
        <span
          aria-hidden
          className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      )}
      {children}
    </button>
  )
}
