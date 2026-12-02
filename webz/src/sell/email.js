// Email channel (any SMTP provider: Amazon SES, Postmark, Brevo, Zoho, Google Workspace...).
import nodemailer from 'nodemailer';
import config from '../config.js';

let transport;
export function emailConfigured() { return !!config.smtp.host; }

export async function sendEmail({ to, subject, text, unsubscribe }) {
  transport ??= nodemailer.createTransport({
    host: config.smtp.host, port: config.smtp.port, secure: config.smtp.port === 465,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
  });
  return transport.sendMail({
    from: config.smtp.from, to, subject, text,
    headers: unsubscribe ? { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {},
  });
}
