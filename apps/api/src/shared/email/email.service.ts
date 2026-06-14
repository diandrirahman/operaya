import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash } from "crypto";
import * as nodemailer from "nodemailer";

@Injectable()
export class EmailService {
  private readonly transport;
  private readonly from: string;
  private readonly webUrl: string;

  constructor(config: ConfigService) {
    this.transport = nodemailer.createTransport({
      host: config.get<string>("SMTP_HOST", "localhost"),
      port: config.get<number>("SMTP_PORT", 1025),
      secure: false
    });
    this.from = config.get<string>(
      "SMTP_FROM",
      "Operaya <no-reply@operaya.local>"
    );
    this.webUrl = config.get<string>("WEB_URL", "http://localhost:3000");
  }

  sendPasswordReset(email: string, token: string, idempotencyKey?: string) {
    const url = `${this.webUrl}/reset-password?token=${encodeURIComponent(token)}`;
    return this.transport.sendMail({
      from: this.from,
      to: email,
      messageId: this.messageId(idempotencyKey),
      subject: "Reset kata sandi Operaya",
      text: `Gunakan tautan berikut untuk mengatur ulang kata sandi Operaya Anda: ${url}\n\nTautan berlaku 30 menit.`,
      html: `<h2>Reset kata sandi Operaya</h2><p>Klik tautan berikut untuk membuat kata sandi baru:</p><p><a href="${url}">Reset kata sandi</a></p><p>Tautan berlaku 30 menit.</p>`
    });
  }

  sendInvitation(
    input: {
      email: string;
      fullName: string;
      tenantName: string;
      token: string;
      expiresAt: Date;
    },
    idempotencyKey?: string
  ) {
    const url = `${this.webUrl}/accept-invitation?token=${encodeURIComponent(input.token)}`;
    const fullName = this.escapeHtml(input.fullName);
    const tenantName = this.escapeHtml(input.tenantName);
    const expiry = input.expiresAt.toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta"
    });
    return this.transport.sendMail({
      from: this.from,
      to: input.email,
      messageId: this.messageId(idempotencyKey),
      subject: `Undangan bergabung ke ${input.tenantName}`,
      text: `Halo ${input.fullName},\n\nAnda diundang bergabung ke ${input.tenantName}. Buka tautan berikut dan tentukan kata sandi Anda: ${url}\n\nUndangan berlaku sampai ${expiry} WIB dan hanya dapat digunakan sekali.`,
      html: `<h2>Undangan Operaya</h2><p>Halo ${fullName},</p><p>Anda diundang bergabung ke <strong>${tenantName}</strong>.</p><p><a href="${url}">Terima undangan</a></p><p>Undangan berlaku sampai ${this.escapeHtml(expiry)} WIB dan hanya dapat digunakan sekali.</p>`
    });
  }

  private escapeHtml(value: string) {
    return value.replace(
      /[&<>"']/g,
      (character) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#039;"
        })[character]!
    );
  }

  private messageId(idempotencyKey?: string) {
    if (!idempotencyKey) return undefined;
    const digest = createHash("sha256").update(idempotencyKey).digest("hex");
    return `<${digest}@operaya.local>`;
  }
}
