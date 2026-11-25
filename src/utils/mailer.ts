// Sends email through an SMTP account set in .env (MAIL_*).
// Test setup: a Gmail account with an app password. Production will switch to Microsoft 365 (Microsoft Graph).
import nodemailer from 'nodemailer';
import { HttpError } from './httpError';

export function mailConfigured(): boolean {
  return Boolean(process.env.MAIL_HOST && process.env.MAIL_USER && process.env.MAIL_PASS);
}

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}

export interface MailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: MailAttachment[];
}

let transport: nodemailer.Transporter | null = null;

function getTransport(): nodemailer.Transporter {
  if (!transport) {
    const port = Number(process.env.MAIL_PORT ?? 587);
    transport = nodemailer.createTransport({
      host: process.env.MAIL_HOST,
      port,
      secure: port === 465, // 465 uses TLS from the start; 587 upgrades with STARTTLS
      auth: { user: process.env.MAIL_USER, pass: process.env.MAIL_PASS },
    });
  }
  return transport;
}

export async function sendMail(input: MailInput): Promise<void> {
  if (!mailConfigured()) throw new HttpError(500, 'Email is not configured (MAIL_HOST, MAIL_USER and MAIL_PASS in .env)');
  const from = process.env.MAIL_FROM || process.env.MAIL_USER;
  try {
    await getTransport().sendMail({
      from,
      to: input.to,
      subject: input.subject,
      text: input.text,
      html: input.html,
      attachments: input.attachments,
    });
  } catch (err) {
    // the error text is logged on the server only; the person gets a short message
    console.error('Email failed:', err);
    throw new HttpError(502, 'The email could not be sent. Check the mail settings and try again.');
  }
}
