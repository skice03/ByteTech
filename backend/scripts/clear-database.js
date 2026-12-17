import { createInterface } from 'node:readline/promises';
import { readConfig } from '../src/config.js';
import { createDatabase, withTransaction } from '../src/database.js';

// Delete children before parents so foreign keys stay enforced throughout the transaction.
const tables = [
  'payment_events', 'payments', 'stock_reservations', 'order_item_products', 'order_items', 'orders',
  'reviews', 'cart_items', 'user_address_links', 'user_sessions', 'user_addresses', 'users',
  'product_images', 'products', 'categories', 'shipping_methods'
];

async function clearDatabase() {
  const config = readConfig().database;
  if ((process.env.NODE_ENV ?? 'development') !== 'development' ||
      (!config.socketPath && !['localhost', '127.0.0.1', '::1'].includes(config.host))) {
    throw new Error('Clearing requires a local development database.');
  }
  const args = process.argv.slice(2);
  const target = config.socketPath || `${config.host}:${config.port}`;
  console.log(`Clear all ByteTech data in ${config.database} on ${target}.`);
  let answer;
  if (args.length === 2 && args[0] === '--confirm') answer = args[1];
  else if (args.length === 0 && process.stdin.isTTY) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try { answer = await prompt.question('Type the database name to confirm: '); }
    finally { prompt.close(); }
  } else throw new Error('Usage: ./clear-db.sh [--confirm DATABASE_NAME]');
  if (answer !== config.database) throw new Error('Database name did not match. Clear cancelled.');

  const db = createDatabase(config);
  try {
    await withTransaction(db, async tx => {
      const [schema] = await tx.query(`SELECT TABLE_NAME AS name FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'`);
      const names = schema.map(row => row.name);
      if (names.length !== tables.length + 1 || !['_schema_migrations', ...tables].every(name => names.includes(name))) {
        throw new Error('Expected the migrated ByteTech schema. Clear cancelled.');
      }
      for (const table of tables) await tx.query('DELETE FROM ??', [table]);
    });
    console.log(`Cleared all ${tables.length} application tables. Schema and migration history are intact.`);
  } finally { await db.end(); }
}

try { await clearDatabase(); } catch (error) {
  console.error(error.code ?? error.message);
  process.exitCode = 1;
}
