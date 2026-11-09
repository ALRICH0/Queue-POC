import type { Server } from "socket.io";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import type { PoolConnection } from "mysql2/promise";
import { pool } from "./db.js";
import { notifyStudent } from "./email.js";
import { nextTicketNumber } from "./ticket-number.js";

function dateString(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

async function findNextAvailableDate(
  connection: PoolConnection,
): Promise<Date | undefined> {
  for (let offset = 0; offset < 90; offset += 1) {
    const candidate = new Date();
    candidate.setHours(12, 0, 0, 0);
    candidate.setDate(candidate.getDate() + offset);
    const [rules] = await connection.execute<RowDataPacket[]>(
      "SELECT max_students FROM daily_capacity_rules WHERE weekday = ? AND is_open = 1 FOR UPDATE",
      [candidate.getDay()],
    );
    if (!rules.length) continue;
    const [counts] = await connection.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM queues
       WHERE scheduled_date = ? AND status != 'cancelled'`,
      [dateString(candidate)],
    );
    if (Number(counts[0].total) < Number(rules[0].max_students))
      return candidate;
  }
}

export async function appendHistory(
  connection: PoolConnection,
  queueId: number,
  staffId: number | null,
  action: string,
  details: object = {},
) {
  await connection.execute(
    "INSERT INTO queue_history_logs (queue_id, staff_id, action, details) VALUES (?, ?, ?, ?)",
    [queueId, staffId, action, JSON.stringify(details)],
  );
}

async function emitQueue(io: Server) {
  io.emit("queue:updated", await getDisplayQueue());
}

export async function notifyAndEmit(
  io: Server,
  details: { email: string; ticket: string; message: string },
) {
  await emitQueue(io);
  try {
    await notifyStudent(details.email, details.ticket, details.message);
  } catch (error) {
    console.error(`Failed to email queue update for ${details.ticket}:`, error);
  }
}

export async function createTicket(
  studentId: number,
  transactionTypeId: number,
  io: Server,
) {
  const connection = await pool.getConnection();
  let ticketId: number | undefined;
  let email = "";
  let ticketNumber = "";
  let scheduledDate = "";
  try {
    await connection.beginTransaction();
    const [types] = await connection.execute<RowDataPacket[]>(
      "SELECT id FROM transaction_types WHERE id = ? AND is_active = 1",
      [transactionTypeId],
    );
    if (!types.length) throw new Error("The selected service is unavailable.");

    const [studentRows] = await connection.execute<RowDataPacket[]>(
      "SELECT email FROM students WHERE id = ? AND is_active = 1",
      [studentId],
    );
    if (!studentRows.length) throw new Error("Student account not found.");
    email = studentRows[0].email;

    const selectedDate = await findNextAvailableDate(connection);
    if (!selectedDate)
      throw new Error("No service dates with available capacity were found.");

    scheduledDate = dateString(selectedDate);
    ticketNumber = await nextTicketNumber(connection, selectedDate.getDay());
    const [insert] = await connection.execute<ResultSetHeader>(
      `INSERT INTO queues (ticket_number, student_id, transaction_type_id, scheduled_date)
       VALUES (?, ?, ?, ?)`,
      [ticketNumber, studentId, transactionTypeId, scheduledDate],
    );
    ticketId = insert.insertId;
    await appendHistory(connection, ticketId, null, "created", {
      scheduledDate,
      ticketNumber,
    });
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  if (!ticketId) throw new Error("Ticket could not be created.");
  await notifyAndEmit(io, {
    email,
    ticket: ticketNumber,
    message: `Your ticket is confirmed for ${scheduledDate}.`,
  });
  return { id: ticketId, ticketNumber, scheduledDate, status: "waiting" };
}

export async function getStudentQueuePreview(studentId: number) {
  const connection = await pool.getConnection();
  try {
    const [tickets] = await connection.execute<
      (RowDataPacket & {
        id: number;
        ticket_number: string;
        scheduled_date: string;
        status: string;
        created_at: Date;
        transaction_name: string;
        counter_name: string | null;
      })[]
    >(
      `SELECT q.id, q.ticket_number, DATE_FORMAT(q.scheduled_date, '%Y-%m-%d') AS scheduled_date,
              q.status, q.created_at, t.name AS transaction_name, c.name AS counter_name
       FROM queues q
       JOIN transaction_types t ON t.id = q.transaction_type_id
       LEFT JOIN counters c ON c.id = q.counter_id
       WHERE q.student_id = ? AND q.scheduled_date >= CURRENT_DATE()
         AND q.status IN ('waiting', 'serving')
       ORDER BY q.scheduled_date ASC, FIELD(q.status, 'serving', 'waiting'), q.created_at ASC, q.id ASC
       LIMIT 1`,
      [studentId],
    );

    if (tickets.length) {
      const ticket = tickets[0];
      const [ahead] = await connection.execute<RowDataPacket[]>(
        `SELECT COUNT(*) AS total
         FROM queues
         WHERE scheduled_date = ? AND status IN ('waiting', 'serving')
           AND (status = 'serving' OR (status = 'waiting' AND (created_at < ? OR (created_at = ? AND id < ?))))`,
        [
          ticket.scheduled_date,
          ticket.created_at,
          ticket.created_at,
          ticket.id,
        ],
      );
      const [queue] = await connection.execute<RowDataPacket[]>(
        `SELECT COUNT(*) AS total FROM queues
         WHERE scheduled_date = ? AND status IN ('waiting', 'serving')`,
        [ticket.scheduled_date],
      );
      return {
        ticketNumber: ticket.ticket_number,
        scheduledDate: ticket.scheduled_date,
        status: ticket.status,
        transactionName: ticket.transaction_name,
        counterName: ticket.counter_name,
        isIssued: true,
        position:
          ticket.status === "serving" ? null : Number(ahead[0].total) + 1,
        total: Number(queue[0].total),
      };
    }

    const nextDate = await findNextAvailableDate(connection);
    if (!nextDate) {
      return {
        ticketNumber: null,
        scheduledDate: null,
        status: null,
        transactionName: null,
        counterName: null,
        isIssued: false,
        position: null,
        total: null,
      };
    }
    const [queue] = await connection.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM queues
       WHERE scheduled_date = ? AND status IN ('waiting', 'serving')`,
      [dateString(nextDate)],
    );
    const position = Number(queue[0].total) + 1;
    return {
      ticketNumber: await nextTicketNumber(connection, nextDate.getDay()),
      scheduledDate: dateString(nextDate),
      status: null,
      transactionName: null,
      counterName: null,
      isIssued: false,
      position,
      total: position,
    };
  } finally {
    connection.release();
  }
}

