import type { Server } from 'socket.io';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import { pool } from './db.js';
import { notifyStudent } from './email.js';

const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

function dateString(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export async function appendHistory(
  connection: PoolConnection,
  queueId: number,
  staffId: number | null,
  action: string,
  details: object = {}
) {
  await connection.execute(
    'INSERT INTO queue_history_logs (queue_id, staff_id, action, details) VALUES (?, ?, ?, ?)',
    [queueId, staffId, action, JSON.stringify(details)]
  );
}

async function emitQueue(io: Server) {
  const today = dateString(new Date());
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT q.id, q.ticket_number, q.status, q.scheduled_date, q.created_at, q.served_at,
            q.completed_at, q.counter_id, c.name AS counter_name, t.name AS transaction_name
     FROM queues q
     JOIN transaction_types t ON t.id = q.transaction_type_id
     LEFT JOIN counters c ON c.id = q.counter_id
     WHERE q.scheduled_date = ? AND q.status IN ('waiting', 'serving')
     ORDER BY (q.status = 'serving') DESC, q.created_at ASC`,
    [today]
  );
  io.emit('queue:updated', { date: today, queues: rows });
}

export async function notifyAndEmit(
  io: Server,
  details: { email: string; ticket: string; message: string }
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
  io: Server
) {
  const connection = await pool.getConnection();
  let ticketId: number | undefined;
  let email = '';
  let ticketNumber = '';
  let scheduledDate = '';
  try {
    await connection.beginTransaction();
    const [types] = await connection.execute<RowDataPacket[]>(
      'SELECT id FROM transaction_types WHERE id = ? AND is_active = 1',
      [transactionTypeId]
    );
    if (!types.length) throw new Error('The selected service is unavailable.');

    const [studentRows] = await connection.execute<RowDataPacket[]>(
      'SELECT email FROM students WHERE id = ? AND is_active = 1',
      [studentId]
    );
    if (!studentRows.length) throw new Error('Student account not found.');
    email = studentRows[0].email;

    let selectedDate: Date | undefined;
    for (let offset = 0; offset < 90; offset += 1) {
      const candidate = new Date();
      candidate.setHours(12, 0, 0, 0);
      candidate.setDate(candidate.getDate() + offset);
      const [rules] = await connection.execute<RowDataPacket[]>(
        'SELECT max_students FROM daily_capacity_rules WHERE weekday = ? AND is_open = 1 FOR UPDATE',
        [candidate.getDay()]
      );
      if (!rules.length) continue;
      const [counts] = await connection.execute<RowDataPacket[]>(
        `SELECT COUNT(*) AS total FROM queues
         WHERE scheduled_date = ? AND status != 'cancelled'`,
        [dateString(candidate)]
      );
      if (Number(counts[0].total) < Number(rules[0].max_students)) {
        selectedDate = candidate;
        break;
      }
    }
    if (!selectedDate) throw new Error('No service dates with available capacity were found.');

    scheduledDate = dateString(selectedDate);
    const [numberRows] = await connection.execute<RowDataPacket[]>(
      'SELECT COUNT(*) AS total FROM queues WHERE scheduled_date = ? FOR UPDATE',
      [scheduledDate]
    );
    const sequence = Number(numberRows[0].total) + 1;
    ticketNumber = `${WEEKDAYS[selectedDate.getDay()]}-${scheduledDate.slice(2).replaceAll('-', '')}-${String(sequence).padStart(4, '0')}`;
    const [insert] = await connection.execute<ResultSetHeader>(
      `INSERT INTO queues (ticket_number, student_id, transaction_type_id, scheduled_date)
       VALUES (?, ?, ?, ?)`,
      [ticketNumber, studentId, transactionTypeId, scheduledDate]
    );
    ticketId = insert.insertId;
    await appendHistory(connection, ticketId, null, 'created', { scheduledDate, ticketNumber });
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  if (!ticketId) throw new Error('Ticket could not be created.');
  await notifyAndEmit(io, {
    email,
    ticket: ticketNumber,
    message: `Your ticket is confirmed for ${scheduledDate}.`
  });
  return { id: ticketId, ticketNumber, scheduledDate, status: 'waiting' };
}

export async function changeQueueStatus(
  io: Server,
  staffId: number,
  action: 'next' | 'recall' | 'complete' | 'transfer',
  queueId: number | undefined,
  counterId: number | undefined,
  scheduledDate?: string
) {
  const connection = await pool.getConnection();
  let notify: { email: string; ticket: string; message: string } | undefined;
  let result: Record<string, unknown> = {};
  try {
    await connection.beginTransaction();
    let selectedId = queueId;
    if (action === 'next') {
      if (counterId === undefined) throw new Error('Select a counter first.');
      const [current] = await connection.execute<RowDataPacket[]>(
        `SELECT id FROM queues WHERE counter_id = ? AND status = 'serving' FOR UPDATE`,
        [counterId]
      );
      if (current.length) throw new Error('Complete or transfer the current ticket before calling the next student.');
      const targetDate = scheduledDate ?? dateString(new Date());
      const [waiting] = await connection.execute<RowDataPacket[]>(
        `SELECT id FROM queues WHERE scheduled_date = ? AND status = 'waiting'
         ORDER BY created_at, id LIMIT 1 FOR UPDATE`,
        [targetDate]
      );
      if (!waiting.length) throw new Error('There are no waiting tickets for this date.');
      selectedId = waiting[0].id;
    }
    if (!selectedId) throw new Error('Select a ticket first.');

    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT q.id, q.ticket_number, q.status, q.scheduled_date, q.counter_id,
              s.email, s.full_name, t.name AS transaction_name
       FROM queues q
       JOIN students s ON s.id = q.student_id
       JOIN transaction_types t ON t.id = q.transaction_type_id
       WHERE q.id = ? FOR UPDATE`,
      [selectedId]
    );
    if (!rows.length) throw new Error('Ticket not found.');
    const ticket = rows[0];

    if (action === 'next') {
      if (counterId === undefined) throw new Error('Select a counter first.');
      await connection.execute(
        `UPDATE queues SET status = 'serving', counter_id = ?, served_at = COALESCE(served_at, CURRENT_TIMESTAMP)
         WHERE id = ?`,
        [counterId, selectedId]
      );
    } else if (action === 'recall') {
      if (ticket.status !== 'serving') throw new Error('Only a serving ticket can be recalled.');
    } else if (action === 'complete') {
      if (ticket.status !== 'serving') throw new Error('Only a serving ticket can be completed.');
      await connection.execute(
        `UPDATE queues SET status = 'completed', completed_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [selectedId]
      );
    } else {
      if (ticket.status !== 'serving') throw new Error('Only a serving ticket can be transferred.');
      await connection.execute(
        `UPDATE queues SET status = 'waiting', counter_id = NULL WHERE id = ?`,
        [selectedId]
      );
    }
    await appendHistory(connection, Number(selectedId), staffId, action, { counterId: counterId ?? null });
    await connection.commit();
    result = { ...ticket, status: action === 'next' || action === 'recall' ? 'serving' : action === 'complete' ? 'completed' : 'waiting' };
    notify = {
      email: ticket.email,
      ticket: ticket.ticket_number,
      message: action === 'complete'
        ? 'Your finance office transaction is complete.'
        : action === 'transfer'
          ? 'Your ticket is back in the waiting queue.'
          : action === 'next' || action === 'recall'
            ? 'Your ticket is now being served.'
            : ''
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  if (notify?.message) await notifyAndEmit(io, notify);
  else await emitQueue(io);
  return result;
}

export async function getDisplayQueue() {
  const today = dateString(new Date());
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT q.id, q.ticket_number, q.status, q.scheduled_date, q.served_at,
            c.name AS counter_name, t.name AS transaction_name
     FROM queues q
     JOIN transaction_types t ON t.id = q.transaction_type_id
     LEFT JOIN counters c ON c.id = q.counter_id
     WHERE q.scheduled_date = ? AND q.status IN ('waiting', 'serving')
     ORDER BY (q.status = 'serving') DESC, q.created_at ASC`,
    [today]
  );
  return { date: today, queues: rows };
}
