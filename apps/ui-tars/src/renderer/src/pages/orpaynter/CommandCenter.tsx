import { Link } from 'react-router';
import useSWR from 'swr';
import { Button } from '@renderer/components/ui/button';
import { useAccount } from '@renderer/orpaynter/account';
import { ApiError, callApi, messageOf } from '@renderer/orpaynter/client';
import { config } from '@renderer/orpaynter/config';
import { BrandLine, Notice, Page, SignedIn, usd } from '@renderer/orpaynter/ui';

const LINKS = [
  {
    name: 'Traffic right now',
    where: 'Google Analytics',
    url: 'https://analytics.google.com/analytics/web/#/p509106944/realtime/overview',
  },
  {
    name: 'Session recordings',
    where: 'Microsoft Clarity',
    url: config.clarityId
      ? `https://clarity.microsoft.com/projects/view/${config.clarityId}/dashboard`
      : 'https://clarity.microsoft.com/projects',
  },
  {
    name: 'Payments',
    where: 'Stripe',
    url: 'https://dashboard.stripe.com/payments',
  },
  {
    name: 'Database and sign-ins',
    where: 'Supabase',
    url: 'https://supabase.com/dashboard/project/yndbdlxoxogodvewndhj',
  },
];

function Row({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline justify-between border-b py-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold text-navy tabular-nums">
        {value.toLocaleString('en-US')}
      </dd>
    </div>
  );
}

function Numbers() {
  const { me } = useAccount();
  const { data, error, mutate, isValidating } = useSWR(
    ['stats', me?.email],
    () => callApi('stats'),
    { refreshInterval: 60_000 },
  );
  if (error) {
    return (
      <Notice tone="error">
        <p>{messageOf(error)}</p>
        {error instanceof ApiError && error.code === 'mfa_required' ? (
          <Button asChild size="sm" className="mt-3">
            <Link to="/account">Set up two-step sign-in</Link>
          </Button>
        ) : (
          <Button size="sm" className="mt-3" onClick={() => mutate()}>
            Try again
          </Button>
        )}
      </Notice>
    );
  }
  if (!data)
    return <p className="text-sm text-muted-foreground">Loading numbers…</p>;

  const { core, growth, command } = data.byTier;
  return (
    <div className="grid gap-10">
      <section className="rounded-lg bg-navy p-7 text-white">
        <div className="flex items-start justify-between">
          <BrandLine />
          <Button
            size="sm"
            variant="outline"
            className="text-navy"
            onClick={() => mutate()}
            disabled={isValidating}
          >
            {isValidating ? 'Refreshing…' : 'Refresh'}
          </Button>
        </div>
        <p className="mt-6 font-display text-5xl font-semibold">
          {usd(data.mrrCents)}
        </p>
        <p className="mt-2 text-sm text-white/75">
          coming in each month from {data.payingCustomers} paying{' '}
          {data.payingCustomers === 1 ? 'customer' : 'customers'}: {core} on
          Core, {growth} on Growth, {command} on Command
        </p>
      </section>
      {data.pastDue > 0 && (
        <Notice tone="error">
          {data.pastDue}{' '}
          {data.pastDue === 1 ? 'customer has' : 'customers have'} a failed
          payment. Stripe is retrying the card.
        </Notice>
      )}
      <div className="grid gap-10 md:grid-cols-2">
        <section>
          <h2 className="mb-2 font-display text-2xl font-semibold text-navy">
            People
          </h2>
          <dl>
            <Row label="Accounts" value={data.totalUsers} />
            <Row label="New in the last 30 days" value={data.newUsers30d} />
            <Row
              label="Signed in during the last 30 days"
              value={data.activeUsers30d}
            />
          </dl>
        </section>
        <section>
          <h2 className="mb-2 font-display text-2xl font-semibold text-navy">
            Work
          </h2>
          <dl>
            <Row label="Claims" value={data.totalClaims} />
            <Row label="Searchable documents" value={data.documents} />
          </dl>
        </section>
      </div>
      <section>
        <h2 className="mb-2 font-display text-2xl font-semibold text-navy">
          Open a dashboard
        </h2>
        <ul className="border-t">
          {LINKS.map((link) => (
            <li key={link.url} className="border-b">
              <button
                type="button"
                className="flex w-full items-baseline justify-between py-3 text-left text-sm hover:bg-panel focus-visible:bg-panel"
                onClick={() => window.open(link.url, '_blank')}
              >
                <span className="font-medium text-navy">{link.name}</span>
                <span className="text-muted-foreground">{link.where}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export default function CommandCenter() {
  const { me } = useAccount();
  return (
    <Page title="Command Center">
      <SignedIn>
        {me?.isAdmin ? (
          <Numbers />
        ) : (
          <Notice>The Command Center is for OrPaynter admins.</Notice>
        )}
      </SignedIn>
    </Page>
  );
}
