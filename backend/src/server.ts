import cors from 'cors';
import express, { type NextFunction, type Response } from 'express';
import helmet from 'helmet';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { z } from 'zod';
import { allowRoles, authenticate, findLogin, hashPassword, issueToken } from './auth.js';
import { config } from './config.js';
import { pool } from './db.js';
import { notifyStudent } from './email.js';
import { appendHistory, changeQueueStatus, createTicket, getDisplayQueue } from './queue.js';
import type { AuthRequest } from './types.js';

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: config.FRONTEND_ORIGIN, methods: ['GET', 'POST'] }
});
io.on('connection', (socket) => {
  socket.emit('queue:connected');
});

app.use(helmet());
app.use(cors({ origin: config.FRONTEND_ORIGIN }));
app.use(express.json({ limit: '32kb' }));

function asyncRoute(
  handler: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    handler(req, res, next).catch(next);
  };
}

function validationError(error: unknown): string {
  return error instanceof Error ? error.message : 'Request could not be completed.';
}

app.get('/api/health', asyncRoute(async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'ok' });
}));

app.post('/api/auth/login', asyncRoute(async (req, res) => {
  const input = z.object({
    identifier: z.string().trim().min(1).max(80),
    password: z.string().min(1).max(200)
  }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: 'Enter your school ID or staff username and password.' });
    return;
  }
  const user = await findLogin(input.data.identifier, input.data.password);
  if (!user) {
    res.status(401).json({ error: 'The account or password was not recognized.' });
    return;
  }
  res.json({ token: issueToken(user), user });
}));

app.post('/api/auth/register', asyncRoute(async (req, res) => {
  const input = z.object({
    schoolId: z.string().trim().min(1).max(40),
    fullName: z.string().trim().min(2).max(160),
    email: z.string().trim().email().max(254),
    password: z.string().min(12).max(200)
  }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({
      error: 'Enter a student ID, full name, valid email, and password of at least 12 characters.'
    });
    return;
  }

  try {
    const [result] = await pool.execute<ResultSetHeader>(
      'INSERT INTO students (school_id, full_name, email, password_hash) VALUES (?, ?, ?, ?)',
      [
        input.data.schoolId,
        input.data.fullName,
        input.data.email,
        await hashPassword(input.data.password)
      ]
    );
    const user = {
      id: result.insertId,
      displayName: input.data.fullName,
      role: 'student' as const
    };
    res.status(201).json({ token: issueToken(user), user });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ER_DUP_ENTRY') {
      res.status(409).json({ error: 'That student ID is already registered.' });
      return;
    }
    throw error;
  }
}));

app.get('/api/transaction-types', asyncRoute(async (_req, res) => {
  const [rows] = await pool.execute<RowDataPacket[]>(
    'SELECT id, name, description FROM transaction_types WHERE is_active = 1 ORDER BY name'
  );
  res.json({ transactionTypes: rows });
}));

app.get('/api/display', asyncRoute(async (_req, res) => {
  res.json(await getDisplayQueue());
}));

app.use('/api', authenticate);

app.get('/api/me', asyncRoute(async (req, res) => {
  res.json({ user: req.user });
}));

app.post('/api/student/tickets', allowRoles('student'), asyncRoute(async (req, res) => {
  const input = z.object({ transactionTypeId: z.coerce.number().int().positive() }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: 'Choose an available service type.' });
    return;
  }
  try {
    res.status(201).json({
      ticket: await createTicket(req.user!.id, input.data.transactionTypeId, io)
    });
  } catch (error) {
    const message = validationError(error);
    const conflict = message.includes('No service dates') || message.includes('unavailable');
    res.status(conflict ? 409 : 400).json({ error: message });
  }
}));

