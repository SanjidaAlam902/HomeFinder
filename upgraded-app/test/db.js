'use strict';
// In-memory SQLite stand-in for MySQL, used only by the automated tests (the app runs on MySQL in real life).
const { DatabaseSync } = require('node:sqlite');
const SCHEMA = `
CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'seeker', is_banned INTEGER NOT NULL DEFAULT 0, token_version INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE properties (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, description TEXT NOT NULL,
  type TEXT NOT NULL, listing_type TEXT NOT NULL, price REAL NOT NULL, bedrooms INTEGER NOT NULL DEFAULT 0, bathrooms INTEGER NOT NULL DEFAULT 0, area_sqft INTEGER, amenities TEXT,
  address TEXT NOT NULL, city TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, images TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Pending', reject_reason TEXT,
  available INTEGER NOT NULL DEFAULT 1, views INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT);
CREATE TABLE inquiries (id INTEGER PRIMARY KEY AUTOINCREMENT, property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE, seeker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message TEXT NOT NULL, reply TEXT, replied_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE favorites (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE, PRIMARY KEY (user_id, property_id));
CREATE TABLE reports (id INTEGER PRIMARY KEY AUTOINCREMENT, property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE, reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL, resolved INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE password_resets (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, token_hash TEXT NOT NULL, expires_at TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0);
CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, action TEXT NOT NULL, target_type TEXT NOT NULL, target_id INTEGER NOT NULL, detail TEXT, created_at TEXT);
`;
function createTestDb() {
  const raw = new DatabaseSync(':memory:'); raw.exec('PRAGMA foreign_keys=ON'); raw.exec(SCHEMA);
  const run = (sql, params = []) => {
    sql = sql.replace(/INSERT IGNORE INTO/gi, 'INSERT OR IGNORE INTO');
    const ps = params.map(p => p === undefined ? null : typeof p === 'boolean' ? +p : p), st = raw.prepare(sql);
    if (/^\s*(SELECT|WITH)/i.test(sql)) return [st.all(...ps).map(r => ({ ...r }))];
    const r = st.run(...ps); return [{ insertId: Number(r.lastInsertRowid), affectedRows: Number(r.changes) }];
  };
  return { execute: async (s, p) => run(s, p), query: async (s, p) => run(s, p), raw };
}
module.exports = { createTestDb };
