import { readFileSync } from 'node:fs';

/** eBay keys from the gitignored functions/.secret.local, for local scripts only. */
export function readSecrets() {
  const text = readFileSync(new URL('../.secret.local', import.meta.url), 'utf8');
  const env = Object.fromEntries(
    text
      .split('\n')
      .filter((line) => line.includes('='))
      .map((line) => line.split(/=(.*)/s).map((part) => part.trim())),
  );
  if (!env.EBAY_CLIENT_ID || !env.EBAY_CLIENT_SECRET) {
    throw new Error('fill in functions/.secret.local first');
  }
  return { clientId: env.EBAY_CLIENT_ID, clientSecret: env.EBAY_CLIENT_SECRET };
}
