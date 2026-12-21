import { Resend } from 'resend';
import { config } from '../config/env.js';
import { AppError } from '../utils/errors.js';

export interface VerificationEmailPayload {
  to: string;
  name: string;
  verificationUrl: string;
}

export interface PasswordResetEmailPayload {
  to: string;
  name: string;
  resetUrl: string;
}

export interface EmailProvider {
  sendVerificationEmail(payload: VerificationEmailPayload): Promise<void>;
  sendPasswordResetEmail(payload: PasswordResetEmailPayload): Promise<void>;
}

function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildVerificationEmailHtml(payload: VerificationEmailPayload): string {
  const safeName = escapeHtml(payload.name);
  const safeUrl = escapeHtml(payload.verificationUrl);
  return `
  <div style="font-family:Inter,Arial,sans-serif;background:#070B12;color:#F1F5F9;padding:32px 20px;">
    <div style="max-width:520px;margin:0 auto;background:#0D1420;border:1px solid #1E293B;border-radius:16px;padding:28px;">
      <p style="margin:0 0 8px;font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#10B981;font-weight:700;">KRIKBUZZ LIVE</p>
      <h1 style="margin:0 0 12px;font-size:22px;color:#FFFFFF;">Verify your email address</h1>
      <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#CBD5E1;">
        Hi ${safeName}, confirm your email address to activate your Krikbuzz Live fan pass. This link expires in 24 hours and can only be used once.
      </p>
      <a href="${safeUrl}" style="display:inline-block;background:#10B981;color:#070B12;font-weight:700;font-size:14px;text-decoration:none;padding:12px 22px;border-radius:10px;">
        Verify Email Address
      </a>
      <p style="margin:20px 0 0;font-size:12px;line-height:1.5;color:#94A3B8;word-break:break-all;">
        If the button doesn't work, paste this URL into your browser:<br />${safeUrl}
      </p>
    </div>
  </div>`;
}

function buildPasswordResetEmailHtml(payload: PasswordResetEmailPayload): string {
  const safeName = escapeHtml(payload.name);
  const safeUrl = escapeHtml(payload.resetUrl);
  return `
  <div style="font-family:Inter,Arial,sans-serif;background:#070B12;color:#F1F5F9;padding:32px 20px;">
    <div style="max-width:520px;margin:0 auto;background:#0D1420;border:1px solid #1E293B;border-radius:16px;padding:28px;">
      <p style="margin:0 0 8px;font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#F59E0B;font-weight:700;">KRIKBUZZ LIVE SECURITY</p>
      <h1 style="margin:0 0 12px;font-size:22px;color:#FFFFFF;">Reset your password</h1>
      <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#CBD5E1;">
        Hi ${safeName}, we received a request to reset your Krikbuzz Live password. This link expires in 30 minutes and can only be used once.
      </p>
      <a href="${safeUrl}" style="display:inline-block;background:#F59E0B;color:#070B12;font-weight:700;font-size:14px;text-decoration:none;padding:12px 22px;border-radius:10px;">
        Reset Password
      </a>
      <p style="margin:20px 0 0;font-size:12px;line-height:1.5;color:#94A3B8;">
        If you didn't request this, you can safely ignore this email.
      </p>
    </div>
  </div>`;
}

class ResendEmailProvider implements EmailProvider {
  private readonly resend: Resend | null;

  constructor() {
    this.resend = config.RESEND_API_KEY ? new Resend(config.RESEND_API_KEY) : null;
  }

  private async send(params: {
    to: string;
    subject: string;
    html: string;
    text: string;
    fallbackUrl: string;
  }): Promise<void> {
    if (!this.resend) {
      if (config.NODE_ENV === 'production') {
        throw new AppError(
          503,
          'EMAIL_SERVICE_NOT_CONFIGURED',
          'Email delivery is not configured on the server.',
        );
      }
      console.warn(
        `[krikbuzz-email] RESEND_API_KEY is not set in .env. Dev preview for ${params.to}: ${params.fallbackUrl}`,
      );
      return;
    }

    const { error } = await this.resend.emails.send({
      from: config.EMAIL_FROM,
      to: params.to,
      subject: params.subject,
      html: params.html,
      text: params.text,
    });

    if (error) {
      console.error('[krikbuzz-email] Resend delivery failed:', error.message);
      throw new AppError(
        502,
        'EMAIL_DELIVERY_FAILED',
        `Unable to deliver email right now: ${error.message}`,
      );
    }
  }

  async sendVerificationEmail(payload: VerificationEmailPayload): Promise<void> {
    await this.send({
      to: payload.to,
      subject: 'Verify your Krikbuzz Live account',
      html: buildVerificationEmailHtml(payload),
      text: `Hi ${payload.name},\n\nVerify your Krikbuzz Live email address (single-use, expires in 24 hours):\n${payload.verificationUrl}\n`,
      fallbackUrl: payload.verificationUrl,
    });
  }

  async sendPasswordResetEmail(payload: PasswordResetEmailPayload): Promise<void> {
    await this.send({
      to: payload.to,
      subject: 'Reset your Krikbuzz Live password',
      html: buildPasswordResetEmailHtml(payload),
      text: `Hi ${payload.name},\n\nReset your Krikbuzz Live password (single-use, expires in 30 minutes):\n${payload.resetUrl}\n`,
      fallbackUrl: payload.resetUrl,
    });
  }
}

let activeProvider: EmailProvider = new ResendEmailProvider();

export function setEmailProviderForTesting(provider: EmailProvider | null): void {
  activeProvider = provider ?? new ResendEmailProvider();
}

export const emailService: EmailProvider = {
  sendVerificationEmail: (payload) => activeProvider.sendVerificationEmail(payload),
  sendPasswordResetEmail: (payload) => activeProvider.sendPasswordResetEmail(payload),
};
