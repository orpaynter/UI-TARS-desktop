import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  chunk,
  createHandler,
  LIMITS,
  type Caller,
} from '../supabase/functions/desktop-api/handler';

const sql = (path: string) =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const MIGRATION = sql(
  '../supabase/migrations/20261228160000_desktop_launch.sql',
);
const ROLLBACK = sql('../supabase/rollback/20261228160000_desktop_launch.sql');

const ANA = 'aaaaaaaa-0000-4000-8000-000000000001';
const BEN = 'bbbbbbbb-0000-4000-8000-000000000002';
const CORE = 'price_1TvNAaRNPW29yfUHVZ38SIko';
const GROWTH_YEAR = 'price_1TvNQmRNPW29yfUHBLNse4iH';

// Stand-in for the embedding model: one direction per topic word.
const TOPICS = ['hail', 'gutter', 'invoice', 'ladder'];
const embed = async (input: string) => {
  const v = new Array(384).fill(0.001);
  TOPICS.forEach(
    (word, i) => (v[i] = input.toLowerCase().split(word).length - 1 + 0.001),
  );
  const size = Math.hypot(...v);
  return v.map((n) => n / size);
};

let db: PGlite;
let callers: Record<string, Caller>;
let stripeCalls: { path: string; form: Record<string, string> }[];
let handle: (req: Request) => Promise<Response>;

const request = (body: unknown, who = 'ana', headers = {}) =>
  new Request('http://x/desktop-api', {
    method: 'POST',
    headers: { authorization: `Bearer ${who}`, ...headers },
    body: JSON.stringify(body),
  });
const call = async (action: string, body = {}, who = 'ana') => {
  const res = await handle(request({ action, ...body }, who));
  return { status: res.status, ...(await res.json()) };
};
const subscribe = (o: {
  id?: string;
  status?: string;
  price?: string;
  user?: string;
  customer?: string;
  email?: string;
}) => {
  const {
    id = 'sub_1',
    status = 'active',
    price = CORE,
    user,
    customer = 'cus_1',
    email = 'payer@x.com',
  } = o;
  return db.exec(`
    insert into stripe.customers (_raw_data) values ('${JSON.stringify({ id: customer, email })}');
    insert into stripe.subscriptions (_raw_data) values ('${JSON.stringify({
      id,
      status,
      customer,
      created: 1,
      cancel_at_period_end: false,
      metadata: user ? { supabase_user_id: user } : {},
    })}');
    insert into stripe.subscription_items (_raw_data) values ('${JSON.stringify(
      {
        id: `si_${id}`,
        subscription: id,
        price,
        quantity: 1,
        deleted: false,
        current_period_end: 1800242181,
      },
    )}');`);
};

beforeEach(async () => {
  db = await PGlite.create({ extensions: { vector } });
  await db.exec(sql('./live-shape.sql'));
  await db.exec(MIGRATION);
  await db.exec(`insert into auth.users (id, email, email_confirmed_at) values
    ('${ANA}', 'ana@x.com', now()), ('${BEN}', 'ben@x.com', now())`);
  callers = {
    ana: {
      id: ANA,
      email: 'ana@x.com',
      role: null,
      aal: 'aal1',
      hasMfa: false,
    },
    ben: { id: BEN, email: 'ben@x.com', role: null, aal: 'aal2', hasMfa: true },
  };
  stripeCalls = [];
  handle = createHandler({
    returnUrl: 'https://orpaynter.ai',
    getCaller: async (who) => callers[who] ?? null,
    async rpc(name, args) {
      // Run as service_role with named arguments, the way the live API does.
      const keys = Object.keys(args);
      return db.transaction(async (tx) => {
        await tx.exec('set local role service_role');
        const { rows } = await tx.query<{ r: unknown }>(
          `select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`,
          keys.map((k) => args[k]),
        );
        return rows[0]?.r;
      });
    },
    embed,
    async stripe(path, form) {
      stripeCalls.push({ path, form });
      return { url: `https://stripe.test/${path}` };
    },
  });
});

const index = async (id: string, who = 'ana') => {
  for (let i = 0; i < 50; i++)
    if ((await call('documents.index', { id }, who)).data.done) return;
  throw new Error('never finished');
};

