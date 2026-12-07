import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const key = secret => createHash('sha256').update(`videoraiq-demo-handoff:${secret}`).digest();
// Credentials are retained only in encrypted, expiring handoffs so redemption can
// recheck the password/account instead of trusting a cached successful login.
export function sealDemoCredentials(value, secret, transaction) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(secret), iv);
  cipher.setAAD(Buffer.from(transaction));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}

export function openDemoCredentials(value, secret, transaction) {
  const packed = Buffer.from(value, 'base64url');
  const cipher = createDecipheriv('aes-256-gcm', key(secret), packed.subarray(0, 12));
  cipher.setAAD(Buffer.from(transaction));
  cipher.setAuthTag(packed.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(packed.subarray(28)), cipher.final()]).toString('utf8'));
}
