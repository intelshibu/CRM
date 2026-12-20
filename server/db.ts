import mysql from 'mysql2/promise';

let cachedPool: mysql.Pool | null = null;

export function getMariaPool(): mysql.Pool {
  if (cachedPool) return cachedPool;

  const host = process.env.MARIADB_HOST || '127.0.0.1';
  const port = Number(process.env.MARIADB_PORT || 3306);
  const user = process.env.MARIADB_USER || 'shiv_erp_user';
  const password = process.env.MARIADB_PASSWORD || '';
  const database = process.env.MARIADB_DATABASE || 'shiv_erp';

  cachedPool = mysql.createPool({
    host,
    port: Number.isFinite(port) && port > 0 ? port : 3306,
    user,
    password,
    database,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    charset: 'utf8mb4',
    decimalNumbers: true,
    dateStrings: true,
  });

  return cachedPool;
}

export function parseJsonArray<T = unknown>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}
