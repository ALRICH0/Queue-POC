import { config as loadDotenv } from "dotenv";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const envFile = fileURLToPath(new URL("../.env", import.meta.url));
loadDotenv({ path: envFile });

const environment = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  FRONTEND_ORIGIN: z.string().url().default("http://localhost:5173"),
  JWT_SECRET: z
    .string()
    .min(32, "JWT_SECRET must contain at least 32 characters"),
  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().int().positive().default(3306),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string(),
  DB_NAME: z.string().min(1),
  BREVO_API_KEY: z.string().default(""),
  SMTP_HOST: z.string().default(""),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: z.enum(["true", "false"]).default("false"),
  SMTP_USER: z.string().default(""),
  SMTP_PASSWORD: z.string().default(""),
  EMAIL_FROM: z.string().default("Campus Finance Queue <no-reply@example.edu>"),
});

const parsedEnvironment = environment.safeParse(process.env);

if (!parsedEnvironment.success) {
  const invalidVariables = [
    ...new Set(
      parsedEnvironment.error.issues.map((issue) => String(issue.path[0])),
    ),
  ];
  throw new Error(
    `Backend configuration is missing or invalid: ${invalidVariables.join(", ")}.\n` +
      `Create backend\\.env by copying backend\\.env.example, then set its values. ` +
      `The backend loads this file from ${envFile}.`,
  );
}

export const config = parsedEnvironment.data;
