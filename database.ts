import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import fs from 'node:fs';
import crypto from 'node:crypto';

// Path to SQLite database file. Set DATABASE_PATH (e.g. a mounted disk like
// /data/echolytix.db on Render) so data persists across deploys/restarts.
const dbPath = process.env.DATABASE_PATH
  ? path.resolve(process.env.DATABASE_PATH)
  : path.resolve(process.cwd(), 'echolytix.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new DatabaseSync(dbPath);

// Enable WAL mode, foreign keys, and busy timeout for concurrent write resilience
try {
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
} catch (e) {
  // Pragma warning catch
}

// Cryptographic Password Hashing Helpers (PBKDF2-HMAC-SHA512).
// The stored value is self-describing (`pbkdf2$iterations$salt$hash`) so the
// iteration count can be raised over time without breaking existing accounts.
const PBKDF2_ITERATIONS = 210000;
const PBKDF2_KEYLEN = 64;
const PBKDF2_DIGEST = 'sha512';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, PBKDF2_KEYLEN, PBKDF2_DIGEST).toString('hex');
  return `pbkdf2$${PBKDF2_ITERATIONS}$${salt}$${hash}`;
}

export function verifyPassword(password: string, storedValue: string): boolean {
  // Current self-describing format.
  if (storedValue.startsWith('pbkdf2$')) {
    const [, iterStr, salt, originalHash] = storedValue.split('$');
    const iterations = parseInt(iterStr, 10) || PBKDF2_ITERATIONS;
    const hash = crypto.pbkdf2Sync(password, salt, iterations, PBKDF2_KEYLEN, PBKDF2_DIGEST).toString('hex');
    const a = Buffer.from(hash, 'hex');
    const b = Buffer.from(originalHash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  // Legacy `salt:hash` format (1000 iterations).
  if (storedValue.includes(':')) {
    const [salt, originalHash] = storedValue.split(':');
    const hash = crypto.pbkdf2Sync(password, salt, 1000, PBKDF2_KEYLEN, PBKDF2_DIGEST).toString('hex');
    const a = Buffer.from(hash, 'hex');
    const b = Buffer.from(originalHash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  // Legacy plain-text fallback.
  return password === storedValue;
}

// Initialize Database Tables
export function initDatabase() {
  // Patients Table
  db.exec(`
    CREATE TABLE IF NOT EXISTS patients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      name TEXT NOT NULL,
      age INTEGER,
      medical_id TEXT,
      caregiver_name TEXT,
      caregiver_phone TEXT,
      emergency_email TEXT,
      tts_speed REAL DEFAULT 1.0,
      blink_threshold REAL DEFAULT 0.18,
      commit_delay INTEGER DEFAULT 1800
    );
  `);

  // Recent Spoken Phrases Table (private per patient)
  db.exec(`
    CREATE TABLE IF NOT EXISTS recent_phrases (
      id TEXT PRIMARY KEY,
      patient_id INTEGER,
      text TEXT NOT NULL,
      mode TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE
    );
  `);

  // Migration: databases created before phrase history was per-patient lack
  // the patient_id column. Add it in place so existing data is preserved.
  const phraseColumns = db.prepare('PRAGMA table_info(recent_phrases)').all() as { name: string }[];
  if (!phraseColumns.some((col) => col.name === 'patient_id')) {
    db.exec('ALTER TABLE recent_phrases ADD COLUMN patient_id INTEGER');
  }

  // Quick Morse & Assistive Phrases Table
  db.exec(`
    CREATE TABLE IF NOT EXISTS quick_phrases (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      morse TEXT NOT NULL,
      category TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // TTS Phrase Categories Table
  db.exec(`
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Category Phrases Table
  db.exec(`
    CREATE TABLE IF NOT EXISTS category_phrases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL,
      text TEXT NOT NULL,
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
    );
  `);

  // User Settings & Calibration Table
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // SOS Emergency Alerts Table
  db.exec(`
    CREATE TABLE IF NOT EXISTS sos_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER,
      message TEXT NOT NULL,
      latitude REAL,
      longitude REAL,
      timestamp TEXT NOT NULL,
      status TEXT DEFAULT 'ACTIVE',
      FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE SET NULL
    );
  `);

  // Sessions Table (For secure token-based authentication)
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      patient_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE
    );
  `);

  // Password Recovery OTP Table
  db.exec(`
    CREATE TABLE IF NOT EXISTS password_resets (
      email TEXT PRIMARY KEY,
      token TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
  `);

  // Caregiver Feedback & Contact Support Table
  db.exec(`
    CREATE TABLE IF NOT EXISTS support_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  // Performance Indexes on Hot Query Paths
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_recent_phrases_patient_created
      ON recent_phrases(patient_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires_at
      ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_sos_alerts_timestamp
      ON sos_alerts(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_category_phrases_category_id
      ON category_phrases(category_id);
  `);

  seedDefaultData();
  purgeExpiredSessions();
  purgeExpiredPasswordResets();
}

// Seed initial data if tables are empty
function seedDefaultData() {
  // Seed default patient
  const patientCountRow = db.prepare('SELECT COUNT(*) as count FROM patients').get() as { count: number | bigint };
  const patientCount = Number(patientCountRow?.count || 0);
  if (patientCount === 0) {
    const insertPatient = db.prepare(`
      INSERT INTO patients (
        email, password, name, age, medical_id, 
        caregiver_name, caregiver_phone, emergency_email, 
        tts_speed, blink_threshold, commit_delay
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertPatient.run(
      'Sachingupta@gmail.com',
      hashPassword('123456789'),
      'Sachin Gupta',
      20,
      'XYZ',
      'Saksham',
      '+91 639318xxxx',
      'Sachingupta@gmail.com',
      1.0,
      0.18,
      1800
    );
  }

  // The first patient is the seeded demo account; demo history belongs to it.
  const demoPatient = db.prepare('SELECT id FROM patients ORDER BY id LIMIT 1').get() as { id: number } | undefined;

  // Seed Recent Phrases for the demo account
  const phraseCountRow = db.prepare('SELECT COUNT(*) as count FROM recent_phrases').get() as { count: number | bigint };
  const phraseCount = Number(phraseCountRow?.count || 0);
  if (phraseCount === 0 && demoPatient) {
    const insertRecent = db.prepare(
      'INSERT INTO recent_phrases (id, patient_id, text, mode, timestamp) VALUES (?, ?, ?, ?, ?)'
    );
    insertRecent.run(crypto.randomUUID(), demoPatient.id, '"I need some water please"', 'Blink', '');
    insertRecent.run(crypto.randomUUID(), demoPatient.id, '"Hello, how are you today?"', 'Sign', '');
    insertRecent.run(crypto.randomUUID(), demoPatient.id, '"Please turn on the light"', 'Morse', '');
    insertRecent.run(crypto.randomUUID(), demoPatient.id, '"Thank you for your assistance"', 'TTS', '');
  }

  // History saved before the per-patient migration has no owner; assign it to
  // the demo account so it stays visible instead of silently disappearing.
  if (demoPatient) {
    db.prepare('UPDATE recent_phrases SET patient_id = ? WHERE patient_id IS NULL').run(demoPatient.id);
  }

  // Seed Quick Morse Phrases
  const quickCountRow = db.prepare('SELECT COUNT(*) as count FROM quick_phrases').get() as { count: number | bigint };
  const quickCount = Number(quickCountRow?.count || 0);
  if (quickCount === 0) {
    const insertQuick = db.prepare(
      'INSERT INTO quick_phrases (id, label, morse, category) VALUES (?, ?, ?, ?)'
    );
    const initialQuick = [
      { id: 'm1', label: 'Yes', morse: '— · — —   ·   · · ·', category: 'General' },
      { id: 'm2', label: 'No', morse: '— ·   — — —', category: 'General' },
      { id: 'm3', label: 'Help', morse: '· · · ·   ·   · — · ·   · — — ·', category: 'Urgent' },
      { id: 'm4', label: 'Water', morse: '· — —   · —   —   ·   · — ·', category: 'Urgent' },
      { id: 'm5', label: 'Thank You', morse: '—   · · · ·   · —   — ·   — · —   /   — · — —   — — —   · · —', category: 'Social' },
      { id: 'm6', label: 'Emergency', morse: '·   — —   ·   · — ·   — — ·   ·   — ·   — · — ·   — · — —', category: 'Urgent' },
    ];
    for (const q of initialQuick) {
      insertQuick.run(q.id, q.label, q.morse, q.category);
    }
  }

  // Seed Categories & Category Phrases
  const catCountRow = db.prepare('SELECT COUNT(*) as count FROM categories').get() as { count: number | bigint };
  const catCount = Number(catCountRow?.count || 0);
  if (catCount === 0) {
    const insertCat = db.prepare('INSERT INTO categories (name) VALUES (?)');
    const insertCatPhrase = db.prepare('INSERT INTO category_phrases (category_id, text) VALUES (?, ?)');

    const defaultCategories = [
      {
        category: 'Urgent Needs',
        phrases: [
          'I need my medicine immediately.',
          'I am feeling pain, please help.',
          'Please call my nurse or family.',
          'I need water or a drink.'
        ]
      },
      {
        category: 'Daily Comfort',
        phrases: [
          'Please adjust my pillow position.',
          'Can you turn up the air conditioner?',
          'Please dim the room lighting.',
          'I would like to rest now.'
        ]
      },
      {
        category: 'Social Conversations',
        phrases: [
          'Hello, it is great to see you today!',
          'Thank you so much for helping me.',
          'How are you doing today?',
          'Yes, that sounds good to me.'
        ]
      }
    ];

    for (const cat of defaultCategories) {
      const info = insertCat.run(cat.category);
      const catId = Number(info.lastInsertRowid);
      for (const phrase of cat.phrases) {
        insertCatPhrase.run(catId, phrase);
      }
    }
  }

  // Seed Default Settings
  const settingsCountRow = db.prepare('SELECT COUNT(*) as count FROM user_settings').get() as { count: number | bigint };
  const settingsCount = Number(settingsCountRow?.count || 0);
  if (settingsCount === 0) {
    const insertSetting = db.prepare('INSERT INTO user_settings (key, value) VALUES (?, ?)');
    insertSetting.run('ear_threshold', '0.22');
    insertSetting.run('tts_rate', '1.0');
    insertSetting.run('tts_pitch', '1.0');
    insertSetting.run('theme', 'dark');
    insertSetting.run('ai_expanded_phrases', 'enabled');
  }
}

// Data Access Layer (CRUD Helper Functions)

// Patients Auth & Profiles
export function getPatientByEmail(email: string) {
  const stmt = db.prepare('SELECT * FROM patients WHERE LOWER(email) = LOWER(?)');
  return stmt.get(email.trim());
}

export function updatePatientProfile(
  id: number,
  name: string,
  age: number,
  medicalId: string,
  caregiverName: string,
  caregiverPhone: string,
  emergencyEmail: string,
  ttsSpeed: number,
  blinkThreshold: number,
  commitDelay: number
) {
  const stmt = db.prepare(`
    UPDATE patients 
    SET name = ?, age = ?, medical_id = ?, caregiver_name = ?, 
        caregiver_phone = ?, emergency_email = ?, tts_speed = ?, 
        blink_threshold = ?, commit_delay = ?
    WHERE id = ?
  `);
  stmt.run(name, age, medicalId, caregiverName, caregiverPhone, emergencyEmail, ttsSpeed, blinkThreshold, commitDelay, id);

  // Return the updated row
  const getStmt = db.prepare('SELECT * FROM patients WHERE id = ?');
  return getStmt.get(id);
}

// Recent Phrases
// Human-friendly age of a row, computed from its UTC `created_at` at read time
// (so history shows "5 mins ago", "2 hrs ago" … instead of a frozen label).
function formatRelativeTime(createdAt: string | null | undefined): string {
  if (!createdAt) return '';
  const created = new Date(createdAt.includes('T') ? createdAt : createdAt.replace(' ', 'T') + 'Z');
  const seconds = Math.max(0, Math.floor((Date.now() - created.getTime()) / 1000));
  if (isNaN(seconds) || seconds < 60) return 'Just now';
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (seconds < 3600) return plural(Math.floor(seconds / 60), 'min');
  if (seconds < 86400) return plural(Math.floor(seconds / 3600), 'hr');
  return plural(Math.floor(seconds / 86400), 'day');
}

export function getRecentPhrases(patientId: number, limit = 20, mode?: string, search?: string) {
  const conditions = ['patient_id = ?'];
  const params: (string | number)[] = [patientId];

  if (mode) {
    conditions.push('LOWER(mode) = LOWER(?)');
    params.push(mode);
  }
  if (search) {
    const escaped = search.replace(/[%_\\]/g, '\\$&');
    conditions.push("LOWER(text) LIKE LOWER(?) ESCAPE '\\'");
    params.push(`%${escaped}%`);
  }
  params.push(limit);

  const stmt = db.prepare(`
    SELECT id, text, mode, created_at FROM recent_phrases
    WHERE ${conditions.join(' AND ')}
    ORDER BY created_at DESC, rowid DESC
    LIMIT ?
  `);
  const rows = stmt.all(...params) as { id: string; text: string; mode: string; created_at: string }[];
  return rows.map(({ created_at, ...row }) => ({ ...row, timestamp: formatRelativeTime(created_at) }));
}

export function addRecentPhrase(patientId: number, text: string, mode: string) {
  const id = crypto.randomUUID();
  const stmt = db.prepare('INSERT INTO recent_phrases (id, patient_id, text, mode, timestamp) VALUES (?, ?, ?, ?, ?)');
  stmt.run(id, patientId, text, mode, '');
  return { id, text, mode, timestamp: 'Just now' };
}

export function addRecentPhrasesBatch(patientId: number, items: { text: string; mode: string }[]) {
  const inserted: { id: string; text: string; mode: string; timestamp: string }[] = [];
  db.exec('BEGIN IMMEDIATE');
  try {
    const stmt = db.prepare('INSERT INTO recent_phrases (id, patient_id, text, mode, timestamp) VALUES (?, ?, ?, ?, ?)');
    for (const item of items) {
      const id = crypto.randomUUID();
      stmt.run(id, patientId, item.text, item.mode, '');
      inserted.push({ id, text: item.text, mode: item.mode, timestamp: 'Just now' });
    }
    db.exec('COMMIT');
    return inserted;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

export function deleteRecentPhrase(patientId: number, id: string) {
  const stmt = db.prepare('DELETE FROM recent_phrases WHERE id = ? AND patient_id = ?');
  return stmt.run(id, patientId);
}

export function clearRecentPhrases(patientId: number) {
  const stmt = db.prepare('DELETE FROM recent_phrases WHERE patient_id = ?');
  return stmt.run(patientId);
}

// Quick Phrases
export function getQuickPhrases() {
  const stmt = db.prepare('SELECT id, label, morse, category FROM quick_phrases ORDER BY created_at ASC');
  return stmt.all();
}

export function addQuickPhrase(label: string, morse: string, category = 'Custom') {
  const id = 'q_' + crypto.randomUUID();
  const stmt = db.prepare('INSERT INTO quick_phrases (id, label, morse, category) VALUES (?, ?, ?, ?)');
  stmt.run(id, label, morse, category);
  return { id, label, morse, category };
}

export function deleteQuickPhrase(id: string) {
  const dbStmt = db.prepare('DELETE FROM quick_phrases WHERE id = ?');
  return dbStmt.run(id);
}

// Categories & Phrases (single LEFT JOIN avoids N+1 queries)
export function getCategoriesWithPhrases() {
  const rows = db.prepare(`
    SELECT c.id, c.name as category, cp.text as phrase
    FROM categories c
    LEFT JOIN category_phrases cp ON cp.category_id = c.id
    ORDER BY c.id ASC, cp.id ASC
  `).all() as { id: number; category: string; phrase: string | null }[];

  const map = new Map<number, { id: number; category: string; phrases: string[] }>();
  for (const row of rows) {
    const id = Number(row.id);
    let entry = map.get(id);
    if (!entry) {
      entry = { id, category: String(row.category), phrases: [] };
      map.set(id, entry);
    }
    if (row.phrase !== null) {
      entry.phrases.push(String(row.phrase));
    }
  }
  return Array.from(map.values());
}

export function getCategoryById(id: number) {
  return db.prepare('SELECT id, name as category FROM categories WHERE id = ?').get(id) as
    | { id: number; category: string }
    | undefined;
}

export function getCategoryByName(name: string) {
  return db.prepare('SELECT id, name as category FROM categories WHERE LOWER(name) = LOWER(?)').get(name) as
    | { id: number; category: string }
    | undefined;
}

export function addCategory(name: string) {
  const stmt = db.prepare('INSERT INTO categories (name) VALUES (?)');
  const info = stmt.run(name);
  return { id: Number(info.lastInsertRowid), category: name, phrases: [] };
}

export function addPhraseToCategory(categoryId: number, phrase: string) {
  const stmt = db.prepare('INSERT INTO category_phrases (category_id, text) VALUES (?, ?)');
  stmt.run(categoryId, phrase);
  return { categoryId, phrase };
}

// Settings
export function getSettings() {
  const rows = db.prepare('SELECT key, value FROM user_settings').all() as any[];
  const settings: Record<string, string> = {};
  for (const row of rows) {
    settings[String(row.key)] = String(row.value);
  }
  return settings;
}

export function updateSetting(key: string, value: string) {
  const stmt = db.prepare('INSERT INTO user_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  stmt.run(key, value);
  return { key, value };
}

// SOS Emergencies Logging
export function createSosAlert(patientId: number | null, message: string, latitude: number, longitude: number) {
  const insert = db.prepare(`
    INSERT INTO sos_alerts (patient_id, message, latitude, longitude, timestamp)
    VALUES (?, ?, ?, ?, ?)
  `);
  const timestamp = new Date().toISOString();
  const info = insert.run(patientId, message, latitude, longitude, timestamp);
  return { success: true, id: Number(info.lastInsertRowid), timestamp };
}

export function acknowledgeSosAlert(id: number, patientId: number) {
  const info = db
    .prepare(`UPDATE sos_alerts SET status = 'ACKNOWLEDGED' WHERE id = ? AND (patient_id = ? OR patient_id IS NULL)`)
    .run(id, patientId);
  if (Number(info.changes) === 0) return null;
  return db.prepare('SELECT * FROM sos_alerts WHERE id = ?').get(id);
}

export function getRecentSosAlerts(patientId: number | null = null, limit = 10, status?: string) {
  const conditions: string[] = [];
  const params: (string | number)[] = [];

  if (patientId !== null) {
    conditions.push("s.patient_id = ?");
    params.push(patientId);
  }
  if (status) {
    conditions.push("UPPER(s.status) = UPPER(?)");
    params.push(status);
  }
  params.push(limit);

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const query = db.prepare(`
    SELECT s.*, p.name as patient_name, p.caregiver_name, p.caregiver_phone, p.emergency_email
    FROM sos_alerts s
    LEFT JOIN patients p ON s.patient_id = p.id
    ${whereClause}
    ORDER BY s.timestamp DESC
    LIMIT ?
  `);
  return query.all(...params);
}

// User Registration
export function createPatient(
  email: string,
  passwordHash: string,
  name: string,
  age?: number,
  medicalId?: string,
  caregiverName?: string,
  caregiverPhone?: string,
  emergencyEmail?: string
) {
  const stmt = db.prepare(`
    INSERT INTO patients (
      email, password, name, age, medical_id, 
      caregiver_name, caregiver_phone, emergency_email
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const info = stmt.run(
    email,
    passwordHash,
    name,
    age || null,
    medicalId || null,
    caregiverName || null,
    caregiverPhone || null,
    emergencyEmail || null
  );

  // Return the newly created patient record (excluding password field)
  const getStmt = db.prepare('SELECT id, email, name, age, medical_id, caregiver_name, caregiver_phone, emergency_email, tts_speed, blink_threshold, commit_delay FROM patients WHERE id = ?');
  return getStmt.get(Number(info.lastInsertRowid));
}

// Session Helpers (OWASP Session Management: token hashes stored at rest)
function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(patientId: number, token: string, expiresAt: string) {
  const tokenHash = hashSessionToken(token);
  const stmt = db.prepare(`
    INSERT INTO sessions (token, patient_id, expires_at)
    VALUES (?, ?, ?)
  `);
  stmt.run(tokenHash, patientId, expiresAt);
  return { token, patientId, expiresAt };
}

export function getSession(token: string) {
  const tokenHash = hashSessionToken(token);
  const stmt = db.prepare(`
    SELECT s.token, s.expires_at, p.id, p.email, p.name, p.age, p.medical_id, 
           p.caregiver_name, p.caregiver_phone, p.emergency_email, 
           p.tts_speed, p.blink_threshold, p.commit_delay
    FROM sessions s
    JOIN patients p ON s.patient_id = p.id
    WHERE s.token = ? OR s.token = ?
  `);
  return stmt.get(tokenHash, token);
}

export function deleteSession(token: string) {
  const tokenHash = hashSessionToken(token);
  const stmt = db.prepare('DELETE FROM sessions WHERE token = ? OR token = ?');
  return stmt.run(tokenHash, token);
}

export function refreshSession(token: string, newExpiresAt: string) {
  const tokenHash = hashSessionToken(token);
  const stmt = db.prepare('UPDATE sessions SET expires_at = ? WHERE token = ? OR token = ?');
  return stmt.run(newExpiresAt, tokenHash, token);
}

export function purgeExpiredSessions() {
  const now = new Date().toISOString();
  const stmt = db.prepare('DELETE FROM sessions WHERE expires_at < ?');
  return stmt.run(now);
}

export function purgeExpiredPasswordResets() {
  const now = new Date().toISOString();
  const stmt = db.prepare('DELETE FROM password_resets WHERE expires_at < ?');
  return stmt.run(now);
}

// Password Reset Helpers
export function createPasswordReset(email: string, token: string, expiresAt: string) {
  const normalizedEmail = email.trim().toLowerCase();
  const stmt = db.prepare(`
    INSERT INTO password_resets (email, token, expires_at)
    VALUES (?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET token = excluded.token, expires_at = excluded.expires_at
  `);
  stmt.run(normalizedEmail, token, expiresAt);
  return { email: normalizedEmail, token, expiresAt };
}

export function getPasswordReset(email: string) {
  const stmt = db.prepare('SELECT * FROM password_resets WHERE LOWER(email) = LOWER(?)');
  return stmt.get(email.trim());
}

export function deletePasswordReset(email: string) {
  const stmt = db.prepare('DELETE FROM password_resets WHERE LOWER(email) = LOWER(?)');
  return stmt.run(email.trim());
}

export function completePasswordResetTransaction(patientId: number, email: string, passwordHash: string) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE patients SET password = ? WHERE id = ?').run(passwordHash, patientId);
    db.prepare('DELETE FROM password_resets WHERE LOWER(email) = LOWER(?)').run(email.trim());
    db.prepare('DELETE FROM sessions WHERE patient_id = ?').run(patientId);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  }
}

export function updatePatientPassword(id: number, passwordHash: string) {
  const stmt = db.prepare('UPDATE patients SET password = ? WHERE id = ?');
  return stmt.run(passwordHash, id);
}

export function getPatientById(id: number) {
  return db.prepare('SELECT * FROM patients WHERE id = ?').get(id) as Record<string, any> | undefined;
}

export function deleteAllPatientSessions(patientId: number) {
  const stmt = db.prepare('DELETE FROM sessions WHERE patient_id = ?');
  return stmt.run(patientId);
}

export function deletePatientAccount(patientId: number): boolean {
  const info = db.prepare('DELETE FROM patients WHERE id = ?').run(patientId);
  return Number(info.changes) > 0;
}

export function getPatientActivitySummary(patientId: number) {
  const modeRows = db.prepare(`
    SELECT mode, COUNT(*) as count
    FROM recent_phrases
    WHERE patient_id = ?
    GROUP BY mode
  `).all(patientId) as { mode: string; count: number | bigint }[];

  const byMode: Record<string, number> = { Blink: 0, Sign: 0, Morse: 0, TTS: 0 };
  let totalPhrases = 0;
  for (const row of modeRows) {
    const count = Number(row.count || 0);
    byMode[String(row.mode)] = count;
    totalPhrases += count;
  }

  const sosRow = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END) as active
    FROM sos_alerts
    WHERE patient_id = ?
  `).get(patientId) as { total?: number | bigint; active?: number | bigint } | undefined;

  return {
    totalPhrases,
    byMode,
    totalSosAlerts: Number(sosRow?.total || 0),
    activeSosAlerts: Number(sosRow?.active || 0)
  };
}

// Support Request Helpers
export function createSupportRequest(name: string, email: string, message: string) {
  const stmt = db.prepare(`
    INSERT INTO support_requests (name, email, message, created_at)
    VALUES (?, ?, ?, ?)
  `);
  const timestamp = new Date().toISOString();
  stmt.run(name, email, message, timestamp);
  return { name, email, message, created_at: timestamp };
}

export function getSupportRequests(limit = 50) {
  const stmt = db.prepare(`
    SELECT * FROM support_requests 
    ORDER BY created_at DESC 
    LIMIT ?
  `);
  return stmt.all(limit);
}

// Health & Lifecycle Helpers
export function checkDatabaseHealth(): boolean {
  try {
    const row = db.prepare('SELECT 1 as ok').get() as { ok?: number } | undefined;
    return row?.ok === 1;
  } catch {
    return false;
  }
}

export function closeDatabase(): void {
  try {
    db.close();
  } catch {
    // Ignore if already closed
  }
}

export default db;
