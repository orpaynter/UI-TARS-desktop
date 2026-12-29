import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import useSWR from 'swr';
import { Button } from '@renderer/components/ui/button';
import { useAccount } from '@renderer/orpaynter/account';
import { track } from '@renderer/orpaynter/analytics';
import { callApi, messageOf, type Tier } from '@renderer/orpaynter/client';
import { BrandLine, day, Notice, usd } from '@renderer/orpaynter/ui';
import { cn } from '@renderer/utils';

const NAMES: Record<Tier, string> = {
  core: 'Core',
  growth: 'Growth',
  command: 'Command',
};
const TIERS: Tier[] = ['core', 'growth', 'command'];

function CurrentPlan() {
  const { me } = useAccount();
  const [busy, setBusy] = useState(false);
  const plan = me?.plan;
  if (!me) return null;

  const manage = async () => {
    setBusy(true);
    try {
      window.open((await callApi('portal')).url, '_blank');
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  let detail = `${me.documents.used} of ${me.documents.limit} free documents used`;
  if (plan?.renewsAt) {
    detail = `${plan.cancelAtPeriodEnd ? 'Ends' : 'Renews'} ${day(plan.renewsAt)}`;
  } else if (plan) {
    detail = 'Active';
  }

  return (
    <div className="grid gap-4">
      <div className="flex min-h-[168px] flex-col justify-between rounded-lg bg-navy p-7 text-white">
        <BrandLine />
        <div className="flex items-end justify-between gap-6">
          <div>
            <p className="font-display text-3xl font-semibold">
              {plan ? `OrPaynter ${NAMES[plan.tier]}` : 'Free'}
            </p>
            <p className="mt-1 text-sm text-white/75">{detail}</p>
          </div>
          <div className="flex items-center gap-4 text-sm text-white/75">
            <span className="select-text">{me.email}</span>
            {plan && (
              <Button
                variant="outline"
                size="sm"
                className="text-navy"
                onClick={manage}
                disabled={busy}
              >
                Manage billing
              </Button>
            )}
          </div>
        </div>
      </div>
      {plan?.status === 'past_due' && (
        <Notice tone="error">
          Your last payment did not go through. Open Manage billing to update
          your card and keep your plan.
        </Notice>
      )}
    </div>
  );
}

function Choose() {
  const { refresh } = useAccount();
  const { data: plans, error } = useSWR('plans', () => callApi('plans'));
  const [interval, setInterval] = useState<'month' | 'year'>('month');
  const [opening, setOpening] = useState('');
  const [waiting, setWaiting] = useState(false);
  const tries = useRef(0);

  // Payment happens in the browser. Check back until it shows up, for ten minutes.
  useEffect(() => {
    if (!waiting) return undefined;
    tries.current = 0;
    const timer = window.setInterval(async () => {
      tries.current += 1;
      const me = await refresh();
      if (me?.plan) {
        track('plan_active', { tier: me.plan.tier });
        toast.success(`OrPaynter ${NAMES[me.plan.tier]} is on.`);
      }
      if (me?.plan || tries.current > 120) setWaiting(false);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [waiting, refresh]);

  const buy = async (priceId: string, tier: Tier) => {
    setOpening(priceId);
    try {
      window.open((await callApi('checkout', { priceId })).url, '_blank');
      track('checkout_started', { tier });
      setWaiting(true);
    } catch (e) {
      toast.error(messageOf(e));
    } finally {
      setOpening('');
    }
  };

  if (error) return <Notice tone="error">{messageOf(error)}</Notice>;
  if (!plans)
    return <p className="text-sm text-muted-foreground">Loading plans…</p>;

  return (
    <div className="grid gap-5">
      <div className="flex gap-1" role="group" aria-label="Billing">
        {(['month', 'year'] as const).map((value) => (
          <Button
            key={value}
            size="sm"
            variant={interval === value ? 'default' : 'ghost'}
            aria-pressed={interval === value}
            onClick={() => setInterval(value)}
          >
            {value === 'month' ? 'Monthly' : 'Yearly'}
          </Button>
        ))}
      </div>
      <ul className="border-t">
        {TIERS.map((tier) => {
          const plan = plans.find(
            (p) => p.tier === tier && p.interval === interval,
          );
          if (!plan) return null;
          return (
            <li
              key={tier}
              className="grid grid-cols-[1fr_auto_auto] items-center gap-8 border-b py-5"
            >
              <span className="font-display text-xl font-semibold text-navy">
                {NAMES[tier]}
              </span>
              <span className="tabular-nums">
                <span className="text-lg font-semibold text-navy">
                  {usd(plan.amountCents)}
                </span>{' '}
                <span className="text-sm text-muted-foreground">
                  a {interval}
                </span>
              </span>
              <Button
                onClick={() => buy(plan.priceId, tier)}
                disabled={!!opening}
              >
                {opening === plan.priceId ? 'Opening…' : `Get ${NAMES[tier]}`}
              </Button>
            </li>
          );
        })}
      </ul>
      <p
        className={cn(
          'text-sm text-muted-foreground',
          waiting && 'font-medium text-navy',
        )}
        role="status"
      >
        {waiting
          ? 'Finish paying in your browser. This screen updates by itself.'
          : 'You pay on Stripe’s secure page in your browser. Every plan holds 1,000 searchable documents in this app.'}
      </p>
    </div>
  );
}

export function PlanSection() {
  const { me } = useAccount();
  return (
    <div className="grid gap-10">
      <CurrentPlan />
      {!me?.plan && (
        <section>
          <h2 className="mb-4 font-display text-2xl font-semibold text-navy">
            Choose a plan
          </h2>
          <Choose />
        </section>
      )}
    </div>
  );
}
