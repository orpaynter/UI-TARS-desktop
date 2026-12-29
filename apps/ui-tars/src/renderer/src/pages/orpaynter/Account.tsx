import { useId, useState } from 'react';
import { Button } from '@renderer/components/ui/button';
import { Label } from '@renderer/components/ui/label';
import { Switch } from '@renderer/components/ui/switch';
import { useAccount } from '@renderer/orpaynter/account';
import { isSharingUsage, setSharingUsage } from '@renderer/orpaynter/analytics';
import { supabase } from '@renderer/orpaynter/client';
import { Page, SignedIn } from '@renderer/orpaynter/ui';
import { AuthenticatorSetup, EnterCode } from './Authenticator';
import { PlanSection } from './Plans';
import { SignIn } from './SignIn';

function UsageChoice() {
  const id = useId();
  const [on, setOn] = useState(isSharingUsage);
  return (
    <div className="flex items-start gap-4">
      <Switch
        id={id}
        checked={on}
        onCheckedChange={(next) => {
          setSharingUsage(next);
          setOn(next);
        }}
        className="mt-0.5"
      />
      <div className="grid max-w-[60ch] gap-1">
        <Label htmlFor={id}>Share how I use the app</Label>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Sends which screens and buttons you use, so we can fix what is
          confusing. Never your documents, searches, prompts or screenshots.
        </p>
      </div>
    </div>
  );
}

export default function Account() {
  const { stage } = useAccount();

  if (stage === 'signed_out') {
    return (
      <Page
        title="Sign in to OrPaynter"
        intro="Use the same email and password as orpaynter.ai. A plan you bought there works here too."
      >
        <SignIn />
      </Page>
    );
  }
  if (stage === 'needs_code') {
    return (
      <Page
        title="Enter your code"
        intro="Open your authenticator app and type the code it shows for OrPaynter."
      >
        <EnterCode />
      </Page>
    );
  }
  return (
    <Page title="Account">
      <SignedIn>
        <PlanSection />
      </SignedIn>
      {stage === 'ready' && (
        <div className="mt-12 grid gap-10">
          <section className="grid gap-4 border-t pt-8">
            <h2 className="font-display text-2xl font-semibold text-navy">
              Two-step sign-in
            </h2>
            <AuthenticatorSetup />
          </section>
          <section className="grid gap-4 border-t pt-8">
            <h2 className="font-display text-2xl font-semibold text-navy">
              Privacy
            </h2>
            <UsageChoice />
          </section>
          <div className="border-t pt-8">
            <Button
              variant="outline"
              onClick={() => supabase.auth.signOut({ scope: 'local' })}
            >
              Sign out
            </Button>
          </div>
        </div>
      )}
    </Page>
  );
}
