import bcrypt from "bcryptjs";
import type { NextFunction, Response } from "express";
import jwt from "jsonwebtoken";
import type { RowDataPacket } from "mysql2";
import { z } from "zod";
import { config } from "./config.js";
import { pool } from "./db.js";
import type { AuthRequest, AuthUser, Role } from "./types.js";

const tokenSchema = z.object({
  id: z.number().int().positive(),
  role: z.enum(["student", "cashier", "admin"]),
  displayName: z.string(),
});

export function authenticate(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
  if (!token) {
    res.status(401).json({ error: "Sign in is required." });
    return;
  }
  try {
    req.user = tokenSchema.parse(jwt.verify(token, config.JWT_SECRET));
    next();
  } catch {
    res
      .status(401)
      .json({
        error: "Your session is invalid or expired. Please sign in again.",
      });
  }
}

export function allowRoles(...roles: Role[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      res
        .status(403)
        .json({ error: "You do not have permission to perform this action." });
      return;
    }
    next();
  };
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export function issueToken(user: AuthUser): string {
  return jwt.sign(user, config.JWT_SECRET, { expiresIn: "12h" });
}

export async function findLogin(
  identifier: string,
  password: string,
): Promise<AuthUser | null> {
  const [students] = await pool.execute<RowDataPacket[]>(
    "SELECT id, full_name, password_hash FROM students WHERE school_id = ? AND is_active = 1 LIMIT 1",
    [identifier],
  );
  if (
    students.length &&
    (await bcrypt.compare(password, students[0].password_hash))
  ) {
    return {
      id: students[0].id,
      displayName: students[0].full_name,
      role: "student",
    };
  }

  const [staff] = await pool.execute<RowDataPacket[]>(
    "SELECT id, display_name, role, password_hash FROM staff WHERE username = ? AND is_active = 1 LIMIT 1",
    [identifier],
  );
  if (
    staff.length &&
    (await bcrypt.compare(password, staff[0].password_hash))
  ) {
    return {
      id: staff[0].id,
      displayName: staff[0].display_name,
      role: staff[0].role as Role,
    };
  }
  return null;
}
