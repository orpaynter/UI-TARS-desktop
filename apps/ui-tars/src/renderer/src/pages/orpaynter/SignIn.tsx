import { useState, type FormEvent } from 'react';
import { Button } from '@renderer/components/ui/button';
import { track } from '@renderer/orpaynter/analytics';
import { messageOf, supabase } from '@renderer/orpaynter/client';
import { Field, Notice } from '@renderer/orpaynter/ui';

export function SignIn() {
  const [creating, setCreating] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setSentTo('');
    try {
      const credentials = { email: email.trim(), password };
      if (creating) {
        const { data, error: failed } = await supabase.auth.signUp(credentials);
        if (failed) throw failed;
        track('sign_up', { method: 'email' });
        if (!data.session) {
          setSentTo(credentials.email);
          setCreating(false);
          setPassword('');
        }
      } else {
        const { error: failed } =
          await supabase.auth.signInWithPassword(credentials);
        if (failed) throw failed;
        track('login', { method: 'email' });
      }
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="grid max-w-[380px] gap-5">
      {sentTo && (
        <Notice>
          We sent a confirmation link to {sentTo}. Open it, then come back and
          sign in. If nothing arrives, you may already have an account.
        </Notice>
      )}
      <Field
        label="Email"
        type="email"
        autoComplete="email"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <Field
        label="Password"
        type="password"
        autoComplete={creating ? 'new-password' : 'current-password'}
        minLength={creating ? 8 : undefined}
        hint={creating ? 'At least 8 characters.' : undefined}
        required
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {error && <Notice tone="error">{error}</Notice>}
      <Button type="submit" size="lg" disabled={busy}>
        {creating ? 'Create account' : 'Sign in'}
      </Button>
      <p className="text-sm text-muted-foreground">
        {creating ? 'Already have an account?' : 'New to OrPaynter?'}{' '}
        <button
          type="button"
          className="font-medium text-navy underline underline-offset-4"
          onClick={() => {
            setCreating(!creating);
            setError('');
          }}
        >
          {creating ? 'Sign in' : 'Create an account'}
        </button>
      </p>
    </form>
  );
}
