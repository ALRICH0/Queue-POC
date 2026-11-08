ALTER TABLE queues
  DROP INDEX uq_ticket_number,
  ADD COLUMN active_ticket_number VARCHAR(20) GENERATED ALWAYS AS (
    CASE WHEN status = 'cancelled' THEN NULL ELSE ticket_number END
  ) STORED AFTER status,
  ADD UNIQUE INDEX uq_active_ticket_number (active_ticket_number);
