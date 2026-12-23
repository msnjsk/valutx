import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/** Plain text only. Mails never contain a password, a key or vault content. */
@Injectable()
export class Mailer {
  private readonly logger = new Logger(Mailer.name);
  private readonly transport: Transporter | undefined;

  constructor(@Inject(ENV) private readonly env: Env) {
    if (!env.SMTP_HOST) return;
    const implicitTls = env.SMTP_PORT === 465;
    this.transport = createTransport({
      host: env.SMTP_CONNECT_HOST ?? env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: implicitTls,
      // Never send a sign-in link over an unencrypted connection.
      requireTLS: !implicitTls,
      tls: { servername: env.SMTP_HOST, minVersion: 'TLSv1.2' },
      ...(env.SMTP_USER ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD ?? '' } } : {}),
      connectionTimeout: 10_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }

  get available(): boolean {
    return this.transport !== undefined || this.env.NODE_ENV === 'development';
  }

  /**
   * Does not wait: the time of the answer would show whether a mail was sent, and so whether an
   * account exists. A failed mail is logged without the address; the user can ask again.
   */
  send(mail: Mail): void {
    this.deliver(mail).catch((error: { code?: unknown } | null) => {
      this.logger.error({ code: String(error?.code ?? 'unknown') }, 'Mail could not be sent');
    });
  }

  private async deliver({ to, subject, text }: Mail): Promise<void> {
    if (this.transport) {
      const from = this.env.MAIL_FROM ?? this.env.SMTP_USER;
      await this.transport.sendMail({ from, to, subject, text });
    } else if (this.env.NODE_ENV === 'development') {
      const folder = fileURLToPath(new URL('../../../../.dev-mail/', import.meta.url));
      await mkdir(folder, { recursive: true });
      const name = `${new Date().toISOString().replaceAll(':', '-')}.txt`;
      await writeFile(`${folder}${name}`, `To: ${to}\nSubject: ${subject}\n\n${text}\n`);
    }
  }
}