app.get('/api/student/tickets', allowRoles('student'), asyncRoute(async (req, res) => {
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT q.id, q.ticket_number, q.scheduled_date, q.status, q.created_at,
            q.served_at, q.completed_at, t.name AS transaction_name, c.name AS counter_name
     FROM queues q JOIN transaction_types t ON t.id = q.transaction_type_id
     LEFT JOIN counters c ON c.id = q.counter_id
     WHERE q.student_id = ? ORDER BY q.created_at DESC LIMIT 100`,
    [req.user!.id]
  );
  res.json({ tickets: rows });
}));

const staffRoles = allowRoles('cashier', 'admin');

app.get('/api/operator/queue', staffRoles, asyncRoute(async (req, res) => {
  const input = z.string().date().safeParse(req.query.date ?? new Date().toISOString().slice(0, 10));
  if (!input.success) {
    res.status(400).json({ error: 'Use a valid service date.' });
    return;
  }
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT q.id, q.ticket_number, q.scheduled_date, q.status, q.created_at, q.served_at,
            q.completed_at, q.counter_id, c.name AS counter_name, t.name AS transaction_name,
            s.school_id, s.full_name AS student_name
     FROM queues q
     JOIN students s ON s.id = q.student_id
     JOIN transaction_types t ON t.id = q.transaction_type_id
     LEFT JOIN counters c ON c.id = q.counter_id
     WHERE q.scheduled_date = ? AND q.status != 'cancelled'
     ORDER BY FIELD(q.status, 'serving', 'waiting', 'transferred', 'completed'), q.created_at`,
    [input.data]
  );
  const [counters] = await pool.execute<RowDataPacket[]>(
    'SELECT id, name FROM counters WHERE is_active = 1 ORDER BY name'
  );
  res.json({ queues: rows, counters });
}));

app.post('/api/operator/action', staffRoles, asyncRoute(async (req, res) => {
  const input = z.object({
    action: z.enum(['next', 'recall', 'complete', 'transfer']),
    queueId: z.coerce.number().int().positive().optional(),
    counterId: z.coerce.number().int().positive().optional(),
    scheduledDate: z.string().date().optional()
  }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: 'Choose a valid queue action and ticket.' });
    return;
  }
  try {
    const result = await changeQueueStatus(
      io, req.user!.id, input.data.action, input.data.queueId, input.data.counterId, input.data.scheduledDate
    );
    res.json({ ticket: result });
  } catch (error) {
    res.status(409).json({ error: validationError(error) });
  }
}));

