/**
 * OrPaynter desktop API: one POST endpoint, one "action" per request.
 * No Deno or Supabase imports here, so the tests run this exact file.
 */
export type Json = Record<string, any>;

export interface Caller {
  id: string;
  email: string;
  /** From app_metadata, which only the server can change. */
  role: string | null;
  /** aal2 means they passed the authenticator-app step in this session. */
  aal: string;
  /** True once they have set up an authenticator app. */
  hasMfa: boolean;
}

export interface Deps {
  getCaller(jwt: string): Promise<Caller | null>;
  rpc(name: string, args: Json): Promise<any>;
  embed(text: string): Promise<number[]>;
  stripe(path: string, form: Record<string, string>): Promise<Json>;
  returnUrl: string;
}

export const LIMITS = {
  freeDocuments: 5,
  paidDocuments: 1000,
  contentChars: 100_000,
  indexBatch: 4,
};

const ALLOWED_ORIGINS = new Set(['null', 'file://', 'http://localhost:5173']);
const ADMIN_ROLES = new Set(['admin', 'super_admin']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

const text = (value: unknown, name: string, max: number): string => {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (!clean) throw new ApiError(400, 'missing_field', `Enter a ${name}.`);
  if (clean.length > max)
    throw new ApiError(
      400,
      'too_long',
      `Keep the ${name} under ${max.toLocaleString('en-US')} characters.`,
    );
  return clean;
};

const uuid = (value: unknown): string => {
  if (typeof value !== 'string' || !UUID.test(value))
    throw new ApiError(400, 'bad_id', 'That document id is not valid.');
  return value;
};

/** Splits on paragraph, then sentence, then word breaks, keeping passages within the model's window. */
export function chunk(content: string, size = 1200): string[] {
  const out: string[] = [];
  let rest = content
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .trim();
  while (rest.length > size) {
    const window = rest.slice(0, size);
    const floor = size / 2;
    const breaks = [
      window.lastIndexOf('\n\n'),
      window.lastIndexOf('. ') + 1,
      window.lastIndexOf(' '),
    ];
    const cut = breaks.find((at) => at > floor) ?? size;
    const piece = rest.slice(0, cut).trim();
    if (piece) out.push(piece);
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

export function createHandler(deps: Deps) {
  const access = (id: string) => deps.rpc('desktop_access', { p_user_id: id });

  const actions: Record<
    string,
    (caller: Caller, body: Json) => Promise<unknown>
  > = {
    async me(caller) {
      const [plan, documents] = await Promise.all([
        access(caller.id),
        deps.rpc('desktop_list_documents', { p_user_id: caller.id }),
      ]);
      const { customerId: _hidden, ...visible } = plan ?? {};
      return {
        email: caller.email,
        isAdmin: ADMIN_ROLES.has(caller.role ?? ''),
        plan: plan ? visible : null,
        documents: {
          used: documents.length,
          limit: plan ? LIMITS.paidDocuments : LIMITS.freeDocuments,
        },
      };
    },

    plans: () => deps.rpc('desktop_plans', {}),

    async checkout(caller, body) {
      const plans: Json[] = await deps.rpc('desktop_plans', {});
      const plan = plans.find((p) => p.priceId === body.priceId);
      if (!plan)
        throw new ApiError(400, 'unknown_plan', 'That plan is not on sale.');
      // Someone who already pays changes plans in the billing portal, so they are never charged twice.
      if (await access(caller.id))
        throw new ApiError(
          409,
          'already_subscribed',
          'You already have a plan. Use Manage billing to change it.',
        );
      const session = await deps.stripe('checkout/sessions', {
        mode: 'subscription',
        'line_items[0][price]': plan.priceId,
        'line_items[0][quantity]': '1',
        customer_email: caller.email,
        client_reference_id: caller.id,
        success_url: `${deps.returnUrl}/?checkout=desktop-success`,
        cancel_url: `${deps.returnUrl}/?checkout=desktop-cancelled`,
        'consent_collection[terms_of_service]': 'required',
        'metadata[source]': 'desktop',
        'metadata[supabase_user_id]': caller.id,
        'subscription_data[metadata][source]': 'desktop',
        'subscription_data[metadata][supabase_user_id]': caller.id,
      });
      return { url: session.url };
    },

    async portal(caller) {
      const plan = await access(caller.id);
      if (!plan)
        throw new ApiError(
          404,
          'no_plan',
          'There is no plan on this account yet.',
        );
      const session = await deps.stripe('billing_portal/sessions', {
        customer: plan.customerId,
        return_url: deps.returnUrl,
      });
      return { url: session.url };
    },

    'documents.list': (caller) =>
      deps.rpc('desktop_list_documents', { p_user_id: caller.id }),

    async 'documents.add'(caller, body) {
      const title = text(body.title, 'title', 200);
      const content = text(body.content, 'document', LIMITS.contentChars);
      const paid = await access(caller.id);
      const result = await deps.rpc('desktop_add_document', {
        p_user_id: caller.id,
        p_title: title,
        p_chunks: chunk(content),
        p_max_documents: paid ? LIMITS.paidDocuments : LIMITS.freeDocuments,
      });
      if (result.error)
        throw new ApiError(
          402,
          'document_limit',
          paid
            ? `You have reached ${LIMITS.paidDocuments.toLocaleString('en-US')} documents. Delete one to add another.`
            : `The free plan holds ${LIMITS.freeDocuments} documents. Choose a plan to add more.`,
        );
      return result;
    },

    /** Makes a few passages searchable per call. The app repeats this until nothing is left. */
    async 'documents.index'(caller, body) {
      const id = uuid(body.id);
      const pending = (limit: number) =>
        deps.rpc('desktop_pending_chunks', {
          p_user_id: caller.id,
          p_document_id: id,
          p_limit: limit,
        });
      const batch: { id: number; content: string }[] = await pending(
        LIMITS.indexBatch,
      );
      for (const item of batch) {
        await deps.rpc('desktop_set_embedding', {
          p_user_id: caller.id,
          p_chunk_id: item.id,
          p_embedding: JSON.stringify(await deps.embed(item.content)),
        });
      }
      return {
        done:
          batch.length < LIMITS.indexBatch || (await pending(1)).length === 0,
        indexed: batch.length,
      };
    },

    'documents.delete': (caller, body) =>
      deps.rpc('desktop_delete_document', {
        p_user_id: caller.id,
        p_document_id: uuid(body.id),
      }),

    async search(caller, body) {
      const query = text(body.query, 'search', 500);
      return deps.rpc('desktop_search', {
        p_user_id: caller.id,
        p_embedding: JSON.stringify(await deps.embed(query)),
        p_limit: 10,
      });
    },

    async stats(caller) {
      if (!ADMIN_ROLES.has(caller.role ?? ''))
        throw new ApiError(
          403,
          'not_admin',
          'The Command Center is for OrPaynter admins.',
        );
      if (caller.aal !== 'aal2')
        throw new ApiError(
          403,
          'mfa_required',
          'Set up an authenticator app to open the Command Center.',
        );
      return deps.rpc('desktop_stats', {});
    },
  };

  return async (req: Request): Promise<Response> => {
    const origin = req.headers.get('origin');
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      vary: 'Origin',
    };
    if (origin && ALLOWED_ORIGINS.has(origin)) {
      headers['access-control-allow-origin'] = origin;
      headers['access-control-allow-headers'] =
        'authorization, apikey, content-type, x-client-info';
      headers['access-control-allow-methods'] = 'POST, OPTIONS';
    }
    const reply = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers });

    if (req.method === 'OPTIONS')
      return new Response(null, { status: 204, headers });
    if (req.method !== 'POST')
      return reply(405, { error: 'method', message: 'Send a POST request.' });

    try {
      const jwt = /^Bearer (.+)$/i.exec(
        req.headers.get('authorization') ?? '',
      )?.[1];
      const caller = jwt ? await deps.getCaller(jwt) : null;
      if (!caller)
        throw new ApiError(401, 'signed_out', 'Sign in to continue.');

      if (caller.hasMfa && caller.aal !== 'aal2')
        throw new ApiError(
          403,
          'mfa_required',
          'Enter your authenticator code to continue.',
        );

      const body = await req.json().catch(() => null);
      const action =
        body && Object.hasOwn(actions, body.action)
          ? actions[body.action]
          : null;
      if (!action)
        throw new ApiError(
          400,
          'unknown_action',
          'That request is not supported.',
        );
      return reply(200, { data: (await action(caller, body)) ?? null });
    } catch (error) {
      if (error instanceof ApiError)
        return reply(error.status, {
          error: error.code,
          message: error.message,
        });
      console.error('desktop-api', error);
      return reply(500, {
        error: 'server',
        message: 'Something went wrong on our side. Try again in a minute.',
      });
    }
  };
}
