-- A6 sessions were opened before reserving inventory. Settle them before rollout.
CREATE TEMPORARY TABLE stock_rollout_check (
  pending_count BIGINT UNSIGNED NOT NULL,
  CONSTRAINT settle_pending_payments_before_stock_migration CHECK (pending_count = 0)
);
INSERT INTO stock_rollout_check SELECT COUNT(*) FROM payments WHERE status = 'pending';
DROP TEMPORARY TABLE stock_rollout_check;

CREATE TABLE stock_reservations (
  order_item_id INT UNSIGNED PRIMARY KEY,
  status ENUM('reserved','consumed','released') NOT NULL DEFAULT 'reserved',
  expires_at DATETIME NOT NULL,
  INDEX (status, expires_at),
  FOREIGN KEY (order_item_id) REFERENCES order_items(order_item_id)
) ENGINE=InnoDB;
