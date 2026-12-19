import { useMemo, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  approvePkceChallenge,
  createAuthSession,
  EnterpriseApiError,
  requestMagicCode,
  useAuthSession,
  verifyMagicCode,
} from '../data/enterprise';
import { Button, Dialog, Field, TextInput } from '../ui';
import styles from './shell.module.css';

type AuthGateTab = 'magic-code' | 'access-token';

function readPkceCodeFromUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    return new URLSearchParams(window.location.search).get('pkce_code')?.trim() ?? '';
  } catch {
    return '';
  }
}

/**
 * Self-hosted browser authentication gate.
 *
 * Inside Vulpi Desktop (`window.veaselDesktop`), auth is handled transparently by
 * the native loopback proxy. On self-hosted web origins, if `/v1/auth/session`
 * returns 401 (unauthenticated), this gate offers passwordless Email Magic Code
 * login (default) and a secondary Access Token tab for headless/org tokens.
 */
export function SelfHostedAuthGate() {
  const isVulpiDesktop = typeof window !== 'undefined' && Boolean(window.veaselDesktop);
  const queryClient = useQueryClient();
  const sessionQuery = useAuthSession({ enabled: !isVulpiDesktop });
  const [tab, setTab] = useState<AuthGateTab>('magic-code');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeRequested, setCodeRequested] = useState(false);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [pkceApproved, setPkceApproved] = useState(false);
  const [pkceError, setPkceError] = useState<string | null>(null);
  const pkceCode = useMemo(() => readPkceCodeFromUrl(), []);

  if (dismissed) return null;

  const isUnauthorized =
    !isVulpiDesktop &&
    ((sessionQuery.isError && sessionQuery.error instanceof EnterpriseApiError && sessionQuery.error.status === 401) ||
      (sessionQuery.data && sessionQuery.data.authenticated === false && sessionQuery.data.self_hosted === true));

  const handleApprovePkce = async () => {
    if (!pkceCode || busy) return;
    setBusy(true);
    setPkceError(null);
    try {
      await approvePkceChallenge(pkceCode);
      setPkceApproved(true);
      try {
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.delete('pkce_code');
        window.history.replaceState({}, '', `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
      } catch {
        // ignore history errors
      }
    } catch (err) {
      setPkceError(err instanceof Error ? err.message : 'Unable to approve CLI sign-in code.');
    } finally {
      setBusy(false);
    }
  };

  if (!isUnauthorized) {
    if (!pkceCode) return null;
    return (
      <Dialog
        open
        onClose={() => setDismissed(true)}
        title={pkceApproved ? 'CLI sign-in approved' : 'Approve CLI sign-in'}
        description={
          pkceApproved
            ? 'Remote CLI device login is approved. You may close this dialog and return to your terminal.'
            : `Confirm remote CLI sign-in for verification code ${pkceCode}.`
        }
        footer={
          pkceApproved ? (
            <Button variant="primary" size="sm" onClick={() => setDismissed(true)}>
              Done
            </Button>
          ) : (
            <>
              <Button variant="ghost" size="sm" onClick={() => setDismissed(true)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                busy={busy}
                busyLabel="Approving..."
                onClick={() => void handleApprovePkce()}
              >
                Approve CLI login
              </Button>
            </>
          )
        }
      >
        <div className={styles.authGateForm}>
          <p className={styles.authGateInfo} role="status">
            Verification code: <code>{pkceCode}</code>
          </p>
          {pkceError ? (
            <p className={styles.authGateError} role="alert">
              {pkceError}
            </p>
          ) : null}
        </div>
      </Dialog>
    );
  }

  const handleRequestMagicCode = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail || busy) return;
    setBusy(true);
    setError(null);
    setInfoNotice(null);
    try {
      const res = await requestMagicCode(trimmedEmail);
      setCodeRequested(true);
      setInfoNotice(
        res.detail ?? `One-time verification code sent to ${trimmedEmail}. Check your inbox and enter the code below.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send magic code.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyMagicCode = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedEmail = email.trim();
    const trimmedCode = code.trim();
    if (!trimmedEmail || !trimmedCode || busy) return;
    setBusy(true);
    setError(null);
    try {
      await verifyMagicCode(trimmedEmail, trimmedCode);
      setCode('');
      setCodeRequested(false);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid or expired verification code.');
    } finally {
      setBusy(false);
    }
  };

  const handleTokenSubmit = async (event: FormEvent) => {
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

  const switchTab = (next: AuthGateTab) => {
    setTab(next);
    setError(null);
    setInfoNotice(null);
  };

  return (
    <Dialog
      open
      onClose={() => setDismissed(true)}
      title="Sign in to self-hosted Veasel"
      description="Authenticate with a passwordless email magic code or an organization access token."
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={() => setDismissed(true)}>
            Continue offline
          </Button>
          {tab === 'magic-code' ? (
            codeRequested ? (
              <Button
                type="submit"
                form="self-hosted-magic-verify-form"
                variant="primary"
                size="sm"
                disabled={!email.trim() || !code.trim() || busy}
                busy={busy}
                busyLabel="Verifying..."
              >
                Verify code
              </Button>
            ) : (
              <Button
                type="submit"
                form="self-hosted-magic-request-form"
                variant="primary"
                size="sm"
                disabled={!email.trim() || busy}
                busy={busy}
                busyLabel="Sending..."
              >
                Send login code
              </Button>
            )
          ) : (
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
          )}
        </>
      }
    >
      {pkceCode ? (
        <p className={styles.authGateInfo} role="status">
          Sign in to approve remote CLI verification code <code>{pkceCode}</code>.
        </p>
      ) : null}
      <div className={styles.authGateTabs} role="tablist" aria-label="Sign-in method">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'magic-code'}
          className={styles.authGateTab}
          data-active={tab === 'magic-code' || undefined}
          onClick={() => switchTab('magic-code')}
        >
          Email Magic Code
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'access-token'}
          className={styles.authGateTab}
          data-active={tab === 'access-token' || undefined}
          onClick={() => switchTab('access-token')}
        >
          Access Token
        </button>
      </div>

      {tab === 'magic-code' ? (
        codeRequested ? (
          <form
            id="self-hosted-magic-verify-form"
            className={styles.authGateForm}
            onSubmit={(e) => void handleVerifyMagicCode(e)}
          >
            {infoNotice ? (
              <p className={styles.authGateInfo} role="status">
                {infoNotice}
              </p>
            ) : null}
            <Field label="One-time verification code">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  autoComplete="one-time-code"
                  placeholder="123456"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
              )}
            </Field>
            <div className={styles.authGateHintRow}>
              <button
                type="button"
                className={styles.authGateLinkBtn}
                onClick={() => {
                  setCodeRequested(false);
                  setCode('');
                  setError(null);
                }}
              >
                Use a different email
              </button>
            </div>
            {error ? (
              <p className={styles.authGateError} role="alert">
                {error}
              </p>
            ) : null}
          </form>
        ) : (
          <form
            id="self-hosted-magic-request-form"
            className={styles.authGateForm}
            onSubmit={(e) => void handleRequestMagicCode(e)}
          >
            <Field label="Work email address">
              {(control) => (
                <TextInput
                  {...control}
                  type="email"
                  autoComplete="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              )}
            </Field>
            {error ? (
              <p className={styles.authGateError} role="alert">
                {error}
              </p>
            ) : null}
          </form>
        )
      ) : (
        <form id="self-hosted-auth-form" className={styles.authGateForm} onSubmit={(e) => void handleTokenSubmit(e)}>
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
      )}
    </Dialog>
  );
}
