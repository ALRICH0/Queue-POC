import type { RowDataPacket } from "mysql2";
import type { PoolConnection } from "mysql2/promise";

const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

export async function nextTicketNumber(
  connection: PoolConnection,
  weekday: number,
) {
  const dayPrefix = WEEKDAYS[weekday];
  if (!dayPrefix) throw new Error("Invalid ticket weekday.");

  const [rows] = await connection.execute<
    (RowDataPacket & { sequence: number | string })[]
  >(
    `SELECT CAST(SUBSTRING(ticket_number, 5) AS UNSIGNED) AS sequence
     FROM queues
     WHERE ticket_number LIKE ? AND ticket_number REGEXP '^[A-Z]{3}-[0-9]{4}$'
       AND status != 'cancelled'
     ORDER BY sequence`,
    [`${dayPrefix}-%`],
  );
  const usedSequences = new Set(rows.map((row) => Number(row.sequence)));
  let sequence = 1;
  while (sequence <= 9999 && usedSequences.has(sequence)) sequence += 1;
  if (sequence > 9999)
    throw new Error(
      `Ticket numbers for ${dayPrefix} have reached their limit.`,
    );

  return `${dayPrefix}-${String(sequence).padStart(4, "0")}`;
}
