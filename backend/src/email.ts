import nodemailer from "nodemailer";
import { config } from "./config.js";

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

export async function notifyStudent(
  email: string,
  ticket: string,
  message: string,
) {
  if (!transporter) {
    console.warn(`Email not sent: SMTP is not configured (ticket ${ticket}).`);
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
