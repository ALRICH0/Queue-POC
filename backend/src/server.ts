import cors from "cors";
import express, { type NextFunction, type Response } from "express";
import helmet from "helmet";
import { createServer } from "node:http";
import { Server } from "socket.io";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { z } from "zod";
import {
  allowRoles,
  authenticate,
  findLogin,
  hashPassword,
  issueToken,
} from "./auth.js";
import { config } from "./config.js";
import { pool } from "./db.js";
import { notifyStudent } from "./email.js";
import {
  appendHistory,
  changeQueueStatus,
  createTicket,
  getDisplayQueue,
  getStudentQueuePreview,
} from "./queue.js";
import { nextTicketNumber } from "./ticket-number.js";
import type { AuthRequest } from "./types.js";

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: [config.FRONTEND_ORIGIN, "http://localhost", "http://127.0.0.1"],
    methods: ["GET", "POST"],
  },
});
io.on("connection", (socket) => {
  socket.emit("queue:connected");
});

app.use(helmet());
app.use(
  cors({
    origin: [config.FRONTEND_ORIGIN, "http://localhost", "http://127.0.0.1"],
  }),
);
app.use(express.json({ limit: "32kb" }));

function asyncRoute(
  handler: (
    req: AuthRequest,
    res: Response,
    next: NextFunction,
  ) => Promise<void>,
) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    handler(req, res, next).catch(next);
  };
}

function validationError(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Request could not be completed.";
}

async function getTodayAnalytics() {
  const [rows] = await pool.execute<
    (RowDataPacket & {
      total: number;
      completed: number;
      waiting: number;
      average_wait_minutes: number | null;
    })[]
  >(
    `SELECT COUNT(*) AS total,
           SUM(status = 'completed') AS completed,
           SUM(status = 'waiting') AS waiting,
           (
             SELECT ROUND(AVG(TIMESTAMPDIFF(SECOND, created_at, served_at)) / 60, 1)
             FROM queues
             WHERE scheduled_date = CURRENT_DATE() AND served_at IS NOT NULL
           ) AS average_wait_minutes
     FROM queues WHERE scheduled_date = CURRENT_DATE()`,
  );
  return rows[0];
}

app.get(
  "/api/health",
  asyncRoute(async (_req, res) => {
    await pool.query("SELECT 1");
    res.json({ status: "ok" });
  }),
);

app.post(
  "/api/auth/login",
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        identifier: z.string().trim().min(1).max(80),
        password: z.string().min(1).max(200),
      })
      .safeParse(req.body);
    if (!input.success) {
      res
        .status(400)
        .json({
          error: "Enter your school ID or staff username and password.",
        });
      return;
    }
    const user = await findLogin(input.data.identifier, input.data.password);
    if (!user) {
      res
        .status(401)
        .json({ error: "The account or password was not recognized." });
      return;
    }
    res.json({ token: issueToken(user), user });
  }),
);

app.post(
  "/api/auth/register",
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        schoolId: z.string().trim().min(1).max(40),
        fullName: z.string().trim().min(2).max(160),
        email: z.string().trim().email().max(254),
        password: z.string().min(12).max(200),
      })
      .safeParse(req.body);
    if (!input.success) {
      res.status(400).json({
        error:
          "Enter a student ID, full name, valid email, and password of at least 12 characters.",
      });
      return;
    }

    try {
      const [result] = await pool.execute<ResultSetHeader>(
        "INSERT INTO students (school_id, full_name, email, password_hash) VALUES (?, ?, ?, ?)",
        [
          input.data.schoolId,
          input.data.fullName,
          input.data.email,
          await hashPassword(input.data.password),
        ],
      );
      const user = {
        id: result.insertId,
        displayName: input.data.fullName,
        role: "student" as const,
      };
      res.status(201).json({ token: issueToken(user), user });
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "ER_DUP_ENTRY"
      ) {
        res
          .status(409)
          .json({ error: "That student ID is already registered." });
        return;
      }
      throw error;
    }
  }),
);

app.get(
  "/api/transaction-types",
  asyncRoute(async (_req, res) => {
    const [rows] = await pool.execute<RowDataPacket[]>(
      "SELECT id, name, description FROM transaction_types WHERE is_active = 1 ORDER BY name",
    );
    res.json({ transactionTypes: rows });
  }),
);

app.get(
  "/api/display",
  asyncRoute(async (_req, res) => {
    res.json(await getDisplayQueue());
  }),
);

app.get(
  "/api/live-highlights",
  asyncRoute(async (_req, res) => {
    const [rows] = await pool.execute<RowDataPacket[]>(
      "SELECT setting_value FROM app_settings WHERE setting_key = ?",
      ["live_highlights_enabled"],
    );
    res.json({ enabled: rows[0]?.setting_value === "1" });
  }),
);

app.use("/api", authenticate);

app.get(
  "/api/queue/average-wait",
  asyncRoute(async (_req, res) => {
    const analytics = await getTodayAnalytics();
    res.json({ average_wait_minutes: analytics.average_wait_minutes });
  }),
);

app.get(
  "/api/me",
  asyncRoute(async (req, res) => {
    const [rows] =
      req.user!.role === "student"
        ? await pool.execute<RowDataPacket[]>(
            "SELECT id, full_name AS displayName, email, school_id AS schoolId, profile_photo AS photoData, profile_photo_mime AS photoMime FROM students WHERE id = ? LIMIT 1",
            [req.user!.id],
          )
        : await pool.execute<RowDataPacket[]>(
            "SELECT id, display_name AS displayName, email, username, role, profile_photo AS photoData, profile_photo_mime AS photoMime FROM staff WHERE id = ? LIMIT 1",
            [req.user!.id],
          );
    if (!rows.length) {
      res.status(404).json({ error: "Your account could not be found." });
      return;
    }
    const { photoData, photoMime, ...profile } = rows[0];
    const profilePhoto =
      photoData && photoMime
        ? `data:${photoMime};base64,${(photoData as Buffer).toString("base64")}`
        : null;
    res.json({ user: { ...profile, role: req.user!.role, profilePhoto } });
  }),
);

