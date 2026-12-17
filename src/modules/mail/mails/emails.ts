import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { html, type Mailable } from '@nestjs/mail';
import { authConfig, mailConfig } from '../../../config/configuration.js';
import type { MailPayloads } from '../mail-queue.service.js';
import { layout, linkButton, oneLine } from './layout.js';

/** The sender when `MAIL_FROM` is not set (development and tests). */
export const DEFAULT_MAIL_FROM = 'DocTayo <no-reply@doctayo.local>';

/** Links point at the FRONTEND; the token is in the fragment, which browsers never send to a server. */
abstract class LinkingMail {
  constructor(
    @Inject(authConfig.KEY)
    protected readonly auth: ConfigType<typeof authConfig>,
  ) {}

  protected link(path: string, token?: string): string {
    const base = `${this.auth.appPublicUrl}${path}`;
    return token ? `${base}#token=${encodeURIComponent(token)}` : base;
  }
}

@Injectable()
export class PasswordResetMail
  extends LinkingMail
  implements Mailable<MailPayloads['password_reset']>
{
  render({ token }: MailPayloads['password_reset']) {
    return {
      subject: 'Reset your DocTayo password',
      html: layout(
        'Reset your password',
        html`<p>
            We received a request to reset the password of your DocTayo account.
            This link works once and expires in 30 minutes.
          </p>
          ${linkButton(this.link('/reset-password', token), 'Choose a new password')}`,
      ),
    };
  }
}

@Injectable()
export class PasswordChangedMail
  extends LinkingMail
  implements Mailable<MailPayloads['password_changed']>
{
  render() {
    return {
      subject: 'Your DocTayo password was changed',
      html: layout(
        'Your password was changed',
        html`<p>
            The password of your DocTayo account was just changed, and you were
            signed out of your other devices.
          </p>
          <p>
            If this was not you, reset your password now and contact your clinic
            administrator.
          </p>
          ${linkButton(this.link('/forgot-password'), 'Reset my password')}`,
        'You are receiving this because of a security change on your account.',
      ),
    };
  }
}

@Injectable()
export class EmailChangeMail
  extends LinkingMail
  implements Mailable<MailPayloads['email_change']>
{
  render({ token }: MailPayloads['email_change']) {
    return {
      subject: 'Confirm your new DocTayo email address',
      html: layout(
        'Confirm your new email address',
        html`<p>
            Someone asked to use this address for a DocTayo account. If it was
            you, confirm it below. This link works once and expires in 30
            minutes.
          </p>
          ${linkButton(this.link('/verify-email', token), 'Confirm my email')}
          <p>If you did not ask for this, you can ignore this email.</p>`,
      ),
    };
  }
}

@Injectable()
export class EmailChangedMail
  extends LinkingMail
  implements Mailable<MailPayloads['email_changed']>
{
  render() {
    return {
      subject: 'Your DocTayo email address was changed',
      html: layout(
        'Your email address was changed',
        html`<p>
            The email address of your DocTayo account was just changed, and you
            were signed out everywhere. This address no longer signs in.
          </p>
          <p>
            If this was not you, contact your clinic administrator right away.
          </p>`,
        'You are receiving this because of a security change on your account.',
      ),
    };
  }
}

@Injectable()
export class AccountSetupMail
  extends LinkingMail
  implements Mailable<MailPayloads['account_setup']>
{
  render({ token, clinicName, fullName }: MailPayloads['account_setup']) {
    return {
      subject: oneLine(`Set up your DocTayo account for ${clinicName}`),
      html: layout(
        'Welcome to DocTayo',
        html`<p>Hello ${fullName},</p>
          <p>
            ${clinicName} is ready. Choose a password to finish setting up your
            account. This link works once and expires in 7 days.
          </p>
          ${linkButton(this.link('/account-setup', token), 'Set up my account')}`,
      ),
    };
  }
}

@Injectable()
export class ClinicOwnerMail
  extends LinkingMail
  implements Mailable<MailPayloads['clinic_owner']>
{
  render({ clinicName, fullName }: MailPayloads['clinic_owner']) {
    return {
      subject: oneLine(`You are now an owner of ${clinicName}`),
      html: layout(
        'A new clinic was added to your account',
        html`<p>Hello ${fullName},</p>
          <p>
            You are now an owner of ${clinicName} on DocTayo. Sign in with your
            existing account to open it.
          </p>
          ${linkButton(this.link('/login'), 'Sign in')}`,
      ),
    };
  }
}

@Injectable()
export class InvitationMail
  extends LinkingMail
  implements Mailable<MailPayloads['invitation']>
{
  render({ token, clinicName, roleName }: MailPayloads['invitation']) {
    return {
      subject: oneLine(`${clinicName} invited you to DocTayo`),
      html: layout(
        `Join ${clinicName}`,
        html`<p>
            You have been invited to join ${clinicName} on DocTayo as
            ${roleName}. This invitation expires in 7 days.
          </p>
          ${linkButton(this.link('/accept-invitation', token), 'Accept the invitation')}`,
      ),
    };
  }
}

/** What the prescription email shows: never a medicine (lock-screen previews). */
export interface PrescriptionMailContent {
  clinicName: string;
  prescriberName: string;
  /** Already written out, e.g. `December 7, 2026`. */
  issuedOn: string;
  prescriptionNumber: string;
  /** The clinic's email as issued; replies go there when there is one. */
  clinicContactEmail: string | null;
  personalMessage: string | null;
}

/**
 * An issued prescription for the patient (plans/04-prescription-sharing §6.2),
 * with the PDF attached by the sender. Sent from the platform's address, which
 * the mail server is allowed to send for, with the clinic's name shown.
 */
@Injectable()
export class PrescriptionMail implements Mailable<PrescriptionMailContent> {
  private readonly platformAddress: string;

  constructor(@Inject(mailConfig.KEY) mail: ConfigType<typeof mailConfig>) {
    const configuredFrom = mail.from ?? DEFAULT_MAIL_FROM;
    this.platformAddress =
      /<([^>]+)>\s*$/.exec(configuredFrom)?.[1] ?? configuredFrom.trim();
  }

  render({
    clinicName,
    prescriberName,
    issuedOn,
    prescriptionNumber,
    clinicContactEmail,
    personalMessage,
  }: PrescriptionMailContent) {
    return {
      subject: oneLine(
        `Your prescription from ${clinicName} (${prescriptionNumber})`,
      ),
      from: { name: oneLine(clinicName), address: this.platformAddress },
      ...(clinicContactEmail ? { replyTo: clinicContactEmail } : {}),
      html: layout(
        'Your prescription',
        html`${personalMessage ? html`<p>${personalMessage}</p>` : ''}
          <p>
            Attached is your prescription ${prescriptionNumber} from
            ${prescriberName} at ${clinicName}, issued on ${issuedOn}.
          </p>
          <p>
            Open the attached PDF to read it, print it, or show it at the
            pharmacy.
          </p>`,
        clinicContactEmail
          ? `Questions about this prescription? Reply to this email to reach ${clinicName}.`
          : `Questions about this prescription? Contact ${clinicName}.`,
      ),
    };
  }
}
