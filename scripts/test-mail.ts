// Sends one test email to check the mail settings in .env.
// Usage: npx tsx scripts/test-mail.ts you@example.com
import 'dotenv/config';
import { mailConfigured, sendMail } from '../src/utils/mailer';

async function main() {
  const to = process.argv[2] ?? process.env.MAIL_TEST_TO;
  if (!to) {
    console.error('Give the recipient: npx tsx scripts/test-mail.ts you@example.com');
    process.exit(1);
  }
  if (!mailConfigured()) {
    console.error('Set MAIL_HOST, MAIL_USER and MAIL_PASS in .env first.');
    process.exit(1);
  }
  await sendMail({
    to,
    subject: 'VirtuThinko HR portal: test email',
    text: 'If you can read this, the portal can send email.',
  });
  console.log(`Sent a test email to ${to}. Check the inbox (and the spam folder).`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
