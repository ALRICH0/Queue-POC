import nodemailer from "nodemailer";
import { config } from "./config.js";

const brevoApiUrl = "https://api.brevo.com/v3/smtp/email";
const transporter = config.SMTP_HOST
  ? nodemailer.createTransport({
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      secure: config.SMTP_SECURE === "true",
      auth: config.SMTP_USER
        ? { user: config.SMTP_USER, pass: config.SMTP_PASSWORD }
        : undefined,
    })
  : null;

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character] ?? character;
  });
}

function getSender() {
  const match = /^(.*?)\s*<([^<>]+)>$/.exec(config.EMAIL_FROM.trim());
  return match
    ? { name: match[1].trim() || "Campus Finance Queue", email: match[2] }
    : { name: "Campus Finance Queue", email: config.EMAIL_FROM.trim() };
}

async function sendWithBrevo(email: string, ticket: string, message: string) {
  const textContent = `${message}\n\nTicket: ${ticket}\n\nCampus Finance Queue`;
  const response = await fetch(brevoApiUrl, {
    method: "POST",
    headers: {
      "api-key": config.BREVO_API_KEY,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      sender: getSender(),
      to: [{ email }],
      subject: `Queue ticket ${ticket} update`,
      textContent,
      htmlContent: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#1b365d"><p>${escapeHtml(message).replace(/\n/g, "<br>")}</p><p><strong>Ticket:</strong> ${escapeHtml(ticket)}</p><p>Campus Finance Queue</p></div>`,
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    const responseText = await response.text();
    let providerMessage = responseText;
    try {
      const body = JSON.parse(responseText) as { message?: string };
      providerMessage = body.message ?? responseText;
    } catch {
      // Use the provider's plain-text response when it does not return JSON.
    }
    throw new Error(
      `Brevo email request failed (${response.status}): ${providerMessage || response.statusText}`,
    );
  }
}

export async function notifyStudent(
  email: string,
  ticket: string,
  message: string,
) {
  if (config.BREVO_API_KEY) {
    await sendWithBrevo(email, ticket, message);
    return true;
  }
  if (!transporter) {
    console.warn(
      `Email not sent: configure BREVO_API_KEY or SMTP_HOST (ticket ${ticket}).`,
    );
    return false;
  }
  await transporter.sendMail({
    from: config.EMAIL_FROM,
    to: email,
    subject: `Queue ticket ${ticket} update`,
    text: `${message}\n\nTicket: ${ticket}\n\nCampus Finance Queue`,
  });
  return true;
}
