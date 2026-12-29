import { createClient } from '@supabase/supabase-js';
import { config } from './config';

export const supabase = createClient(config.supabaseUrl, config.supabaseKey, {
  auth: { storageKey: 'orpaynter-desktop-auth', detectSessionInUrl: false },
});

export type Tier = 'core' | 'growth' | 'command';

export interface Me {
  email: string;
  isAdmin: boolean;
  plan: {
    tier: Tier;
    status: 'active' | 'trialing' | 'past_due';
    priceId: string;
    renewsAt: string | null;
    cancelAtPeriodEnd: boolean;
  } | null;
  documents: { used: number; limit: number };
}
export interface Plan {
  priceId: string;
  tier: Tier;
  amountCents: number;
  interval: 'month' | 'year';
}
export interface Doc {
  id: string;
  title: string;
  createdAt: string;
  /** Passages still waiting to become searchable. */
  pending: number;
}
export interface Hit {
  id: string;
  title: string;
  content: string;
  similarity: number;
}
export interface Stats {
  totalUsers: number;
  newUsers30d: number;
  activeUsers30d: number;
  totalClaims: number;
  documents: number;
  payingCustomers: number;
  pastDue: number;
  mrrCents: number;
  byTier: Record<Tier, number>;
}

interface Actions {
  me: { in: object; out: Me };
  plans: { in: object; out: Plan[] };
  checkout: { in: { priceId: string }; out: { url: string } };
  portal: { in: object; out: { url: string } };
  'documents.list': { in: object; out: Doc[] };
  'documents.add': {
    in: { title: string; content: string };
    out: { id: string; pending: number };
  };
  'documents.index': {
    in: { id: string };
    out: { done: boolean; indexed: number };
  };
  'documents.delete': { in: { id: string }; out: { deleted: number } };
  search: { in: { query: string }; out: Hit[] };
  stats: { in: object; out: Stats };
}

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function callApi<A extends keyof Actions>(
  action: A,
  input: Actions[A]['in'] = {},
): Promise<Actions[A]['out']> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw new ApiError('signed_out', 'Sign in to continue.');

  let response: Response;
  try {
    response = await fetch(`${config.supabaseUrl}/functions/v1/desktop-api`, {
      method: 'POST',
      headers: [
        ['content-type', 'application/json'],
        ['apikey', config.supabaseKey],
        ['authorization', `Bearer ${data.session.access_token}`],
      ],
      body: JSON.stringify({ action, ...input }),
    });
  } catch {
    throw new ApiError('offline', OFFLINE);
  }
  const body = await response.json().catch(() => null);
  if (response.ok) return body.data;
  if (response.status === 404 && !body?.error) {
    throw new ApiError(
      'not_deployed',
      'The OrPaynter service is not switched on yet.',
    );
  }
  throw new ApiError(
    body?.error ?? 'server',
    body?.message ?? 'Something went wrong. Try again in a minute.',
  );
}

const OFFLINE =
  'Cannot reach OrPaynter. Check your internet connection and try again.';

export const messageOf = (error: unknown): string => {
  if (!(error instanceof Error)) return 'Something went wrong. Try again.';
  if (error.name === 'AuthRetryableFetchError') return OFFLINE;
  if ('code' in error && error.code === 'mfa_verification_failed')
    return 'That code did not match. Type the newest code from your app.';
  return error.message;
};
