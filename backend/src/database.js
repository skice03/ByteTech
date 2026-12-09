import mysql from 'mysql2/promise';

export function createDatabase(config) {
  const pool = mysql.createPool(config);
  // UTC timestamps regardless of the MySQL host's timezone.
  pool.on('connection', connection => connection.query("SET time_zone = '+00:00'"));
  return pool;
}

export async function withTransaction(db, work, { readCommitted = false } = {}) {
  const connection = await db.getConnection();
  try {
    if (readCommitted) await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
