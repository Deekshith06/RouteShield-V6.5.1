import { Component, forwardRef, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode } from 'react'
import { Slot } from '@radix-ui/react-slot'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

export const cn = (...classes: Parameters<typeof clsx>) => twMerge(clsx(classes))

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger'

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { asChild?: boolean; variant?: ButtonVariant }
>(({ asChild, variant = 'outline', className, ...props }, ref) => {
  const Comp = asChild ? Slot : 'button'
  const styles: Record<ButtonVariant, string> = {
    primary:
      'bg-[var(--primary-btn-bg)] hover:bg-[var(--primary-hover)] text-[var(--primary-text)] border-[var(--primary-btn-bg)] shadow-[var(--shadow-sm)]',
    secondary:
      'bg-[var(--secondary)] hover:opacity-90 text-[var(--primary-text)] border-[var(--secondary)]',
    outline:
      'bg-[var(--surface)] hover:bg-[var(--surface-subtle)] text-[var(--text-primary)] border-[var(--border)]',
    ghost:
      'bg-transparent hover:bg-[var(--surface-subtle)] text-[var(--text-primary)] border-transparent',
    danger:
      'bg-[var(--status-danger-bg)] hover:opacity-90 text-[var(--status-danger)] border-[var(--status-danger-border)]',
  }
  return (
    <Comp
      ref={ref}
      className={cn(
        'inline-flex min-h-9 cursor-pointer items-center justify-center gap-2 rounded-md border px-3 py-1.5 text-[13px] font-medium transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-unslop)] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50',
        styles[variant],
        className,
      )}
      {...props}
    />
  )
})
Button.displayName = 'Button'

export function Surface({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--text-primary)]',
        className,
      )}
      {...props}
    />
  )
}

export const Card = Surface

export function StatusTag({
  tone = 'neutral',
  className,
  children,
}: {
  tone?: 'neutral' | 'safe' | 'warning' | 'danger' | 'accent'
  className?: string
  children: ReactNode
}) {
  const tones = {
    neutral: 'bg-[var(--surface-subtle)] text-[var(--text-secondary)] border-[var(--border)]',
    safe: 'bg-[var(--status-safe-bg)] text-[var(--status-safe)] border-[var(--status-safe-border)]',
    warning: 'bg-[var(--status-warning-bg)] text-[var(--status-warning)] border-[var(--status-warning-border)]',
    danger: 'bg-[var(--status-danger-bg)] text-[var(--status-danger)] border-[var(--status-danger-border)]',
    accent: 'bg-[var(--route-primary-tint)] text-[var(--route-primary)] border-[var(--border-strong)]',
  }
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded px-2 py-0.5 text-[12px] font-medium border tabular-nums',
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  )
}

export class MapBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}