describe('paid access', () => {
  it('starts free, turns on with a subscription bought in the app, and turns off when it ends', async () => {
    expect((await call('me')).data).toMatchObject({
      plan: null,
      isAdmin: false,
      documents: { used: 0, limit: 5 },
    });
    await subscribe({ user: ANA, price: GROWTH_YEAR });
    const { data } = await call('me');
    expect(data.plan).toMatchObject({ tier: 'growth', status: 'active' });
    expect(new Date(data.plan.renewsAt).getTime()).toBe(1800242181000);
    expect(data.plan).not.toHaveProperty('customerId');
    expect(data.documents.limit).toBe(1000);
    expect((await call('me', {}, 'ben')).data.plan).toBeNull();
    await db.exec(
      `update stripe.subscriptions set _raw_data = _raw_data || '{"status":"canceled"}'`,
    );
    expect((await call('me')).data.plan).toBeNull();
  });

  it('recognizes a website purchase by confirmed email only', async () => {
    await subscribe({ email: 'ANA@x.com' });
    expect((await call('me')).data.plan.tier).toBe('core');
    await db.exec(
      `update auth.users set email_confirmed_at = null where id = '${ANA}'`,
    );
    expect((await call('me')).data.plan).toBeNull();
  });

  it('ignores prices that are not OrPaynter plans, and unpaid subscriptions', async () => {
    await subscribe({ user: ANA, price: 'price_1SqmGlRNPW29yfUHni7C0JNl' });
    await subscribe({
      id: 'sub_2',
      customer: 'cus_2',
      user: ANA,
      status: 'incomplete',
    });
    expect((await call('me')).data.plan).toBeNull();
  });
});

describe('checkout', () => {
  it('lists six live prices and ties the purchase to the signed-in person', async () => {
    expect((await call('plans')).data).toHaveLength(6);
    const res = await call('checkout', { priceId: CORE, userId: BEN });
    expect(res.data.url).toContain('checkout/sessions');
    expect(stripeCalls[0].form).toMatchObject({
      'line_items[0][price]': CORE,
      'subscription_data[metadata][supabase_user_id]': ANA,
      customer_email: 'ana@x.com',
    });
  });
  it('refuses unknown prices and double subscriptions, and sends payers to billing', async () => {
    expect((await call('checkout', { priceId: 'price_x' })).error).toBe(
      'unknown_plan',
    );
    expect((await call('portal')).error).toBe('no_plan');
    await subscribe({ user: ANA });
    expect((await call('checkout', { priceId: CORE })).error).toBe(
      'already_subscribed',
    );
    await call('portal');
    expect(stripeCalls).toEqual([
      {
        path: 'billing_portal/sessions',
        form: { customer: 'cus_1', return_url: 'https://orpaynter.ai' },
      },
    ]);
  });
});

describe('documents and search', () => {
  it('finds the right document, and never someone else’s', async () => {
    const add = (title: string, content: string, who: string) =>
      call('documents.add', { title, content }, who);
    const hail = (
      await add(
        'North slope',
        'Hail bruising on the north slope. '.repeat(200),
        'ana',
      )
    ).data;
    const bill = (await add('Bill', 'Invoice for gutter work.', 'ana')).data;
    const bens = (
      await add('Ben secret', 'Hail hail hail on Ben’s roof.', 'ben')
    ).data;
    expect(hail.pending).toBeGreaterThan(4);
    await index(hail.id);
    await index(bill.id);
    await index(bens.id, 'ben');
    const { data } = await call('search', { query: 'hail damage' });
    expect(data.map((d: any) => d.title)).toEqual(['North slope', 'Bill']);
    expect(data[0].similarity).toBeGreaterThan(data[1].similarity);
    expect(
      (await call('documents.list')).data.every((d: any) => d.pending === 0),
    ).toBe(true);
  });

  it('will not index or delete another person’s document', async () => {
    const { data } = await call('documents.add', {
      title: 'Mine',
      content: 'ladder',
    });
    expect(
      (await call('documents.index', { id: data.id }, 'ben')).data.indexed,
    ).toBe(0);
    expect(
      (await call('documents.delete', { id: data.id }, 'ben')).data.deleted,
    ).toBe(0);
    expect((await call('documents.delete', { id: data.id })).data.deleted).toBe(
      1,
    );
    expect(
      (await db.query('select 1 from desktop_document_chunks')).rows,
    ).toHaveLength(0);
  });

  it('stops free accounts at the limit and lets paid ones past it', async () => {
    for (let i = 0; i < LIMITS.freeDocuments; i++)
      await call('documents.add', { title: `d${i}`, content: 'x' });
    expect(
      await call('documents.add', { title: 'six', content: 'x' }),
    ).toMatchObject({ status: 402, error: 'document_limit' });
    await subscribe({ user: ANA });
    expect(
      (await call('documents.add', { title: 'six', content: 'x' })).status,
    ).toBe(200);
  });

  it('splits long text without losing words or exceeding the passage size', () => {
    const words = Array.from({ length: 5000 }, (_, i) => `w${i}`);
    const parts = chunk(words.join(' '));
    expect(parts.join(' ').split(' ')).toEqual(words);
    expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(1200);
    expect(chunk('y'.repeat(3000)).map((p) => p.length)).toEqual([
      1200, 1200, 600,
    ]);
  });
});