app.patch('/api/operator/tickets/:id/schedule', staffRoles, asyncRoute(async (req, res) => {
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  const input = z.object({ scheduledDate: z.string().date() }).safeParse(req.body);
  if (!id.success || !input.success) {
    res.status(400).json({ error: 'Provide a valid ticket and service date.' });
    return;
  }
  const connection = await pool.getConnection();
  let notification: { email: string; ticket: string; date: string } | undefined;
  try {
    await connection.beginTransaction();
    const weekday = new Date(`${input.data.scheduledDate}T12:00:00`).getDay();
    const [rules] = await connection.execute<RowDataPacket[]>(
      'SELECT max_students FROM daily_capacity_rules WHERE weekday = ? AND is_open = 1 FOR UPDATE',
      [weekday]
    );
    if (!rules.length) throw new Error('The selected service date is closed.');
    const [tickets] = await connection.execute<RowDataPacket[]>(
      `SELECT q.id, q.ticket_number, q.scheduled_date, q.status, s.email
       FROM queues q JOIN students s ON s.id = q.student_id WHERE q.id = ? FOR UPDATE`,
      [id.data]
    );
    if (!tickets.length) throw new Error('Ticket not found.');
    const ticket = tickets[0];
    if (ticket.scheduled_date === input.data.scheduledDate) {
      await connection.commit();
      res.json({ id: id.data, scheduledDate: input.data.scheduledDate });
      return;
    }
    if (input.data.scheduledDate < new Date().toISOString().slice(0, 10)) {
      throw new Error('Tickets cannot be scheduled for a past date.');
    }
    if (ticket.status === 'serving' || ticket.status === 'completed' || ticket.status === 'cancelled') {
      throw new Error('Only waiting tickets can be rescheduled.');
    }
    const [counts] = await connection.execute<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM queues
       WHERE scheduled_date = ? AND status != 'cancelled' AND id != ?`,
      [input.data.scheduledDate, id.data]
    );
    if (Number(counts[0].total) >= Number(rules[0].max_students)) {
      throw new Error('The selected service date has reached capacity.');
    }
    const [sequenceRows] = await connection.execute<RowDataPacket[]>(
      'SELECT COUNT(*) AS total FROM queues WHERE scheduled_date = ?',
      [input.data.scheduledDate]
    );
    const dayPrefix = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][weekday];
    const ticketNumber = `${dayPrefix}-${input.data.scheduledDate.slice(2).replaceAll('-', '')}-${String(Number(sequenceRows[0].total) + 1).padStart(4, '0')}`;
    await connection.execute(
      'UPDATE queues SET scheduled_date = ?, ticket_number = ? WHERE id = ?',
      [input.data.scheduledDate, ticketNumber, id.data]
    );
    await appendHistory(connection, id.data, req.user!.id, 'rescheduled', {
      from: ticket.scheduled_date,
      to: input.data.scheduledDate
    });
    notification = { email: ticket.email, ticket: ticketNumber, date: input.data.scheduledDate };
    await connection.commit();
    io.emit('queue:updated', await getDisplayQueue());
    res.json({ id: id.data, scheduledDate: input.data.scheduledDate });
  } catch (error) {
    await connection.rollback();
    res.status(409).json({ error: validationError(error) });
  } finally {
    connection.release();
  }
  if (notification) {
    try {
      await notifyStudent(notification.email, notification.ticket, `Your ticket has been rescheduled for ${notification.date}.`);
    } catch (error) {
      console.error(`Failed to email rescheduled ticket ${notification.ticket}:`, error);
    }
  }
}));

app.get('/api/operator/history', staffRoles, asyncRoute(async (req, res) => {
  const input = z.object({
    from: z.string().date(),
    to: z.string().date()
  }).safeParse({ from: req.query.from, to: req.query.to });
  if (!input.success) {
    res.status(400).json({ error: 'Choose a valid history date range.' });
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
    [input.data.from, input.data.to]
  );
  res.json({ history: rows });
}));

app.get('/api/admin/overview', allowRoles('admin'), asyncRoute(async (_req, res) => {
  const [analytics] = await pool.execute<RowDataPacket[]>(
    `SELECT COUNT(*) AS total,
            SUM(status = 'completed') AS completed,
            SUM(status = 'waiting') AS waiting,
            ROUND(AVG(CASE WHEN served_at IS NOT NULL
              THEN TIMESTAMPDIFF(MINUTE, created_at, served_at) END), 1) AS average_wait_minutes
     FROM queues WHERE scheduled_date = CURRENT_DATE()`
  );
  const [capacities] = await pool.execute<RowDataPacket[]>(
    `SELECT r.weekday, r.max_students, r.is_open,
            COALESCE(q.total, 0) AS booked
     FROM daily_capacity_rules r
     LEFT JOIN (
       SELECT DAYOFWEEK(scheduled_date) - 1 AS weekday, COUNT(*) AS total
       FROM queues WHERE scheduled_date >= CURRENT_DATE() AND status != 'cancelled'
       GROUP BY DAYOFWEEK(scheduled_date) - 1
     ) q ON q.weekday = r.weekday
     ORDER BY r.weekday`
  );
  const [counters] = await pool.execute<RowDataPacket[]>(
    'SELECT id, name, is_active FROM counters ORDER BY name'
  );
  const [types] = await pool.execute<RowDataPacket[]>(
    'SELECT id, name, description, is_active FROM transaction_types ORDER BY name'
  );
  const [staff] = await pool.execute<RowDataPacket[]>(
    'SELECT id, username, display_name, email, role, is_active FROM staff ORDER BY display_name'
  );
  res.json({ analytics: analytics[0], capacities, counters, transactionTypes: types, staff });
}));

app.put('/api/admin/capacity/:weekday', allowRoles('admin'), asyncRoute(async (req, res) => {
  const weekday = z.coerce.number().int().min(0).max(6).safeParse(req.params.weekday);
  const input = z.object({
    maxStudents: z.coerce.number().int().min(0).max(10000),
    isOpen: z.boolean()
  }).safeParse(req.body);
  if (!weekday.success || !input.success) {
    res.status(400).json({ error: 'Provide a weekday, non-negative capacity, and open/closed setting.' });
    return;
  }
  await pool.execute(
    `INSERT INTO daily_capacity_rules (weekday, max_students, is_open) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE max_students = VALUES(max_students), is_open = VALUES(is_open)`,
    [weekday.data, input.data.maxStudents, input.data.isOpen]
  );
  res.json({ weekday: weekday.data, ...input.data });
}));

app.post('/api/admin/staff', allowRoles('admin'), asyncRoute(async (req, res) => {
  const input = z.object({
    username: z.string().trim().min(2).max(60),
    displayName: z.string().trim().min(2).max(160),
    email: z.string().email().optional(),
    password: z.string().min(12).max(200),
    role: z.enum(['cashier', 'admin'])
  }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: 'Enter a username, name, role, and password of at least 12 characters.' });
    return;
  }
  try {
    const [result] = await pool.execute<ResultSetHeader>(
      'INSERT INTO staff (username, display_name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)',
      [input.data.username, input.data.displayName, input.data.email ?? null, await hashPassword(input.data.password), input.data.role]
    );
    res.status(201).json({ id: result.insertId });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ER_DUP_ENTRY') {
      res.status(409).json({ error: 'That username is already in use.' });
      return;
    }
    throw error;
  }
}));

app.post('/api/admin/students', allowRoles('admin'), asyncRoute(async (req, res) => {
  const input = z.object({
    schoolId: z.string().trim().min(1).max(40),
    fullName: z.string().trim().min(2).max(160),
    email: z.string().email(),
    password: z.string().min(12).max(200)
  }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: 'Enter a school ID, student name, valid email, and password of at least 12 characters.' });
    return;
  }
  try {
    const [result] = await pool.execute<ResultSetHeader>(
      'INSERT INTO students (school_id, full_name, email, password_hash) VALUES (?, ?, ?, ?)',
      [input.data.schoolId, input.data.fullName, input.data.email, await hashPassword(input.data.password)]
    );
    res.status(201).json({ id: result.insertId });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ER_DUP_ENTRY') {
      res.status(409).json({ error: 'That school ID is already registered.' });
      return;
    }
    throw error;
  }
}));

app.post('/api/admin/counters', allowRoles('admin'), asyncRoute(async (req, res) => {
  const input = z.object({ name: z.string().trim().min(1).max(80) }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: 'Enter a counter name.' });
    return;
  }
  const [result] = await pool.execute<ResultSetHeader>(
    'INSERT INTO counters (name) VALUES (?)',
    [input.data.name]
  );
  res.status(201).json({ id: result.insertId });
}));

app.post('/api/admin/transaction-types', allowRoles('admin'), asyncRoute(async (req, res) => {
  const input = z.object({
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(255).optional()
  }).safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: 'Enter a valid service name and description.' });
    return;
  }
  const [result] = await pool.execute<ResultSetHeader>(
    'INSERT INTO transaction_types (name, description) VALUES (?, ?)',
    [input.data.name, input.data.description ?? null]
  );
  res.status(201).json({ id: result.insertId });
}));

app.patch('/api/admin/:resource/:id/status', allowRoles('admin'), asyncRoute(async (req, res) => {
  const resource = z.enum(['staff', 'counters', 'transaction-types']).safeParse(req.params.resource);
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  const input = z.object({ isActive: z.boolean() }).safeParse(req.body);
  if (!resource.success || !id.success || !input.success) {
    res.status(400).json({ error: 'Provide a valid account/service and active status.' });
    return;
  }
  const table = {
    staff: 'staff',
    counters: 'counters',
    'transaction-types': 'transaction_types'
  }[resource.data];
  if (resource.data === 'staff' && !input.data.isActive) {
    if (id.data === req.user!.id) {
      res.status(409).json({ error: 'You cannot deactivate your own account.' });
      return;
    }
    const [admins] = await pool.execute<RowDataPacket[]>(
      'SELECT COUNT(*) AS total FROM staff WHERE role = ? AND is_active = 1',
      ['admin']
    );
    const [target] = await pool.execute<RowDataPacket[]>(
      'SELECT role FROM staff WHERE id = ?',
      [id.data]
    );
    if (target[0]?.role === 'admin' && Number(admins[0].total) <= 1) {
      res.status(409).json({ error: 'The last active administrator cannot be deactivated.' });
      return;
    }
  }
  const [result] = await pool.execute<ResultSetHeader>(
    `UPDATE ${table} SET is_active = ? WHERE id = ?`,
    [input.data.isActive, id.data]
  );
  if (!result.affectedRows) {
    res.status(404).json({ error: 'The selected item was not found.' });
    return;
  }
  res.json({ id: id.data, isActive: input.data.isActive });
}));

app.use((error: unknown, _req: express.Request, res: Response, _next: NextFunction) => {
  console.error('Unhandled API error:', error);
  res.status(500).json({ error: 'An unexpected server error occurred.' });
});

httpServer.listen(config.PORT, () => {
  console.log(`Campus Finance Queue API listening on port ${config.PORT}`);
});
