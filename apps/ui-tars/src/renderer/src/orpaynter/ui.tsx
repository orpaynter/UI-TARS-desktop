import { useId, type ComponentProps, type ReactNode } from 'react';
import { Link } from 'react-router';
import { DragArea } from '@renderer/components/Common/drag';
import { Button } from '@renderer/components/ui/button';
import { Input } from '@renderer/components/ui/input';
import { Label } from '@renderer/components/ui/label';
import { cn } from '@renderer/utils';
import { useAccount } from './account';

/** The line and diamond from the OrPaynter mark. */
export function BrandLine({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 120 12"
      className={cn('h-3 w-30 text-gold', className)}
      aria-hidden="true"
    >
      <path d="M0 6h50M70 6h50" stroke="currentColor" strokeWidth="1.5" />
      <path d="M60 0l6 6-6 6-6-6z" fill="currentColor" />
    </svg>
  );
}

export function Page({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex h-screen w-full flex-col bg-white">
      <DragArea />
      <div className="flex-1 overflow-y-auto">
        <main className="mx-auto w-full max-w-[960px] px-10 pt-8 pb-16">
          <h1 className="font-display text-[34px] leading-tight font-semibold text-navy">
            {title}
          </h1>
          {intro && (
            <p className="mt-2 max-w-[62ch] text-[15px] leading-relaxed text-muted-foreground">
              {intro}
            </p>
          )}
          <div className="mt-8">{children}</div>
        </main>
      </div>
    </div>
  );
}

export function Field({
  label,
  hint,
  ...props
}: { label: string; hint?: string } & ComponentProps<typeof Input>) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        {...props}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-[13px] text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

export function Notice({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'error';
  children: ReactNode;
}) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'border-l-2 px-4 py-3 text-sm leading-relaxed',
        tone === 'error'
          ? 'border-red-700 bg-red-50 text-red-900'
          : 'border-gold bg-panel text-navy',
      )}
    >
      {children}
    </div>
  );
}

/** Shows children once someone is signed in; otherwise says what to do next. */
export function SignedIn({ children }: { children: ReactNode }) {
  const { stage, me, error, refresh } = useAccount();
  if (stage === 'loading') {
    return <p className="text-sm text-muted-foreground">Loading…</p>;
  }
  if (stage !== 'ready') {
    return (
      <Notice>
        <p>
          {stage === 'needs_code'
            ? 'Enter your authenticator code to finish signing in.'
            : 'Sign in to use this screen.'}
        </p>
        <Button asChild size="sm" className="mt-3">
          <Link to="/account">Go to Account</Link>
        </Button>
      </Notice>
    );
  }
  if (!me) {
    return (
      <Notice tone="error">
        <p>{error ?? 'Your account did not load.'}</p>
        <Button size="sm" className="mt-3" onClick={refresh}>
          Try again
        </Button>
      </Notice>
    );
  }
  return <>{children}</>;
}

export const usd = (cents: number) =>
  (cents / 100).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: cents % 100 ? 2 : 0,
  });

export const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
