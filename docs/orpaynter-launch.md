# OrPaynter desktop launch

How the desktop app, database and payments fit together, and how to take it live.

## How it works

- **App** (`apps/ui-tars`): Search, Account and Command Center screens in `src/renderer/src/pages/orpaynter`.
- **Server** (`packages/backend/supabase/functions/desktop-api`): the one function the app calls. It works out who is asking from their sign-in.
- **Database** (`packages/backend/supabase/migrations`): documents, search, plan lookup and storage rules. App users have no direct access to any of it.
- **Payments**: Stripe already sends every event for OrPaynter, Inc. to the `stripe-webhook` function, which copies it into the `stripe` tables. A plan turns on when an active subscription appears there with the person's id (bought in the app) or confirmed email (bought on orpaynter.ai). It turns off when the subscription ends.

**Never deploy anything named `stripe-webhook`.** That name belongs to the Stripe copy above, and replacing it stops all payment updates.

Search runs inside Supabase (pgvector and the built-in `gte-small` model), so Qdrant and Hugging Face accounts are not needed.

## Go live

1. Apply `packages/backend/supabase/migrations/20261228160000_desktop_launch.sql`. To undo it, run the file of the same name in `rollback`.
2. Deploy `desktop-api` with sign-in checking (`verify_jwt`) on. It uses the `STRIPE_SECRET_KEY` already stored in Supabase.
3. Give one account the admin role, then have that person set up two-step sign-in in the app:

   ```sql
   update auth.users
   set raw_app_meta_data = raw_app_meta_data || '{"role": "admin"}'
   where email = 'YOUR EMAIL';
   ```

4. Buy a plan with a real card and refund it. The Stripe key is live, so test card 4242 will be declined.
5. Build the installers with the "Release UI-TARS app" workflow on GitHub. It drafts a GitHub release; publish the draft when ready. The Mac build needs an Apple Developer certificate in the repository secrets. Without signing, Windows and Mac show a security warning.

## Work on it

```bash
pnpm install
pnpm dev                                # run the app
pnpm --filter @orpaynter/backend test   # database and server tests
```

To sell a new price in the app, add its Stripe price id to `desktop_price_tiers`.
