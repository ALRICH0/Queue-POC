import { z } from "zod";
import { hashPassword } from "./auth.js";
import { pool } from "./db.js";

const input = z
  .object({
    username: z.string().trim().min(2).max(60),
    name: z.string().trim().min(2).max(160),
    password: z.string().min(12).max(200),
  })
  .safeParse({
    username: process.env.ADMIN_USERNAME,
    name: process.env.ADMIN_NAME,
    password: process.env.ADMIN_PASSWORD,
  });

if (!input.success) {
  throw new Error(
    "Set ADMIN_USERNAME, ADMIN_NAME, and ADMIN_PASSWORD (at least 12 characters) in the environment.",
  );
}

try {
  const [result] = await pool.execute(
    "INSERT INTO staff (username, display_name, password_hash, role) VALUES (?, ?, ?, ?)",
    [
      input.data.username,
      input.data.name,
      await hashPassword(input.data.password),
      "admin",
    ],
  );
  console.log("Admin account created:", result);
} finally {
  await pool.end();
}
