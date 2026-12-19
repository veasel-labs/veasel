import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createAuthSession, EnterpriseApiError, useAuthSession } from '../data/enterprise';
import { Button, Dialog, Field, TextInput } from '../ui';
import styles from './shell.module.css';

/**
 * Self-hosted browser authentication gate.
 *
 * Inside Vulpi Desktop (`window.veaselDesktop`), auth is handled transparently by
 * the native loopback proxy. On self-hosted web origins, if `/v1/auth/session`
 * returns 401 (unauthenticated), this gate prompts for an org member token
 * (`vs_org_...`) or server API token and exchanges it for an HttpOnly
 * `veasel_session` cookie via `POST /v1/auth/session`.
 */
export function SelfHostedAuthGate() {
  const isVulpiDesktop = typeof window !== 'undefined' && Boolean(window.veaselDesktop);
  const queryClient = useQueryClient();
  const sessionQuery = useAuthSession({ enabled: !isVulpiDesktop });
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);

  if (isVulpiDesktop || dismissed) return null;

  const isUnauthorized =
    (sessionQuery.isError && sessionQuery.error instanceof EnterpriseApiError && sessionQuery.error.status === 401) ||
    (sessionQuery.data && sessionQuery.data.authenticated === false && sessionQuery.data.self_hosted === true);

  if (!isUnauthorized) return null;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = token.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      await createAuthSession(trimmed);
      setToken('');
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify token.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={() => setDismissed(true)}
      title="Sign in to self-hosted Veasel"
      description="Enter your organization member token (vs_org_...) or server API token to establish an HttpOnly browser session."
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={() => setDismissed(true)}>
            Continue offline
          </Button>
          <Button
            type="submit"
            form="self-hosted-auth-form"
            variant="primary"
            size="sm"
            disabled={!token.trim() || busy}
            busy={busy}
            busyLabel="Signing in..."
          >
            Sign in
          </Button>
        </>
      }
    >
      <form id="self-hosted-auth-form" className={styles.authGateForm} onSubmit={(e) => void handleSubmit(e)}>
        <Field label="Access token">
          {(control) => (
            <TextInput
              {...control}
              type="password"
              mono
              autoComplete="off"
              placeholder="vs_org_..."
              value={token}
              onChange={(event) => setToken(event.target.value)}
            />
          )}
        </Field>
        {error ? (
          <p className={styles.authGateError} role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
