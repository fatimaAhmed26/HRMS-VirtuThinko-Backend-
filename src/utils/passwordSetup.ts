// Single-use link that lets a new or reset user choose their own password.
// Only a hash of the link's token is stored, so the database alone cannot be used to sign in.
import crypto from 'crypto';
import { hashPassword } from './password';

export const SETUP_LINK_HOURS = 48;

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function newPasswordSetup() {
  const token = crypto.randomBytes(32).toString('hex');
  return {
    token,                                  // goes only into the email
    tokenHash: hashToken(token),            // stored
    expiresAt: new Date(Date.now() + SETUP_LINK_HOURS * 60 * 60 * 1000),
    // until the link is used the account has a random password nobody knows, so it cannot be signed into
    passwordHash: await hashPassword(crypto.randomBytes(32).toString('hex')),
  };
}
