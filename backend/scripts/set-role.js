import { pathToFileURL } from 'node:url';
import { readConfig } from '../src/config.js';
import { createDatabase } from '../src/database.js';

// Local demo helper: public registration always creates customers, so promote a registered account here.
export async function setRole(db, email, role) {
  if (!['admin', 'customer'].includes(role)) throw new Error('Role must be admin or customer.');
  const [result] = await db.execute('UPDATE users SET role = ? WHERE email = ?', [role, email.trim().toLowerCase()]);
  if (!result.affectedRows) throw new Error('No account uses that email. Register it in the storefront first.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [email, role = 'admin'] = process.argv.slice(2);
  const db = createDatabase(readConfig().database);
  try {
    if (process.env.NODE_ENV === 'production' || !email) throw new Error('Use a development database and pass an account email.');
    await setRole(db, email, role);
    console.log(`${email} is now ${role === 'admin' ? 'an administrator' : 'a customer'}. Log in again or reload the storefront.`);
  } catch (error) {
    console.error(error.code ?? error.message);
    process.exitCode = 1;
  } finally { await db.end(); }
}