export async function changeQueueStatus(
  io: Server,
  staffId: number,
  action: "next" | "recall" | "complete" | "transfer",
  queueId: number | undefined,
  counterId: number | undefined,
  scheduledDate?: string,
  isAdmin = false,
) {
  const connection = await pool.getConnection();
  let notify: { email: string; ticket: string; message: string } | undefined;
  let result: Record<string, unknown> = {};
  let recalledTicketId: number | undefined;
  try {
    await connection.beginTransaction();
    let selectedId = queueId;
    if (action === "next") {
      if (counterId === undefined) throw new Error("Select a counter first.");
      const [current] = await connection.execute<RowDataPacket[]>(
        `SELECT id FROM queues WHERE counter_id = ? AND status = 'serving' FOR UPDATE`,
        [counterId],
      );
      if (current.length)
        throw new Error(
          "Complete or transfer the current ticket before calling the next student.",
        );
      const targetDate = scheduledDate ?? dateString(new Date());
      let serviceFilter = "";
      const ticketParams: (number | string)[] = [targetDate];
      if (!isAdmin) {
        const [serviceRows] = await connection.execute<RowDataPacket[]>(
          "SELECT transaction_type_id FROM counter_transaction_types WHERE counter_id = ?",
          [counterId],
        );
        const transactionTypeIds = serviceRows.map((row) =>
          Number(row.transaction_type_id),
        );
        if (!transactionTypeIds.length)
          throw new Error("No services are assigned to this window.");
        serviceFilter = `AND transaction_type_id IN (${transactionTypeIds.map(() => "?").join(", ")})`;
        ticketParams.push(...transactionTypeIds);
      }
      if (isAdmin && queueId !== undefined) {
        serviceFilter += " AND id = ?";
        ticketParams.push(queueId);
      }
      const [waiting] = await connection.execute<RowDataPacket[]>(
        `SELECT id FROM queues
         WHERE scheduled_date = ? AND status = 'waiting'
           ${serviceFilter}
         ORDER BY created_at, id LIMIT 1 FOR UPDATE`,
        ticketParams,
      );
      if (!waiting.length)
        throw new Error(
          isAdmin && queueId !== undefined
            ? "The selected ticket is no longer waiting."
            : isAdmin
              ? "There are no waiting tickets for this date."
              : "There are no waiting tickets assigned to this window.",
        );
      selectedId = waiting[0].id;
    }
    if (!selectedId) throw new Error("Select a ticket first.");
    if (action === "recall") recalledTicketId = Number(selectedId);

    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT q.id, q.ticket_number, q.status, q.scheduled_date, q.counter_id,
              s.email, s.full_name, t.name AS transaction_name
       FROM queues q
       JOIN students s ON s.id = q.student_id
       JOIN transaction_types t ON t.id = q.transaction_type_id
       WHERE q.id = ? FOR UPDATE`,
      [selectedId],
    );
    if (!rows.length) throw new Error("Ticket not found.");
    const ticket = rows[0];

    if (action === "next") {
      if (counterId === undefined) throw new Error("Select a counter first.");
      await connection.execute(
        `UPDATE queues SET status = 'serving', counter_id = ?, served_at = COALESCE(served_at, CURRENT_TIMESTAMP)
         WHERE id = ?`,
        [counterId, selectedId],
      );
    } else if (action === "recall") {
      if (ticket.status !== "serving")
        throw new Error("Only a serving ticket can be recalled.");
    } else if (action === "complete") {
      if (ticket.status !== "serving")
        throw new Error("Only a serving ticket can be completed.");
      await connection.execute(
        `UPDATE queues SET status = 'completed', completed_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [selectedId],
      );
    } else {
      if (ticket.status !== "serving")
        throw new Error("Only a serving ticket can be transferred.");
      await connection.execute(
        `UPDATE queues SET status = 'waiting', counter_id = NULL WHERE id = ?`,
        [selectedId],
      );
    }
    await appendHistory(connection, Number(selectedId), staffId, action, {
      counterId: counterId ?? null,
    });
    await connection.commit();
    result = {
      ...ticket,
      status:
        action === "next" || action === "recall"
          ? "serving"
          : action === "complete"
            ? "completed"
            : "waiting",
    };
    notify = {
      email: ticket.email,
      ticket: ticket.ticket_number,
      message:
        action === "complete"
          ? "Your finance office transaction is complete."
          : action === "transfer"
            ? "Your ticket is back in the waiting queue."
            : action === "next" || action === "recall"
              ? "Your ticket is now being served."
              : "",
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  if (recalledTicketId !== undefined)
    io.emit("ticket:recalled", { ticketId: recalledTicketId });
  if (notify?.message) await notifyAndEmit(io, notify);
  else await emitQueue(io);
  return result;
}

