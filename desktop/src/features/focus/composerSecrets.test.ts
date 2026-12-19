import { describe, expect, it } from 'vitest';
import { detectPastedSecret, redactSecretsInText } from './composerSecrets';

describe('composerSecrets', () => {
  it('detects common API keys and tokens without flagging ordinary text', () => {
    expect(detectPastedSecret('just a normal prompt with no credentials')).toBeNull();
    expect(detectPastedSecret('')).toBeNull();

    const anthropic = detectPastedSecret('ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwxyz1234');
    expect(anthropic?.kind).toBe('Anthropic API key');
    expect(anthropic?.preview).toContain('sk-ant');

    const gh = detectPastedSecret('token: ghp_1234567890abcdefghijklmnopqrstuv');
    expect(gh?.kind).toBe('GitHub token');

    const aws = detectPastedSecret('AKIA1234567890ABCDEF');
    expect(aws?.kind).toBe('AWS Access Key ID');

    const pem = detectPastedSecret('-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAK\n-----END RSA PRIVATE KEY-----');
    expect(pem?.kind).toBe('Private key block');
  });

  it('redacts detected credentials while leaving surrounding context intact', () => {
    const input = 'Use token ghp_1234567890abcdefghijklmnopqrstuv and key AKIA1234567890ABCDEF in staging.';
    const redacted = redactSecretsInText(input);
    expect(redacted).not.toContain('ghp_1234567890');
    expect(redacted).not.toContain('AKIA1234567890ABCDEF');
    expect(redacted).toContain('[REDACTED_SECRET]');
    expect(redacted).toContain('in staging.');
  });
});
