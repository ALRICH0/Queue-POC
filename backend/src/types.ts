import type { Request } from "express";

export type Role = "student" | "cashier" | "admin";

export interface AuthUser {
  id: number;
  role: Role;
  displayName: string;
}

export interface AuthRequest extends Request {
  user?: AuthUser;
}
