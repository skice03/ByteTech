import { pathToFileURL } from 'node:url';
import mysql from 'mysql2/promise';
import { readConfig, testDatabaseName } from '../src/config.js';
import { migrate } from './migrate.js';

const accessErrors = new Set(['ER_ACCESS_DENIED_ERROR', 'ER_DBACCESS_DENIED_ERROR', 'ER_BAD_DB_ERROR']);

export async function ensureDatabase(config, env = process.env) {
  const { database, connectionLimit, ...server } = config;
  if (['mysql', 'sys', 'performance_schema', 'information_schema'].includes(database.toLowerCase())) {
    throw new Error('Choose a dedicated ByteTech database in .env.');
  }
  const schema = mysql.escapeId(database, true);
  const createSchema = 'CREATE DATABASE IF NOT EXISTS ' + schema + ' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci';
  let app;
  try {
    app = await mysql.createConnection(server);
    try {
      await app.query('USE ' + schema);
    } catch (error) {
      if (error.code !== 'ER_BAD_DB_ERROR') throw error;
      await app.query(createSchema);
    }
    return;
  } catch (error) {
    if (!accessErrors.has(error.code)) throw error;
  } finally {
    await app?.end();
  }

  if (!server.socketPath && !['localhost', '127.0.0.1', '::1'].includes(server.host)) {
    throw new Error('Automatic account creation requires local MySQL. Check the credentials and grants on the remote server.');
  }
  let admin;
  try {
    admin = await mysql.createConnection({ ...server, user: env.DB_SETUP_USER || 'root', password: env.DB_SETUP_PASSWORD ?? '' });
  } catch (error) {
    if (error.code !== 'ER_ACCESS_DENIED_ERROR') throw error;
    throw new Error('MySQL setup needs an existing administrator. Set DB_SETUP_USER and DB_SETUP_PASSWORD in the root .env, then retry.');
  }
  try {
    const [existing] = await admin.execute('SELECT 1 FROM mysql.user WHERE User = ? LIMIT 1', [server.user]);
    // Account DDL uses mysql2 string escaping on this dedicated setup connection.
    await admin.query("SET SESSION sql_mode = 'STRICT_ALL_TABLES'");
    if (!existing.length) {
      await admin.query("CREATE USER IF NOT EXISTS ?@'localhost' IDENTIFIED BY ?", [server.user, server.password]);
    }
    // Verify the actual login before granting anything. Never replace an existing password.
    const login = await mysql.createConnection(server);
    let account;
    try {
      const [[row]] = await login.query('SELECT CURRENT_USER() AS account');
      account = row.account;
    } finally { await login.end(); }
    const separator = account.lastIndexOf('@');
    if (account.slice(0, separator) !== server.user) throw new Error('DB_USER must match the authenticated MySQL account.');
    await admin.query(createSchema);
    const [[settings]] = await admin.query('SELECT @@GLOBAL.partial_revokes AS literalNames');
    // Database-level GRANT treats underscores and percent signs as wildcards by default.
    const grantName = settings.literalNames ? database : database.replace(/[\\_%]/g, '\\$&');
    await admin.query('GRANT ALL PRIVILEGES ON ' + mysql.escapeId(grantName, true) + '.* TO ?@?',
      [server.user, account.slice(separator + 1)]);
  } finally { await admin.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const config = readConfig().database;
    if (process.argv[2] === '--test') config.database = testDatabaseName();
    await ensureDatabase(config);
    await migrate(config);
    console.log(`Database ${config.database} is ready.`);
  } catch (error) {
    // MySQL errors may carry the original CREATE USER statement, including its password.
    const reason = error.code === 'ER_ACCESS_DENIED_ERROR' ? 'Check DB_USER and DB_PASSWORD in .env.' : error.code ?? error.message;
    console.error('Database setup failed.', reason);
    process.exitCode = 1;
  }
}
