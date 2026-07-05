import type { Metadata, Viewport } from 'next'
import { Fraunces, Inter } from 'next/font/google'
import './globals.css'
import { ToastViewport } from '@/components/shared/Toast'

const fraunces = Fraunces({
  subsets: ['latin'],
  variable: '--font-fraunces',
  display: 'swap',
})

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'Baithak',
  description: 'A calm digital tabletop for turn-based games with friends.',
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // cover + safe-area utilities keep the play surface clear of notches
  viewportFit: 'cover',
  themeColor: '#efe9dc',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${fraunces.variable} ${inter.variable}`}>
      {/* suppressHydrationWarning: browser extensions inject attributes into
          <body> before React hydrates; that's noise, not a bug. */}
      <body suppressHydrationWarning>
        {children}
        <ToastViewport />
      </body>
    </html>
  )
}