app.put(
  "/api/me/photo",
  express.raw({
    type: ["image/jpeg", "image/png", "image/webp"],
    limit: "1mb",
  }),
  asyncRoute(async (req, res) => {
    const mimeType = req.headers["content-type"]
      ?.split(";", 1)[0]
      .toLowerCase();
    const image = req.body;
    const validSignature =
      Buffer.isBuffer(image) &&
      ((mimeType === "image/jpeg" &&
        image.length >= 3 &&
        image[0] === 0xff &&
        image[1] === 0xd8 &&
        image[2] === 0xff) ||
        (mimeType === "image/png" &&
          image.length >= 8 &&
          image
            .subarray(0, 8)
            .equals(
              Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            )) ||
        (mimeType === "image/webp" &&
          image.length >= 12 &&
          image.toString("ascii", 0, 4) === "RIFF" &&
          image.toString("ascii", 8, 12) === "WEBP"));
    if (!validSignature || !mimeType) {
      res
        .status(400)
        .json({ error: "Upload a valid JPEG, PNG, or WebP profile picture." });
      return;
    }

    const table = req.user!.role === "student" ? "students" : "staff";
    const [result] = await pool.execute<ResultSetHeader>(
      `UPDATE ${table} SET profile_photo = ?, profile_photo_mime = ? WHERE id = ?`,
      [image, mimeType, req.user!.id],
    );
    if (!result.affectedRows) {
      res.status(404).json({ error: "Your account could not be found." });
      return;
    }
    res.json({
      profilePhoto: `data:${mimeType};base64,${image.toString("base64")}`,
    });
  }),
);

app.delete(
  "/api/me/photo",
  asyncRoute(async (req, res) => {
    const table = req.user!.role === "student" ? "students" : "staff";
    const [result] = await pool.execute<ResultSetHeader>(
      `UPDATE ${table} SET profile_photo = NULL, profile_photo_mime = NULL WHERE id = ?`,
      [req.user!.id],
    );
    if (!result.affectedRows) {
      res.status(404).json({ error: "Your account could not be found." });
      return;
    }
    res.json({ profilePhoto: null });
  }),
);

app.post(
  "/api/student/tickets",
  allowRoles("student"),
  asyncRoute(async (req, res) => {
    const input = z
      .object({ transactionTypeId: z.coerce.number().int().positive() })
      .safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ error: "Choose an available service type." });
      return;
    }
    try {
      res.status(201).json({
        ticket: await createTicket(
          req.user!.id,
          input.data.transactionTypeId,
          io,
        ),
      });
    } catch (error) {
      const message = validationError(error);
      const conflict =
        message.includes("No service dates") || message.includes("unavailable");
      res.status(conflict ? 409 : 400).json({ error: message });
    }
  }),
);

