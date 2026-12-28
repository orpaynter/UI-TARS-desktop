import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@renderer/components/ui/button';
import { useAccount } from '@renderer/orpaynter/account';
import { messageOf, supabase } from '@renderer/orpaynter/client';
import { Field, Notice } from '@renderer/orpaynter/ui';

function CodeForm({
  action,
  onVerify,
  children,
}: {
  action: string;
  onVerify: (code: string) => Promise<void>;
  children?: React.ReactNode;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onVerify(code);
    } catch (e) {
      setError(messageOf(e));
      setCode('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="grid max-w-[380px] gap-4">
      <Field
        label="6-digit code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        required
        autoFocus
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
      />
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex gap-3">
        <Button type="submit" disabled={busy || code.length !== 6}>
          {action}
        </Button>
        {children}
      </div>
    </form>
  );
}

const verify = async (factorId: string, code: string) => {
  const { error } = await supabase.auth.mfa.challengeAndVerify({
    factorId,
    code,
  });
  if (error) throw error;
};

/** Second step of signing in, for people who set up an authenticator app. */
export function EnterCode() {
  const { refresh } = useAccount();
  return (
    <CodeForm
      action="Confirm code"
      onVerify={async (code) => {
        const { data, error } = await supabase.auth.mfa.listFactors();
        if (error) throw error;
        await verify(data.totp[0].id, code);
        await refresh();
      }}
    >
      <Button
        type="button"
        variant="ghost"
        onClick={() => supabase.auth.signOut({ scope: 'local' })}
      >
        Use a different account
      </Button>
    </CodeForm>
  );
}

export function AuthenticatorSetup() {
  const { verified, refresh } = useAccount();
  const [setup, setSetup] = useState<{
    id: string;
    qr: string;
    setupKey: string;
  } | null>(null);
  const [error, setError] = useState('');

  // Leaving halfway would strand an unfinished setup, so clear it on the way out.
  const pendingId = setup?.id;
  useEffect(() => {
    if (!pendingId) return undefined;
    return () => {
      supabase.auth.mfa.listFactors().then(({ data }) => {
        const factor = data?.all.find((f) => f.id === pendingId);
        if (factor?.status === 'unverified')
          supabase.auth.mfa.unenroll({ factorId: pendingId });
      });
    };
  }, [pendingId]);

  const begin = async () => {
    setError('');
    try {
      const { data: existing } = await supabase.auth.mfa.listFactors();
      for (const factor of existing?.all ?? []) {
        if (factor.status === 'unverified')
          await supabase.auth.mfa.unenroll({ factorId: factor.id });
      }
      const { data, error: failed } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: `OrPaynter ${new Date().toISOString().slice(0, 16)}`,
      });
      if (failed) throw failed;
      setSetup({
        id: data.id,
        qr: data.totp.qr_code,
        setupKey: data.totp.secret,
      });
    } catch (e) {
      setError(messageOf(e));
    }
  };

  if (verified && !setup) {
    return (
      <p className="text-sm text-muted-foreground">
        On. You enter a code from your authenticator app each time you sign in.
      </p>
    );
  }
  if (!setup) {
    return (
      <div className="grid justify-items-start gap-4">
        <p className="max-w-[60ch] text-sm leading-relaxed text-muted-foreground">
          Off. Add an authenticator app, such as Google Authenticator or
          1Password, so a stolen password is not enough to get in.
        </p>
        {error && <Notice tone="error">{error}</Notice>}
        <Button variant="outline" onClick={begin}>
          Set up authenticator
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-start gap-8">
      <img
        src={setup.qr}
        alt="Setup code to scan with your authenticator app"
        className="size-44 border bg-white p-2"
      />
      <div className="grid max-w-[380px] flex-1 gap-4">
        <p className="text-sm leading-relaxed">
          Scan this with your authenticator app, then type the code it shows. If
          you cannot scan, enter this key instead:{' '}
          <span className="font-medium break-all select-text">
            {setup.setupKey}
          </span>
        </p>
        <CodeForm
          action="Turn on"
          onVerify={async (code) => {
            await verify(setup.id, code);
            setSetup(null);
            await refresh();
          }}
        >
          <Button type="button" variant="ghost" onClick={() => setSetup(null)}>
            Cancel
          </Button>
        </CodeForm>
      </div>
    </div>
  );
}
