'use client'

import { create } from 'zustand'

interface ToastItem {
  id: number
  message: string
  kind: 'info' | 'error' | 'success'
}

interface ToastStore {
  toasts: ToastItem[]
  push: (t: ToastItem) => void
  dismiss: (id: number) => void
}

const useToastStore = create<ToastStore>((set) => ({
  toasts: [],
  push: (t) => set((s) => ({ toasts: [...s.toasts.slice(-2), t] })),
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}))

let nextId = 1

export function toast(message: string, kind: ToastItem['kind'] = 'info'): void {
  const id = nextId++
  useToastStore.getState().push({ id, message, kind })
  setTimeout(() => useToastStore.getState().dismiss(id), 3800)
}

const KIND_STYLES: Record<ToastItem['kind'], string> = {
  info: 'bg-ink text-surface-raised',
  error: 'bg-danger text-parchment',
  success: 'bg-table text-parchment',
}

/** Mount once in the root layout. */
export function ToastViewport() {
  const toasts = useToastStore((s) => s.toasts)
  if (toasts.length === 0) return null
  return (
    <div
      aria-live="polite"
      className="pb-safe pointer-events-none fixed inset-x-0 bottom-2 z-50 flex flex-col items-center gap-2 px-4"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`animate-rise-in shadow-lift max-w-sm rounded-xl px-4 py-2.5 text-sm font-medium ${KIND_STYLES[t.kind]}`}
        >
          {t.message}
        </div>
      ))}
    </div>
  )
}