app.get(
  "/api/student/tickets",
  allowRoles("student"),
  asyncRoute(async (req, res) => {
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT q.id, q.ticket_number, q.transaction_type_id, q.scheduled_date, q.status, q.created_at,
            q.served_at, q.completed_at, t.name AS transaction_name, c.name AS counter_name
     FROM queues q JOIN transaction_types t ON t.id = q.transaction_type_id
     LEFT JOIN counters c ON c.id = q.counter_id
     WHERE q.student_id = ? ORDER BY q.created_at DESC LIMIT 100`,
      [req.user!.id],
    );
    res.json({ tickets: rows });
  }),
);

app.patch(
  "/api/student/tickets/:id",
  allowRoles("student"),
  asyncRoute(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const input = z
      .object({ transactionTypeId: z.coerce.number().int().positive() })
      .safeParse(req.body);
    if (!id.success || !input.success) {
      res.status(400).json({ error: "Choose a valid ticket and service." });
      return;
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [tickets] = await connection.execute<RowDataPacket[]>(
        "SELECT status, transaction_type_id FROM queues WHERE id = ? AND student_id = ? FOR UPDATE",
        [id.data, req.user!.id],
      );
      if (!tickets.length) {
        await connection.rollback();
        res.status(404).json({ error: "Ticket not found." });
        return;
      }
      if (tickets[0].status !== "waiting") {
        await connection.rollback();
        res.status(409).json({ error: "Only unserved tickets can be edited." });
        return;
      }
      const [services] = await connection.execute<RowDataPacket[]>(
        "SELECT id FROM transaction_types WHERE id = ? AND is_active = 1",
        [input.data.transactionTypeId],
      );
      if (!services.length) {
        await connection.rollback();
        res.status(400).json({ error: "The selected service is unavailable." });
        return;
      }
      if (
        Number(tickets[0].transaction_type_id) !== input.data.transactionTypeId
      ) {
        await connection.execute(
          "UPDATE queues SET transaction_type_id = ? WHERE id = ?",
          [input.data.transactionTypeId, id.data],
        );
        await appendHistory(connection, id.data, null, "service_changed", {
          fromTransactionTypeId: Number(tickets[0].transaction_type_id),
          toTransactionTypeId: input.data.transactionTypeId,
        });
      }
      await connection.commit();
      io.emit("queue:updated", await getDisplayQueue());
      res.json({
        id: id.data,
        transactionTypeId: input.data.transactionTypeId,
      });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }),
);

app.delete(
  "/api/student/tickets/:id",
  allowRoles("student"),
  asyncRoute(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: "Choose a valid ticket." });
      return;
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [tickets] = await connection.execute<RowDataPacket[]>(
        "SELECT status FROM queues WHERE id = ? AND student_id = ? FOR UPDATE",
        [id.data, req.user!.id],
      );
      if (!tickets.length) {
        await connection.rollback();
        res.status(404).json({ error: "Ticket not found." });
        return;
      }
      if (tickets[0].status !== "waiting") {
        await connection.rollback();
        res
          .status(409)
          .json({ error: "Only unserved tickets can be cancelled." });
        return;
      }
      await connection.execute(
        "UPDATE queues SET status = 'cancelled' WHERE id = ?",
        [id.data],
      );
      await appendHistory(connection, id.data, null, "cancelled");
      await connection.commit();
      io.emit("queue:updated", await getDisplayQueue());
      res.json({ id: id.data, status: "cancelled" });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }),
);

app.get(
  "/api/student/queue-preview",
  allowRoles("student"),
  asyncRoute(async (req, res) => {
    res.json(await getStudentQueuePreview(req.user!.id));
  }),
);

const staffRoles = allowRoles("cashier", "admin");

app.put(
  "/api/live-highlights",
  staffRoles,
  asyncRoute(async (req, res) => {
    const input = z.object({ enabled: z.boolean() }).safeParse(req.body);
    if (!input.success) {
      res
        .status(400)
        .json({ error: "Choose whether live highlights are on or off." });
      return;
    }
    await pool.execute(
      "UPDATE app_settings SET setting_value = ? WHERE setting_key = ?",
      [input.data.enabled ? "1" : "0", "live_highlights_enabled"],
    );
    io.emit("live-highlights:updated", { enabled: input.data.enabled });
    res.json({ enabled: input.data.enabled });
  }),
);

app.get(
  "/api/operator/queue",
  staffRoles,
  asyncRoute(async (req, res) => {
    const input = z
      .string()
      .date()
      .safeParse(req.query.date ?? new Date().toISOString().slice(0, 10));
    if (!input.success) {
      res.status(400).json({ error: "Use a valid service date." });
      return;
    }
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT q.id, q.ticket_number, q.transaction_type_id, q.scheduled_date, q.status, q.created_at, q.served_at,
            q.completed_at, q.counter_id, c.name AS counter_name, t.name AS transaction_name,
            s.school_id, s.full_name AS student_name
     FROM queues q
     JOIN students s ON s.id = q.student_id
     JOIN transaction_types t ON t.id = q.transaction_type_id
     LEFT JOIN counters c ON c.id = q.counter_id
     WHERE q.scheduled_date = ? AND q.status != 'cancelled'
     ORDER BY FIELD(q.status, 'serving', 'waiting', 'transferred', 'completed'), q.created_at`,
      [input.data],
    );
    const [counters] = await pool.execute<RowDataPacket[]>(
      "SELECT id, name FROM counters WHERE is_active = 1 ORDER BY name",
    );
    const [assignments] = await pool.execute<RowDataPacket[]>(
      `SELECT a.counter_id, a.transaction_type_id
       FROM counter_transaction_types a
       JOIN counters c ON c.id = a.counter_id AND c.is_active = 1`,
    );
    const serviceIdsByCounter = new Map<number, number[]>();
    for (const assignment of assignments) {
      const counterId = Number(assignment.counter_id);
      const serviceIds = serviceIdsByCounter.get(counterId) ?? [];
      serviceIds.push(Number(assignment.transaction_type_id));
      serviceIdsByCounter.set(counterId, serviceIds);
    }
    res.json({
      queues: rows,
      counters: counters.map((counter) => ({
        ...counter,
        transaction_type_ids:
          serviceIdsByCounter.get(Number(counter.id)) ?? [],
      })),
    });
  }),
);

app.post(
  "/api/operator/action",
  staffRoles,
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        action: z.enum(["next", "recall", "complete", "transfer"]),
        queueId: z.coerce.number().int().positive().optional(),
        counterId: z.coerce.number().int().positive().optional(),
        scheduledDate: z.string().date().optional(),
      })
      .safeParse(req.body);
    if (!input.success) {
      res
        .status(400)
        .json({ error: "Choose a valid queue action and ticket." });
      return;
    }
    try {
      const result = await changeQueueStatus(
        io,
        req.user!.id,
        input.data.action,
        input.data.queueId,
        input.data.counterId,
        input.data.scheduledDate,
        req.user!.role === "admin",
      );
      res.json({ ticket: result });
    } catch (error) {
      res.status(409).json({ error: validationError(error) });
    }
  }),
);

