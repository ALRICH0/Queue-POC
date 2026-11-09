CREATE TABLE IF NOT EXISTS counter_transaction_types (
  counter_id BIGINT UNSIGNED NOT NULL,
  transaction_type_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (counter_id, transaction_type_id),
  CONSTRAINT fk_counter_transaction_counter
    FOREIGN KEY (counter_id) REFERENCES counters(id) ON DELETE CASCADE,
  CONSTRAINT fk_counter_transaction_type
    FOREIGN KEY (transaction_type_id) REFERENCES transaction_types(id) ON DELETE CASCADE
);

INSERT IGNORE INTO counter_transaction_types (counter_id, transaction_type_id)
SELECT c.id, t.id
FROM counters c
CROSS JOIN transaction_types t
WHERE t.is_active = 1;