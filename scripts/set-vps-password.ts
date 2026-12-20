/**
 * CLI utility to set or reset a user's password in MariaDB on your VPS.
 */

import 'dotenv/config';
import readline from 'node:readline';
import type { RowDataPacket } from 'mysql2/promise';
import { hashPassword } from '../server/auth.ts';
import { getMariaPool } from '../server/db.ts';

function promptText(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

async function main() {
  const email = (await promptText('User Email: ')).toLowerCase();
  const password = await promptText('New Password (min 8 characters): ');

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Please enter a valid email address.');
  }
  if (password.length < 8) {
    throw new Error('Password must be at least 8 characters long.');
  }

  const pool = getMariaPool();
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1',
    [email],
  );

  const hash = hashPassword(password);
  if (rows[0]) {
    await pool.query('UPDATE users SET password_hash = ? WHERE id = ?', [hash, rows[0].id]);
    console.log(`Updated password for existing user ${email}.`);
  } else {
    const id = `usr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    await pool.query(
      'INSERT INTO users (id, email, password_hash, email_verified) VALUES (?, ?, ?, 1)',
      [id, email, hash],
    );
    console.log(`Created new MariaDB user ${email} (id: ${id}).`);
  }

  await pool.end();
}

main().catch((err) => {
  console.error('Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