app.patch(
  "/api/operator/tickets/:id/schedule",
  staffRoles,
  asyncRoute(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const input = z
      .object({ scheduledDate: z.string().date() })
      .safeParse(req.body);
    if (!id.success || !input.success) {
      res
        .status(400)
        .json({ error: "Provide a valid ticket and service date." });
      return;
    }
    const connection = await pool.getConnection();
    let notification:
      | { email: string; ticket: string; date: string }
      | undefined;
    try {
      await connection.beginTransaction();
      const weekday = new Date(`${input.data.scheduledDate}T12:00:00`).getDay();
      const [rules] = await connection.execute<RowDataPacket[]>(
        "SELECT max_students FROM daily_capacity_rules WHERE weekday = ? AND is_open = 1 FOR UPDATE",
        [weekday],
      );
      if (!rules.length)
        throw new Error("The selected service date is closed.");
      const [tickets] = await connection.execute<RowDataPacket[]>(
        `SELECT q.id, q.ticket_number, q.scheduled_date, q.status, s.email
       FROM queues q JOIN students s ON s.id = q.student_id WHERE q.id = ? FOR UPDATE`,
        [id.data],
      );
      if (!tickets.length) throw new Error("Ticket not found.");
      const ticket = tickets[0];
      if (ticket.scheduled_date === input.data.scheduledDate) {
        await connection.commit();
        res.json({ id: id.data, scheduledDate: input.data.scheduledDate });
        return;
      }
      if (input.data.scheduledDate < new Date().toISOString().slice(0, 10)) {
        throw new Error("Tickets cannot be scheduled for a past date.");
      }
      if (
        ticket.status === "serving" ||
        ticket.status === "completed" ||
        ticket.status === "cancelled"
      ) {
        throw new Error("Only waiting tickets can be rescheduled.");
      }
      const [counts] = await connection.execute<RowDataPacket[]>(
        `SELECT COUNT(*) AS total FROM queues
       WHERE scheduled_date = ? AND status != 'cancelled' AND id != ?`,
        [input.data.scheduledDate, id.data],
      );
      if (Number(counts[0].total) >= Number(rules[0].max_students)) {
        throw new Error("The selected service date has reached capacity.");
      }
      const ticketNumber = await nextTicketNumber(connection, weekday);
      await connection.execute(
        "UPDATE queues SET scheduled_date = ?, ticket_number = ? WHERE id = ?",
        [input.data.scheduledDate, ticketNumber, id.data],
      );
      await appendHistory(connection, id.data, req.user!.id, "rescheduled", {
        from: ticket.scheduled_date,
        to: input.data.scheduledDate,
      });
      notification = {
        email: ticket.email,
        ticket: ticketNumber,
        date: input.data.scheduledDate,
      };
      await connection.commit();
      io.emit("queue:updated", await getDisplayQueue());
      res.json({ id: id.data, scheduledDate: input.data.scheduledDate });
    } catch (error) {
      await connection.rollback();
      res.status(409).json({ error: validationError(error) });
    } finally {
      connection.release();
    }
    if (notification) {
      try {
        await notifyStudent(
          notification.email,
          notification.ticket,
          `Your ticket has been rescheduled for ${notification.date}.`,
        );
      } catch (error) {
        console.error(
          `Failed to email rescheduled ticket ${notification.ticket}:`,
          error,
        );
      }
    }
  }),
);