describe('command center', () => {
  it('needs an admin role and an authenticator code', async () => {
    expect((await call('stats')).error).toBe('not_admin');
    callers.ana.role = 'admin';
    expect((await call('stats')).error).toBe('mfa_required');
    callers.ana.aal = 'aal2';
    await subscribe({ user: ANA });
    await subscribe({ id: 'sub_2', customer: 'cus_2', price: GROWTH_YEAR });
    await subscribe({ id: 'sub_3', customer: 'cus_3', status: 'past_due' });
    expect((await call('stats')).data).toMatchObject({
      totalUsers: 2,
      payingCustomers: 2,
      pastDue: 1,
      mrrCents: 9900 + 24750,
      byTier: { core: 1, growth: 1, command: 0 },
    });
  });
});

describe('locks', () => {
  it('rejects signed-out calls, unknown actions, and hides internal errors', async () => {
    expect((await call('me', {}, 'nobody')).status).toBe(401);
    expect((await call('constructor')).error).toBe('unknown_action');
    await db.exec('drop table desktop_price_tiers cascade');
    const res = await call('me');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res)).not.toContain('desktop_price_tiers');
  });

  it('holds back everything until someone with an authenticator app enters their code', async () => {
    callers.ana.hasMfa = true;
    expect((await call('documents.list')).error).toBe('mfa_required');
    callers.ana.aal = 'aal2';
    expect((await call('documents.list')).status).toBe(200);
  });

  it('answers the app’s origin and no other website', async () => {
    const from = async (origin: string) =>
      (
        await handle(request({ action: 'plans' }, 'ana', { origin }))
      ).headers.get('access-control-allow-origin');
    expect(await from('null')).toBe('null');
    expect(await from('https://evil.example')).toBeNull();
  });

  it('blocks app users from tables and functions directly, and limits files to their own folder', async () => {
    const as = async (statement: string, role = 'authenticated') => {
      try {
        await db.exec(
          `begin; set local role ${role}; set local request.jwt.claim.sub = '${ANA}'; ${statement}; commit;`,
        );
        return 'ok';
      } catch (e) {
        await db.exec('rollback');
        return (e as Error).message;
      }
    };
    for (const role of ['anon', 'authenticated'])
      for (const s of [
        'select * from desktop_documents',
        'select * from desktop_document_chunks',
        'select * from desktop_price_tiers',
        'select desktop_stats()',
        `select desktop_access('${BEN}')`,
        `select desktop_search('${BEN}', '[]', 1)`,
      ])
        expect(await as(s, role), `${role}: ${s}`).toMatch(/permission denied/);
    for (const bucket of [
      'inspection-photos',
      'claim-documents',
      'user-avatars',
    ]) {
      const put = (folder: string) =>
        `insert into storage.objects (bucket_id, name) values ('${bucket}', '${folder}/a.png')`;
      expect(await as(put(ANA))).toBe('ok');
      expect(await as(put(BEN))).toMatch(/row-level security/);
      expect(await as(put(ANA), 'anon')).toMatch(/row-level security/);
    }
    expect(
      await as(
        `insert into storage.objects (bucket_id, name) values ('brand-assets', '${ANA}/a.png')`,
      ),
    ).toMatch(/row-level security/);
  });

  it('rolls back cleanly and can be applied again', async () => {
    await db.exec(ROLLBACK);
    const left =
      await db.query(`select proname from pg_proc where proname like 'desktop_%'
      union all select relname from pg_class where relname like 'desktop_%'
      union all select policyname from pg_policies where policyname like 'desktop_%'`);
    expect(left.rows).toEqual([]);
    await db.exec(MIGRATION);
  });
});
