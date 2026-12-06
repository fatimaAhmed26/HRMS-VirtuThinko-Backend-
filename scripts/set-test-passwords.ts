// DEVELOPMENT ONLY. Gives the fictional test users known passwords so the test scripts can sign in.
// HR's "reset password" now emails a link instead of setting a password, so the scripts use this.
// Run: npx tsx scripts/set-test-passwords.ts
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../src/utils/password';

const prisma = new PrismaClient();
const TEST_USERS: [string, string][] = [
  ['sara.ali', 'Sara@2026x'],
  ['omar.saleh', 'Omar@2026x'],
];

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Not allowed in production');
  for (const [username, password] of TEST_USERS) {
    const r = await prisma.user.updateMany({
      where: { username },
      data: {
        passwordHash: await hashPassword(password),
        mustChangePassword: false,
        passwordSetTokenHash: null,
        passwordSetExpiresAt: null,
      },
    });
    console.log(`   ${username}: ${r.count ? 'test password set' : 'not found'}`);
  }
}

main().finally(() => prisma.$disconnect());
