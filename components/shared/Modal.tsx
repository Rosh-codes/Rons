'use client'

import type { ReactNode } from 'react'

export interface ModalProps {
  open: boolean
  title?: string
  children: ReactNode
  /** Omit to make the modal non-dismissable (e.g. game over). */
  onClose?: () => void
}

export function Modal({ open, title, children, onClose }: ModalProps) {
  if (!open) return null
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-40 flex items-center justify-center p-6"
    >
      <div
        className="animate-fade-in bg-ink/45 absolute inset-0 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div className="animate-rise-in bg-surface-raised shadow-lift relative w-full max-w-sm rounded-2xl p-6">
        {title && <h2 className="font-display text-ink mb-3 text-xl font-semibold">{title}</h2>}
        {children}
      </div>
    </div>
  )
}
