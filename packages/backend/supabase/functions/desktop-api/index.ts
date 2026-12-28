import 'jsr:@supabase/functions-js@2/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2.45.3';
import { createHandler } from './handler.ts';

const need = (name: string): string => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const admin = createClient(
  need('SUPABASE_URL'),
  need('SUPABASE_SERVICE_ROLE_KEY'),
  {
    auth: { persistSession: false, autoRefreshToken: false },
  },
);

// Built into Supabase's edge runtime: no outside account or API key.
const model = new Supabase.ai.Session('gte-small');

// Safe to read without checking the signature: getUser() below has already verified it.
const aalOf = (jwt: string): string => {
  const part = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  return (
    JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '='))).aal ??
    'aal1'
  );
};

Deno.serve(
  createHandler({
    returnUrl: Deno.env.get('DESKTOP_RETURN_URL') ?? 'https://orpaynter.ai',

    async getCaller(jwt) {
      const { data, error } = await admin.auth.getUser(jwt);
      if (error || !data.user?.email) return null;
      return {
        id: data.user.id,
        email: data.user.email,
        role: data.user.app_metadata?.role ?? null,
        aal: aalOf(jwt),
        hasMfa: (data.user.factors ?? []).some((f) => f.status === 'verified'),
      };
    },

    async rpc(name, args) {
      const { data, error } = await admin.rpc(name, args);
      if (error) throw new Error(`${name}: ${error.message}`);
      return data;
    },

    async embed(input) {
      return (await model.run(input, {
        mean_pool: true,
        normalize: true,
      })) as number[];
    },

    async stripe(path, form) {
      const res = await fetch(`https://api.stripe.com/v1/${path}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${need('STRIPE_SECRET_KEY')}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams(form),
      });
      const body = await res.json();
      if (!res.ok)
        throw new Error(
          `stripe ${path}: ${body.error?.code ?? ''} ${body.error?.message ?? res.status}`,
        );
      return body;
    },
  }),
);