app.get(
  "/api/operator/history",
  staffRoles,
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        from: z.string().date(),
        to: z.string().date(),
      })
      .safeParse({ from: req.query.from, to: req.query.to });
    if (!input.success) {
      res.status(400).json({ error: "Choose a valid history date range." });
      return;
    }
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT q.id, q.ticket_number, q.scheduled_date, q.status, q.created_at, q.served_at,
            q.completed_at, s.school_id, s.full_name AS student_name, t.name AS transaction_name,
            c.name AS counter_name
     FROM queues q JOIN students s ON s.id = q.student_id
     JOIN transaction_types t ON t.id = q.transaction_type_id
     LEFT JOIN counters c ON c.id = q.counter_id
     WHERE q.scheduled_date BETWEEN ? AND ?
     ORDER BY q.scheduled_date DESC, q.created_at DESC LIMIT 1000`,
      [input.data.from, input.data.to],
    );
    res.json({ history: rows });
  }),
);

app.get(
  "/api/admin/overview",
  allowRoles("admin"),
  asyncRoute(async (_req, res) => {
    const analytics = await getTodayAnalytics();
    const [capacities] = await pool.execute<RowDataPacket[]>(
      `SELECT r.weekday, r.max_students, r.is_open,
            COALESCE(q.total, 0) AS booked
     FROM daily_capacity_rules r
     LEFT JOIN (
       SELECT DAYOFWEEK(scheduled_date) - 1 AS weekday, COUNT(*) AS total
       FROM queues WHERE scheduled_date >= CURRENT_DATE() AND status != 'cancelled'
       GROUP BY DAYOFWEEK(scheduled_date) - 1
     ) q ON q.weekday = r.weekday
     ORDER BY r.weekday`,
    );
    const [counters] = await pool.execute<RowDataPacket[]>(
      "SELECT id, name, is_active FROM counters ORDER BY name",
    );
    const [counterServices] = await pool.execute<RowDataPacket[]>(
      "SELECT counter_id, transaction_type_id FROM counter_transaction_types ORDER BY counter_id, transaction_type_id",
    );
    const serviceIdsByCounter = new Map<number, number[]>();
    for (const assignment of counterServices) {
      const counterId = Number(assignment.counter_id);
      const serviceIds = serviceIdsByCounter.get(counterId) ?? [];
      serviceIds.push(Number(assignment.transaction_type_id));
      serviceIdsByCounter.set(counterId, serviceIds);
    }
    const countersWithServices = counters.map((counter) => ({
      ...counter,
      transaction_type_ids: serviceIdsByCounter.get(Number(counter.id)) ?? [],
    }));
    const [types] = await pool.execute<RowDataPacket[]>(
      "SELECT id, name, description, is_active FROM transaction_types ORDER BY name",
    );
    const [staff] = await pool.execute<RowDataPacket[]>(
      "SELECT id, username, display_name, email, role, is_active FROM staff ORDER BY display_name",
    );
    res.json({
      analytics,
      capacities,
      counters: countersWithServices,
      transactionTypes: types,
      staff,
    });
  }),
);

app.get(
  "/api/admin/service-calendar",
  allowRoles("admin"),
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        from: z.string().date(),
        to: z.string().date(),
      })
      .safeParse({ from: req.query.from, to: req.query.to });
    if (!input.success || input.data.from > input.data.to) {
      res
        .status(400)
        .json({ error: "Choose a valid service calendar date range." });
      return;
    }
    const span =
      (Date.parse(`${input.data.to}T00:00:00Z`) -
        Date.parse(`${input.data.from}T00:00:00Z`)) /
      86400000;
    if (span > 41) {
      res
        .status(400)
        .json({ error: "Service calendar ranges cannot exceed 42 days." });
      return;
    }
    const [bookings] = await pool.execute<RowDataPacket[]>(
      `SELECT DATE_FORMAT(scheduled_date, '%Y-%m-%d') AS scheduled_date, COUNT(*) AS booked
     FROM queues
     WHERE scheduled_date BETWEEN ? AND ? AND status != 'cancelled'
     GROUP BY scheduled_date`,
      [input.data.from, input.data.to],
    );
    res.json({ bookings });
  }),
);

app.put(
  "/api/admin/capacity/:weekday",
  allowRoles("admin"),
  asyncRoute(async (req, res) => {
    const weekday = z.coerce
      .number()
      .int()
      .min(0)
      .max(6)
      .safeParse(req.params.weekday);
    const input = z
      .object({
        maxStudents: z.coerce.number().int().min(0).max(10000),
        isOpen: z.boolean(),
      })
      .safeParse(req.body);
    if (!weekday.success || !input.success) {
      res
        .status(400)
        .json({
          error:
            "Provide a weekday, non-negative capacity, and open/closed setting.",
        });
      return;
    }
    await pool.execute(
      `INSERT INTO daily_capacity_rules (weekday, max_students, is_open) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE max_students = VALUES(max_students), is_open = VALUES(is_open)`,
      [weekday.data, input.data.maxStudents, input.data.isOpen],
    );
    io.emit("settings:updated", { type: "capacity", weekday: weekday.data });
    res.json({ weekday: weekday.data, ...input.data });
  }),
);

app.post(
  "/api/admin/staff",
  allowRoles("admin"),
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        username: z.string().trim().min(2).max(60),
        displayName: z.string().trim().min(2).max(160),
        email: z.string().email().optional(),
        password: z.string().min(12).max(200),
        role: z.enum(["cashier", "admin"]),
      })
      .safeParse(req.body);
    if (!input.success) {
      res
        .status(400)
        .json({
          error:
            "Enter a username, name, role, and password of at least 12 characters.",
        });
      return;
    }
    try {
      const [result] = await pool.execute<ResultSetHeader>(
        "INSERT INTO staff (username, display_name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)",
        [
          input.data.username,
          input.data.displayName,
          input.data.email ?? null,
          await hashPassword(input.data.password),
          input.data.role,
        ],
      );
      res.status(201).json({ id: result.insertId });
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "ER_DUP_ENTRY"
      ) {
        res.status(409).json({ error: "That username is already in use." });
        return;
      }
      throw error;
    }
  }),
);

app.put(
  "/api/admin/staff/:id",
  allowRoles("admin"),
  asyncRoute(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const input = z
      .object({
        username: z.string().trim().min(2).max(60),
        displayName: z.string().trim().min(2).max(160),
        email: z.union([z.string().trim().email(), z.literal("")]).optional(),
        role: z.enum(["cashier", "admin"]),
        password: z.string().min(12).max(200).optional().or(z.literal("")),
      })
      .safeParse(req.body);
    if (!id.success || !input.success) {
      res
        .status(400)
        .json({
          error:
            "Enter a valid username, name, email, role, and optional password of at least 12 characters.",
        });
      return;
    }
    if (input.data.role === "cashier") {
      const [target] = await pool.execute<RowDataPacket[]>(
        "SELECT role, is_active FROM staff WHERE id = ?",
        [id.data],
      );
      if (target[0]?.role === "admin" && target[0].is_active) {
        const [admins] = await pool.execute<RowDataPacket[]>(
          "SELECT COUNT(*) AS total FROM staff WHERE role = ? AND is_active = 1",
          ["admin"],
        );
        if (Number(admins[0].total) <= 1) {
          res
            .status(409)
            .json({
              error:
                "The last active administrator cannot be changed to cashier.",
            });
          return;
        }
      }
    }
    try {
      const passwordHash = input.data.password
        ? await hashPassword(input.data.password)
        : null;
      const [result] = await pool.execute<ResultSetHeader>(
        `UPDATE staff SET username = ?, display_name = ?, email = ?, role = ?,
       password_hash = COALESCE(?, password_hash) WHERE id = ?`,
        [
          input.data.username,
          input.data.displayName,
          input.data.email || null,
          input.data.role,
          passwordHash,
          id.data,
        ],
      );
      if (!result.affectedRows) {
        res.status(404).json({ error: "Staff account not found." });
        return;
      }
      res.json({ id: id.data });
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "ER_DUP_ENTRY"
      ) {
        res.status(409).json({ error: "That username is already in use." });
        return;
      }
      throw error;
    }
  }),
);

app.delete(
  "/api/admin/staff/:id",
  allowRoles("admin"),
  asyncRoute(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: "Provide a valid staff account." });
      return;
    }
    if (id.data === req.user!.id) {
      res.status(409).json({ error: "You cannot delete your own account." });
      return;
    }
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [targets] = await connection.execute<RowDataPacket[]>(
        "SELECT role, is_active FROM staff WHERE id = ? FOR UPDATE",
        [id.data],
      );
      if (!targets.length) {
        await connection.rollback();
        res.status(404).json({ error: "Staff account not found." });
        return;
      }
      if (targets[0].role === "admin" && targets[0].is_active) {
        const [admins] = await connection.execute<RowDataPacket[]>(
          "SELECT COUNT(*) AS total FROM staff WHERE role = ? AND is_active = 1 FOR UPDATE",
          ["admin"],
        );
        if (Number(admins[0].total) <= 1) {
          await connection.rollback();
          res
            .status(409)
            .json({
              error: "The last active administrator cannot be deleted.",
            });
          return;
        }
      }
      await connection.execute(
        "UPDATE queue_history_logs SET staff_id = NULL WHERE staff_id = ?",
        [id.data],
      );
      await connection.execute("DELETE FROM staff WHERE id = ?", [id.data]);
      await connection.commit();
      res.json({ id: id.data });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }),
);

app.get(
  "/api/admin/students",
  allowRoles("admin"),
  asyncRoute(async (_req, res) => {
    const [students] = await pool.execute<RowDataPacket[]>(
      `SELECT id, school_id, full_name, email, is_active, created_at
     FROM students
     ORDER BY created_at DESC, id DESC`,
    );
    res.json({ students });
  }),
);

app.put(
  "/api/admin/students/:id",
  allowRoles("admin"),
  asyncRoute(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const input = z
      .object({
        schoolId: z.string().trim().min(1).max(40),
        fullName: z.string().trim().min(2).max(160),
        email: z.string().trim().email().max(254),
      })
      .safeParse(req.body);
    if (!id.success || !input.success) {
      res
        .status(400)
        .json({ error: "Enter a valid student name, school ID, and email." });
      return;
    }
    try {
      const [result] = await pool.execute<ResultSetHeader>(
        "UPDATE students SET school_id = ?, full_name = ?, email = ? WHERE id = ?",
        [input.data.schoolId, input.data.fullName, input.data.email, id.data],
      );
      if (!result.affectedRows) {
        res.status(404).json({ error: "Student account not found." });
        return;
      }
      res.json({ id: id.data });
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "ER_DUP_ENTRY"
      ) {
        res
          .status(409)
          .json({ error: "That school ID is already registered." });
        return;
      }
      throw error;
    }
  }),
);

app.delete(
  "/api/admin/students",
  allowRoles("admin"),
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        ids: z.array(z.coerce.number().int().positive()).min(1).max(200),
      })
      .safeParse(req.body);
    if (
      !input.success ||
      new Set(input.data.ids).size !== input.data.ids.length
    ) {
      res
        .status(400)
        .json({ error: "Select one or more valid student accounts." });
      return;
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const placeholders = input.data.ids.map(() => "?").join(", ");
      const [students] = await connection.execute<RowDataPacket[]>(
        `SELECT id, full_name FROM students WHERE id IN (${placeholders}) FOR UPDATE`,
        input.data.ids,
      );
      if (students.length !== input.data.ids.length) {
        await connection.rollback();
        res
          .status(404)
          .json({
            error: "One or more selected student accounts could not be found.",
          });
        return;
      }

      const [studentsWithHistory] = await connection.execute<RowDataPacket[]>(
        `SELECT DISTINCT student_id FROM queues WHERE student_id IN (${placeholders})`,
        input.data.ids,
      );
      if (studentsWithHistory.length) {
        const blockedIds = new Set(
          studentsWithHistory.map((student) => Number(student.student_id)),
        );
        const blockedNames = students
          .filter((student) => blockedIds.has(Number(student.id)))
          .map((student) => String(student.full_name));
        await connection.rollback();
        res.status(409).json({
          error: `${blockedNames.join(", ")} ${blockedNames.length === 1 ? "has" : "have"} queue history and cannot be deleted. No accounts were deleted.`,
        });
        return;
      }

      await connection.execute(
        `DELETE FROM students WHERE id IN (${placeholders})`,
        input.data.ids,
      );
      await connection.commit();
      res.json({ ids: input.data.ids });
    } catch (error) {
      await connection.rollback();
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "ER_ROW_IS_REFERENCED_2"
      ) {
        res
          .status(409)
          .json({
            error:
              "A selected student has queue history and cannot be deleted. No accounts were deleted.",
          });
        return;
      }
      throw error;
    } finally {
      connection.release();
    }
  }),
);

app.delete(
  "/api/admin/students/:id",
  allowRoles("admin"),
  asyncRoute(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: "Provide a valid student account." });
      return;
    }
    const [students] = await pool.execute<RowDataPacket[]>(
      "SELECT id FROM students WHERE id = ?",
      [id.data],
    );
    if (!students.length) {
      res.status(404).json({ error: "Student account not found." });
      return;
    }
    const [queues] = await pool.execute<RowDataPacket[]>(
      "SELECT COUNT(*) AS total FROM queues WHERE student_id = ?",
      [id.data],
    );
    if (Number(queues[0].total) > 0) {
      res
        .status(409)
        .json({
          error:
            "This student has queue records and cannot be deleted without removing ticket history.",
        });
      return;
    }
    try {
      await pool.execute("DELETE FROM students WHERE id = ?", [id.data]);
      res.json({ id: id.data });
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "ER_ROW_IS_REFERENCED_2"
      ) {
        res
          .status(409)
          .json({
            error:
              "This student has queue records and cannot be deleted without removing ticket history.",
          });
        return;
      }
      throw error;
    }
  }),
);

app.patch(
  "/api/admin/students/status",
  allowRoles("admin"),
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        ids: z.array(z.coerce.number().int().positive()).min(1).max(200),
        isActive: z.boolean(),
      })
      .safeParse(req.body);
    if (
      !input.success ||
      new Set(input.data.ids).size !== input.data.ids.length
    ) {
      res
        .status(400)
        .json({ error: "Select one or more valid student accounts." });
      return;
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const placeholders = input.data.ids.map(() => "?").join(", ");
      const [students] = await connection.execute<RowDataPacket[]>(
        `SELECT id FROM students WHERE id IN (${placeholders}) FOR UPDATE`,
        input.data.ids,
      );
      if (students.length !== input.data.ids.length) {
        await connection.rollback();
        res
          .status(404)
          .json({
            error: "One or more selected student accounts could not be found.",
          });
        return;
      }

      await connection.execute(
        `UPDATE students SET is_active = ? WHERE id IN (${placeholders})`,
        [input.data.isActive, ...input.data.ids],
      );
      await connection.commit();
      res.json({ ids: input.data.ids, isActive: input.data.isActive });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }),
);

app.post(
  "/api/admin/students",
  allowRoles("admin"),
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        schoolId: z.string().trim().min(1).max(40),
        fullName: z.string().trim().min(2).max(160),
        email: z.string().email(),
        password: z.string().min(12).max(200),
      })
      .safeParse(req.body);
    if (!input.success) {
      res
        .status(400)
        .json({
          error:
            "Enter a school ID, student name, valid email, and password of at least 12 characters.",
        });
      return;
    }
    try {
      const [result] = await pool.execute<ResultSetHeader>(
        "INSERT INTO students (school_id, full_name, email, password_hash) VALUES (?, ?, ?, ?)",
        [
          input.data.schoolId,
          input.data.fullName,
          input.data.email,
          await hashPassword(input.data.password),
        ],
      );
      res.status(201).json({ id: result.insertId });
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "ER_DUP_ENTRY"
      ) {
        res
          .status(409)
          .json({ error: "That school ID is already registered." });
        return;
      }
      throw error;
    }
  }),
);

app.post(
  "/api/admin/counters",
  allowRoles("admin"),
  asyncRoute(async (req, res) => {
    const input = z
      .object({ name: z.string().trim().min(1).max(80) })
      .safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ error: "Enter a counter name." });
      return;
    }
    const [result] = await pool.execute<ResultSetHeader>(
      "INSERT INTO counters (name) VALUES (?)",
      [input.data.name],
    );
    res.status(201).json({ id: result.insertId });
  }),
);

app.put(
  "/api/admin/counters/:id",
  allowRoles("admin"),
  asyncRoute(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const input = z
      .object({ name: z.string().trim().min(1).max(80) })
      .safeParse(req.body);
    if (!id.success || !input.success) {
      res.status(400).json({ error: "Enter a valid counter name." });
      return;
    }
    try {
      const [result] = await pool.execute<ResultSetHeader>(
        "UPDATE counters SET name = ? WHERE id = ?",
        [input.data.name, id.data],
      );
      if (!result.affectedRows) {
        res.status(404).json({ error: "Counter not found." });
        return;
      }
      res.json({ id: id.data });
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "ER_DUP_ENTRY"
      ) {
        res.status(409).json({ error: "That counter name is already in use." });
        return;
      }
      throw error;
    }
  }),
);

app.put(
  "/api/admin/counters/:id/services",
  allowRoles("admin"),
  asyncRoute(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const input = z
      .object({
        transactionTypeIds: z.array(z.number().int().positive()).max(100),
      })
      .safeParse(req.body);
    if (!id.success || !input.success) {
      res.status(400).json({ error: "Choose valid services for this window." });
      return;
    }
    if (
      new Set(input.data.transactionTypeIds).size !==
      input.data.transactionTypeIds.length
    ) {
      res
        .status(400)
        .json({ error: "Each service can only be assigned once." });
      return;
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [counters] = await connection.execute<RowDataPacket[]>(
        "SELECT id FROM counters WHERE id = ? FOR UPDATE",
        [id.data],
      );
      if (!counters.length) {
        await connection.rollback();
        res.status(404).json({ error: "Window not found." });
        return;
      }

      const transactionTypeIds = input.data.transactionTypeIds;
      if (transactionTypeIds.length) {
        const placeholders = transactionTypeIds.map(() => "?").join(", ");
        const [types] = await connection.execute<RowDataPacket[]>(
          `SELECT id FROM transaction_types WHERE id IN (${placeholders})`,
          transactionTypeIds,
        );
        if (types.length !== transactionTypeIds.length) {
          await connection.rollback();
          res
            .status(400)
            .json({ error: "One or more selected services no longer exist." });
          return;
        }
      }

      await connection.execute(
        "DELETE FROM counter_transaction_types WHERE counter_id = ?",
        [id.data],
      );
      for (const transactionTypeId of transactionTypeIds) {
        await connection.execute(
          "INSERT INTO counter_transaction_types (counter_id, transaction_type_id) VALUES (?, ?)",
          [id.data, transactionTypeId],
        );
      }
      await connection.commit();
      io.emit("counter:services:updated", { counterId: id.data });
      res.json({ transactionTypeIds });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }),
);

app.delete(
  "/api/admin/counters/:id",
  allowRoles("admin"),
  asyncRoute(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: "Provide a valid counter." });
      return;
    }
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [targets] = await connection.execute<RowDataPacket[]>(
        "SELECT id FROM counters WHERE id = ? FOR UPDATE",
        [id.data],
      );
      if (!targets.length) {
        await connection.rollback();
        res.status(404).json({ error: "Counter not found." });
        return;
      }
      await connection.execute(
        "UPDATE queues SET counter_id = NULL WHERE counter_id = ?",
        [id.data],
      );
      await connection.execute("DELETE FROM counters WHERE id = ?", [id.data]);
      await connection.commit();
      res.json({ id: id.data });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }),
);

app.post(
  "/api/admin/transaction-types",
  allowRoles("admin"),
  asyncRoute(async (req, res) => {
    const input = z
      .object({
        name: z.string().trim().min(1).max(100),
        description: z.string().trim().max(255).optional(),
      })
      .safeParse(req.body);
    if (!input.success) {
      res
        .status(400)
        .json({ error: "Enter a valid service name and description." });
      return;
    }
    const [result] = await pool.execute<ResultSetHeader>(
      "INSERT INTO transaction_types (name, description) VALUES (?, ?)",
      [input.data.name, input.data.description ?? null],
    );
    res.status(201).json({ id: result.insertId });
  }),
);

app.put(
  "/api/admin/transaction-types/:id",
  allowRoles("admin"),
  asyncRoute(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const input = z
      .object({
        name: z.string().trim().min(1).max(100),
        description: z.string().trim().max(255).optional(),
      })
      .safeParse(req.body);
    if (!id.success || !input.success) {
      res
        .status(400)
        .json({ error: "Enter a valid service name and description." });
      return;
    }
    try {
      const [result] = await pool.execute<ResultSetHeader>(
        "UPDATE transaction_types SET name = ?, description = ? WHERE id = ?",
        [input.data.name, input.data.description ?? null, id.data],
      );
      if (!result.affectedRows) {
        res.status(404).json({ error: "Service not found." });
        return;
      }
      res.json({ id: id.data });
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "ER_DUP_ENTRY"
      ) {
        res.status(409).json({ error: "That service name is already in use." });
        return;
      }
      throw error;
    }
  }),
);

app.delete(
  "/api/admin/transaction-types/:id",
  allowRoles("admin"),
  asyncRoute(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: "Provide a valid service." });
      return;
    }
    const [references] = await pool.execute<RowDataPacket[]>(
      "SELECT COUNT(*) AS total FROM queues WHERE transaction_type_id = ?",
      [id.data],
    );
    if (Number(references[0].total) > 0) {
      res
        .status(409)
        .json({
          error:
            "This service has tickets attached. Deactivate it instead to preserve ticket history.",
        });
      return;
    }
    try {
      const [result] = await pool.execute<ResultSetHeader>(
        "DELETE FROM transaction_types WHERE id = ?",
        [id.data],
      );
      if (!result.affectedRows) {
        res.status(404).json({ error: "Service not found." });
        return;
      }
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "ER_ROW_IS_REFERENCED_2"
      ) {
        res
          .status(409)
          .json({
            error:
              "This service has tickets attached. Deactivate it instead to preserve ticket history.",
          });
        return;
      }
      throw error;
    }
    res.json({ id: id.data });
  }),
);

app.delete(
  "/api/operator/tickets/:id",
  staffRoles,
  asyncRoute(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: "Provide a valid ticket." });
      return;
    }
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [tickets] = await connection.execute<RowDataPacket[]>(
        "SELECT id FROM queues WHERE id = ? FOR UPDATE",
        [id.data],
      );
      if (!tickets.length) {
        await connection.rollback();
        res.status(404).json({ error: "Ticket not found." });
        return;
      }
      await connection.execute(
        "DELETE FROM queue_history_logs WHERE queue_id = ?",
        [id.data],
      );
      await connection.execute("DELETE FROM queues WHERE id = ?", [id.data]);
      await connection.commit();
      io.emit("queue:updated", await getDisplayQueue());
      res.json({ id: id.data });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }),
);

app.patch(
  "/api/admin/:resource/:id/status",
  allowRoles("admin"),
  asyncRoute(async (req, res) => {
    const resource = z
      .enum(["staff", "students", "counters", "transaction-types"])
      .safeParse(req.params.resource);
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const input = z.object({ isActive: z.boolean() }).safeParse(req.body);
    if (!resource.success || !id.success || !input.success) {
      res
        .status(400)
        .json({ error: "Provide a valid account/service and active status." });
      return;
    }
    const table = {
      staff: "staff",
      students: "students",
      counters: "counters",
      "transaction-types": "transaction_types",
    }[resource.data];
    if (resource.data === "staff" && !input.data.isActive) {
      if (id.data === req.user!.id) {
        res
          .status(409)
          .json({ error: "You cannot deactivate your own account." });
        return;
      }
      const [admins] = await pool.execute<RowDataPacket[]>(
        "SELECT COUNT(*) AS total FROM staff WHERE role = ? AND is_active = 1",
        ["admin"],
      );
      const [target] = await pool.execute<RowDataPacket[]>(
        "SELECT role FROM staff WHERE id = ?",
        [id.data],
      );
      if (target[0]?.role === "admin" && Number(admins[0].total) <= 1) {
        res
          .status(409)
          .json({
            error: "The last active administrator cannot be deactivated.",
          });
        return;
      }
    }
    const [result] = await pool.execute<ResultSetHeader>(
      `UPDATE ${table} SET is_active = ? WHERE id = ?`,
      [input.data.isActive, id.data],
    );
    if (!result.affectedRows) {
      res.status(404).json({ error: "The selected item was not found." });
      return;
    }
    res.json({ id: id.data, isActive: input.data.isActive });
  }),
);

app.use(
  (
    error: unknown,
    _req: express.Request,
    res: Response,
    _next: NextFunction,
  ) => {
    console.error("Unhandled API error:", error);
    res.status(500).json({ error: "An unexpected server error occurred." });
  },
);

async function startServer() {
  await pool.execute(
    `CREATE TABLE IF NOT EXISTS app_settings (
      setting_key VARCHAR(64) NOT NULL PRIMARY KEY,
      setting_value VARCHAR(255) NOT NULL
    )`,
  );
  await pool.execute(
    "INSERT IGNORE INTO app_settings (setting_key, setting_value) VALUES (?, ?)",
    ["live_highlights_enabled", "0"],
  );
  httpServer.listen(config.PORT, () => {
    console.log(`Campus Finance Queue API listening on port ${config.PORT}`);
  });
}

void startServer().catch((error: unknown) => {
  console.error("Campus Finance Queue API could not start:", error);
  process.exitCode = 1;
  void pool.end();
});