export async function getDisplayQueue() {
  const today = dateString(new Date());
  const [[counterRows], [rows]] = await Promise.all([
    pool.execute<(RowDataPacket & { total: number | string })[]>(
      "SELECT COUNT(*) AS total FROM counters WHERE is_active = 1",
    ),
    pool.execute<RowDataPacket[]>(
      `SELECT q.id, q.ticket_number, q.status, q.scheduled_date, q.served_at,
            q.counter_id, c.name AS counter_name, c.is_active AS counter_is_active,
            t.name AS transaction_name
     FROM queues q
     JOIN transaction_types t ON t.id = q.transaction_type_id
     LEFT JOIN counters c ON c.id = q.counter_id
     WHERE q.scheduled_date = ? AND q.status IN ('waiting', 'serving')
     ORDER BY (q.status = 'serving') DESC, q.served_at ASC, q.created_at ASC, q.id ASC`,
      [today],
    ),
  ]);
  const activeCounterCount = Number(counterRows[0].total);
  const servingCounterIds = new Set<string>();
  const queues = rows.filter((row) => {
    if (row.status !== "serving") return true;
    if (
      !row.counter_id ||
      !row.counter_is_active ||
      servingCounterIds.size >= activeCounterCount
    ) {
      return false;
    }
    const counterId = String(row.counter_id);
    if (servingCounterIds.has(counterId)) return false;
    servingCounterIds.add(counterId);
    return true;
  });
  return { date: today, activeCounterCount, queues };
}
