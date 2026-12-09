
import "server-only";
import nodemailer from "nodemailer";

type Mail = {
  to: string | string[];
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  idempotencyKey?: string;
  attachments?: {
    filename: string;
    content: Buffer;
    contentType: string;
  }[];
};

export function mailConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST?.trim() &&
    process.env.SMTP_USER?.trim() &&
    process.env.SMTP_PASS?.trim() &&
    process.env.EMAIL_FROM?.trim()
  );
}

export async function sendIntegrationMail(
  msg: Mail,
): Promise<string> {
  if (!mailConfigured()) {
    throw new Error(
      "Gmail SMTP configuration incomplete",
    );
  }

  const host = process.env.SMTP_HOST!.trim();
  const port = Number(process.env.SMTP_PORT || 587);

  if (port !== 465 && port !== 587) {
    throw new Error(
      "SMTP port must be 465 or 587",
    );
  }

  const transport = nodemailer.createTransport({
    host,
    port,

    secure: port === 465,
    requireTLS: port === 587,

    auth: {
      user: process.env.SMTP_USER!.trim(),
      pass: process.env.SMTP_PASS!.replace(/\s/g, ""),
    },

    pool: false,

    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,

    tls: {
      servername: host,
      minVersion: "TLSv1.2",
      rejectUnauthorized: true,
    },
  });

  try {
    const info = await transport.sendMail({
      from: process.env.EMAIL_FROM!,
      to: msg.to,
      subject: msg.subject,
      text: msg.text,
      html: msg.html,
      replyTo: msg.replyTo,
      attachments: msg.attachments,
    });

    if (
      info.rejected?.length ||
      !info.accepted?.length
    ) {
      throw new Error(
        "Gmail SMTP did not accept all recipients",
      );
    }

    return info.messageId;
  } finally {
    transport.close();
  }
}
