import SQL, { type Database } from '@signalapp/sqlcipher';

import { NEWEST_SCHEMA_VERSION } from './migration/sessionMigrations';
import { keyDatabase } from './migration/signalMigrations';

export { NEWEST_SCHEMA_VERSION };

export type CopiedDatabase = 'opens' | 'wrong-key' | 'newer' | 'damaged';

const isWhole = (db: Database) => db.pragma('quick_check', { simple: true }) === 'ok';

/**
 * Whether `key` (or the app password) opens the database at `file`, whether it is whole, and whether
 * this version knows its layout. Only for a copy of ours: SQLite writes into the folder of a database
 * that it opens, also when the key is wrong.
 */
export function openCopiedDatabase(file: string, key: string): CopiedDatabase {
  let db: Database | undefined;
  try {
    db = new SQL(file);
    keyDatabase(db, key);
    db.prepare('SELECT count(*) FROM sqlite_master').all();
  } catch (e) {
    db?.close();
    return 'wrong-key';
  }
  try {
    if (!isWhole(db)) {
      return 'damaged';
    }
    const row = db
      .prepare('SELECT MAX(version) AS version FROM loki_schema;')
      .get<{ version?: number }>();
    return (row?.version ?? 0) > NEWEST_SCHEMA_VERSION ? 'newer' : 'opens';
  } catch (e) {
    return 'damaged';
  } finally {
    db.close();
  }
}

export type CopiedLayout = number | 'wrong-key' | 'damaged';

/**
 * The version of the layout of a copy of ours, when the whole file is in order. The opening tests all of it
 * too, but by then it has written into the folder.
 */
export function layoutOfCopy(file: string, key: string): CopiedLayout {
  let db: Database | undefined;
  try {
    db = new SQL(file);
    keyDatabase(db, key);
    db.prepare('SELECT count(*) FROM sqlite_master').all();
  } catch (e) {
    db?.close();
    return 'wrong-key';
  }
  try {
    // no rows: every page has the check sum it was written with
    if (db.pragma('cipher_integrity_check').length || !isWhole(db)) {
      return 'damaged';
    }
    const row = db
      .prepare('SELECT MAX(version) AS version FROM loki_schema;')
      .get<{ version?: number }>();
    return typeof row?.version === 'number' ? row.version : 'damaged';
  } catch (e) {
    return 'damaged';
  } finally {
    db.close();
  }
}
