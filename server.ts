// Load .env before anything else: database.ts reads DATABASE_PATH when it is imported.
import "dotenv/config";
import express from "express";
import path from "path";
import { GoogleGenAI } from "@google/genai";
import crypto from "node:crypto";
import os from "node:os";
import { createServer as createViteServer } from "vite";
import {
  initDatabase,
  getRecentPhrases,
  addRecentPhrase,
  addRecentPhrasesBatch,
  deleteRecentPhrase,
  clearRecentPhrases,
  getQuickPhrases,
  addQuickPhrase,
  deleteQuickPhrase,
  getCategoriesWithPhrases,
  getCategoryById,
  getCategoryByName,
  addCategory,
  addPhraseToCategory,
  getSettings,
  updateSetting,
  getPatientByEmail,
  getPatientById,
  updatePatientProfile,
  getPatientActivitySummary,
  createSosAlert,
  acknowledgeSosAlert,
  getRecentSosAlerts,
  verifyPassword,
  hashPassword,
  createPatient,
  deletePatientAccount,
  createSession,
  getSession,
  refreshSession,
  deleteSession,
  deleteAllPatientSessions,
  createPasswordReset,
  getPasswordReset,
  deletePasswordReset,
  completePasswordResetTransaction,
  updatePatientPassword,
  createSupportRequest,
  getSupportRequests,
  purgeExpiredSessions,
  purgeExpiredPasswordResets,
  checkDatabaseHealth,
  closeDatabase
} from "./database.ts";
import completionModel from "./src/data/completion_model.json";
import { parseRemoteEventRequest } from "./src/utils/remote-request.ts";
import { isRemoteDeviceConnected } from "./src/utils/remote-presence.ts";

// Initialize Database schema & default data
initDatabase();

// Periodically purge expired sessions, password reset OTPs, and expired cache entries every 30 minutes
const tokenCleanupTimer = setInterval(() => {
  try {
    purgeExpiredSessions();
    purgeExpiredPasswordResets();
    publicDataCache.prune();
    sosIdempotencyCache.prune();
  } catch (err) {
    console.error("Scheduled token TTL cleanup error:", err);
  }
}, 30 * 60 * 1000);
if (tokenCleanupTimer.unref) tokenCleanupTimer.unref();

const app = express();
const PORT = parseInt(process.env.PORT || "3000", 10);

// Disable technology fingerprinting header
app.disable("x-powered-by");

// Defense-in-depth HTTP security headers middleware (OWASP ASVS / NIST CSF 2.0)
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(), geolocation=(self)");

  // Content Security Policy (tuned for assistive camera tracking & MediaPipe WASM execution)
  const cspDirectives = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' https://cdn.jsdelivr.net https://unpkg.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: data:",
    "connect-src 'self' ws: wss: https://storage.googleapis.com https://cdn.jsdelivr.net https://unpkg.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'"
  ];
  res.setHeader("Content-Security-Policy", cspDirectives.join("; "));

  // Enforce HSTS when request is served over HTTPS or behind a TLS-terminating reverse proxy
  if (req.secure || req.headers["x-forwarded-proto"] === "https") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
  }

  next();
});

app.use(express.json({ limit: "64kb" }));

// Request Correlation ID & Structured Latency Logging Middleware
app.use((req, res, next) => {
  const incomingId = typeof req.headers["x-request-id"] === "string" ? req.headers["x-request-id"].trim() : "";
  const requestId = /^[a-zA-Z0-9_-]{8,64}$/.test(incomingId) ? incomingId : crypto.randomUUID();
  const startNs = process.hrtime.bigint();

  res.setHeader("X-Request-Id", requestId);
  (req as any).requestId = requestId;

  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
    console.log(
      `[HTTP] ${requestId} ${req.method} ${req.originalUrl || req.url} -> ${res.statusCode} (${durationMs.toFixed(1)}ms)`
    );
  });

  next();
});

// Enable CORS middleware for API routes when deployed separately from the frontend
app.use((req, res, next) => {
  const origin = req.headers.origin;
  const allowedOrigins = [
    "http://localhost:3000",
    "http://localhost:5173",
    "http://127.0.0.1:3000",
    "http://127.0.0.1:5173"
  ];

  if (process.env.FRONTEND_URL) {
    allowedOrigins.push(
      ...process.env.FRONTEND_URL
        .split(",")
        .map((configuredOrigin) => configuredOrigin.trim().replace(/\/$/, ""))
        .filter(Boolean)
    );
  }

  res.header("Access-Control-Allow-Credentials", "true");
  res.header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS, POST, PUT, PATCH, DELETE");
  res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Request-Id, Idempotency-Key");
  res.header("Access-Control-Expose-Headers", "X-Request-Id, RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, Retry-After");

  if (!origin) {
    return next();
  }

  res.header("Vary", "Origin");
  if (allowedOrigins.includes(origin)) {
    res.header("Access-Control-Allow-Origin", origin);
  }

  if (req.method === "OPTIONS") {
    if (!allowedOrigins.includes(origin)) {
      return res.status(403).json({ error: "Origin is not allowed." });
    }
    return res.sendStatus(204);
  }

  next();
});

app.get("/api/health", (_req, res) => {
  const dbOk = checkDatabaseHealth();
  const payload = {
    status: dbOk ? "ok" : "degraded",
    service: "echolytix",
    database: dbOk ? "connected" : "disconnected",
    uptimeSeconds: Math.floor(process.uptime()),
    memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    activeRemoteSessions: remoteSessions.size
  };
  return res.status(dbOk ? 200 : 503).json(payload);
});

// --- Authentication Middleware ---
const authenticateToken = (req: any, res: any, next: any) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
      return res.status(401).json({ error: "Session token is missing. Access unauthorized." });
    }

    const session = getSession(token) as any;
    if (!session) {
      return res.status(401).json({ error: "Invalid session token. Please log in again." });
    }

    const expiresAt = new Date(session.expires_at);
    const nowMs = Date.now();
    if (expiresAt.getTime() < nowMs) {
      deleteSession(token);
      return res.status(401).json({ error: "Session has expired. Please log in again." });
    }

    // Sliding-window session renewal: extend active sessions with < 6h remaining
    if (expiresAt.getTime() - nowMs < 6 * 60 * 60 * 1000) {
      const renewedExpiresAt = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();
      refreshSession(token, renewedExpiresAt);
    }

    // Attach patient data (without password) to the request object
    req.patient = session;
    next();
  } catch (err) {
    console.error("Token authentication failed:", err);
    return res.status(500).json({ error: "Internal authentication error" });
  }
};

// Attaches req.patient when a valid session token is present, but never blocks
// the request. Used where anonymous access must keep working (e.g. SOS alerts).
const optionalAuth = (req: any, _res: any, next: any) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (token) {
      const session = getSession(token) as any;
      if (session) {
        if (new Date(session.expires_at).getTime() >= Date.now()) {
          req.patient = session;
        } else {
          deleteSession(token);
        }
      }
    }
  } catch (err) {
    console.error("Optional authentication failed:", err);
  }
  next();
};

// Initialize Gemini AI Client
const getGeminiClient = () => {
  const apiKey = process.env.API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn("API_KEY / GEMINI_API_KEY is not set. AI features will fallback to local rules.");
    return null;
  }
  return new GoogleGenAI({ apiKey });
};

// --- Sliding-Window Rate Limiter Middleware (OWASP DoS & Credential-Stuffing Mitigation) ---
interface RateLimitOptions {
  windowMs: number;
  max: number;
  message?: string;
  prefix?: string;
}

function createRateLimiter(options: RateLimitOptions) {
  const { windowMs, max, message = "Too many requests. Please try again later.", prefix = "global" } = options;
  const clientHits = new Map<string, number[]>();

  // Periodically prune stale IP access timestamps to avoid memory leakage
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, timestamps] of clientHits.entries()) {
      const active = timestamps.filter((t) => now - t < windowMs);
      if (active.length === 0) {
        clientHits.delete(key);
      } else {
        clientHits.set(key, active);
      }
    }
  }, Math.max(windowMs, 60000));
  if (cleanup.unref) cleanup.unref();

  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const rawIp =
      (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ||
      req.socket.remoteAddress ||
      "127.0.0.1";
    const key = `${prefix}:${rawIp}`;
    const now = Date.now();
    const timestamps = (clientHits.get(key) || []).filter((t) => now - t < windowMs);

    res.setHeader("RateLimit-Limit", max.toString());

    if (timestamps.length >= max) {
      const oldest = timestamps[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      res.setHeader("Retry-After", retryAfterSec.toString());
      res.setHeader("RateLimit-Remaining", "0");
      res.setHeader("RateLimit-Reset", Math.ceil((oldest + windowMs) / 1000).toString());
      return res.status(429).json({ error: message });
    }

    timestamps.push(now);
    clientHits.set(key, timestamps);
    res.setHeader("RateLimit-Remaining", (max - timestamps.length).toString());
    res.setHeader("RateLimit-Reset", Math.ceil((now + windowMs) / 1000).toString());
    next();
  };
}

const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: "Too many authentication attempts. Please try again after 15 minutes.",
  prefix: "auth"
});

const otpRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: "Too many password recovery requests. Please try again after 15 minutes.",
  prefix: "otp"
});

const sosRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 30,
  message: "Distress beacon rate limit reached. Please wait a moment before sending another alert.",
  prefix: "sos"
});

const aiRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  message: "AI completion quota reached for this window. Please wait a moment.",
  prefix: "ai"
});

const supportRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: "Too many support submissions. Please try again later.",
  prefix: "support"
});

const remoteCreateRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: "Too many remote pairing sessions created. Please try again later.",
  prefix: "remote"
});

// Per-Account Brute-Force Lockout & OTP Attempt Guard
const MAX_LOGIN_FAILURES = 8;
const ACCOUNT_LOCKOUT_MS = 5 * 60 * 1000;
const failedLoginAttempts = new Map<string, { count: number; lockedUntil: number }>();

const MAX_OTP_ATTEMPTS = 5;
const otpAttempts = new Map<string, number>();

const lockoutCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [emailKey, state] of failedLoginAttempts.entries()) {
    if (state.lockedUntil > 0 && state.lockedUntil < now) {
      failedLoginAttempts.delete(emailKey);
    }
  }
}, 10 * 60 * 1000);
if (lockoutCleanupTimer.unref) lockoutCleanupTimer.unref();

// --- Input Sanitization & XSS Mitigation Utility ---
function sanitizeText(input: unknown, maxLength = 500): string {
  if (typeof input !== "string") return "";
  return input
    .replace(/<[^>]*>/g, "") // Strip HTML/script tags
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "") // Neutralize ASCII control characters
    .trim()
    .slice(0, maxLength);
}

// Clamp query pagination limits to prevent negative or unbounded table scans
function parsePositiveLimit(raw: unknown, defaultLimit = 20, maxLimit = 100): number {
  const parsed = typeof raw === "string" ? parseInt(raw, 10) : NaN;
  if (!Number.isFinite(parsed) || parsed < 1) return defaultLimit;
  return Math.min(parsed, maxLimit);
}

// Constant-time string comparison for OTPs & sensitive tokens
function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// Clamp numeric inputs safely to prevent NaN or out-of-range calibration persistence
function clampNumber(raw: unknown, fallback: number, min: number, max: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

// Shared password strength validator (min 8 chars, at least one letter and one number)
function validatePasswordStrength(password: string): string | null {
  if (password.length < 8) {
    return "Password must be at least 8 characters long.";
  }
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
    return "Password must contain at least one letter and one number.";
  }
  return null;
}

// Structured Security Audit Logger (non-PII / redacted identifiers)
function auditLog(event: string, details: Record<string, unknown>): void {
  console.log(
    `[AUDIT] ${JSON.stringify({
      timestamp: new Date().toISOString(),
      event,
      ...details
    })}`
  );
}

// RFC 9457 Problem Details responder (keeps `error` field for backward compatibility)
function sendProblem(
  res: express.Response,
  status: number,
  title: string,
  detail: string,
  req?: express.Request
) {
  const requestId = req ? (req as any).requestId : undefined;
  return res
    .status(status)
    .type("application/problem+json")
    .json({
      type: `https://httpstatuses.com/${status}`,
      title,
      status,
      detail,
      error: detail,
      ...(requestId ? { requestId } : {})
    });
}

// ---------------- REST API ENDPOINTS ----------------

// Escape CSV cell and neutralize spreadsheet formula injection (=, +, -, @)
function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

// Lightweight TTL In-Memory Cache for read-heavy public endpoints and idempotency keys
function createTtlCache(ttlMs = 60_000, maxEntries = 5_000) {
  const store = new Map<string, { value: unknown; expiresAt: number }>();
  return {
    get<T>(key: string): T | undefined {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (Date.now() > entry.expiresAt) {
        store.delete(key);
        return undefined;
      }
      return entry.value as T;
    },
    set(key: string, value: unknown): void {
      if (store.size >= maxEntries && !store.has(key)) {
        const oldestKey = store.keys().next().value;
        if (oldestKey !== undefined) {
          store.delete(oldestKey);
        }
      }
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
    invalidate(key: string): void {
      store.delete(key);
    },
    prune(): number {
      const now = Date.now();
      let removed = 0;
      for (const [key, entry] of store.entries()) {
        if (now > entry.expiresAt) {
          store.delete(key);
          removed += 1;
        }
      }
      return removed;
    }
  };
}

const publicDataCache = createTtlCache(60_000);
const sosIdempotencyCache = createTtlCache(5 * 60_000);

// --- Recent Phrases History (private to the logged-in patient) ---
app.get("/api/phrases/export", authenticateToken, (req: any, res) => {
  try {
    const format = req.query.format === "csv" ? "csv" : "json";
    const phrases = getRecentPhrases(req.patient.id, 1000) as {
      id: string;
      text: string;
      mode: string;
      timestamp: string;
    }[];

    if (format === "csv") {
      const header = "id,mode,text,timestamp";
      const rows = phrases.map((p) =>
        [escapeCsvCell(p.id), escapeCsvCell(p.mode), escapeCsvCell(p.text), escapeCsvCell(p.timestamp)].join(",")
      );
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="echolytix-phrases.csv"');
      return res.status(200).send([header, ...rows].join("\n"));
    }

    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="echolytix-phrases.json"');
    return res.status(200).json({ exportedAt: new Date().toISOString(), count: phrases.length, phrases });
  } catch (err: any) {
    console.error("Error exporting phrases:", err);
    return res.status(500).json({ error: "Failed to export phrases" });
  }
});

app.get("/api/phrases", authenticateToken, (req: any, res) => {
  try {
    const limit = parsePositiveLimit(req.query.limit, 20, 100);
    const modeFilter = typeof req.query.mode === "string" ? sanitizeText(req.query.mode, 30) : undefined;
    const searchFilter = typeof req.query.q === "string" ? sanitizeText(req.query.q, 100) : undefined;
    const phrases = getRecentPhrases(req.patient.id, limit, modeFilter || undefined, searchFilter || undefined);
    return res.json(phrases);
  } catch (err: any) {
    console.error("Error fetching phrases:", err);
    return res.status(500).json({ error: "Failed to fetch phrases" });
  }
});

app.post("/api/phrases", authenticateToken, (req: any, res) => {
  try {
    const { text, mode } = req.body;
    if (!text || !mode) {
      return res.status(400).json({ error: "Text and mode are required" });
    }
    const cleanText = sanitizeText(text, 500);
    const cleanMode = sanitizeText(mode, 50);
    if (!cleanText || !cleanMode) {
      return res.status(400).json({ error: "Valid non-empty text and mode are required" });
    }
    const newPhrase = addRecentPhrase(req.patient.id, cleanText, cleanMode);
    return res.status(201).json(newPhrase);
  } catch (err: any) {
    console.error("Error adding phrase:", err);
    return res.status(500).json({ error: "Failed to add phrase" });
  }
});

app.post("/api/phrases/batch", authenticateToken, (req: any, res) => {
  try {
    const items = req.body?.phrases;
    if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
      return res.status(400).json({ error: "Provide between 1 and 50 phrases to sync." });
    }
    const cleanItems: { text: string; mode: string }[] = [];
    for (const item of items) {
      const cleanText = sanitizeText(item?.text, 500);
      const cleanMode = sanitizeText(item?.mode, 50);
      if (!cleanText || !cleanMode) {
        return res.status(400).json({ error: "Each phrase requires valid non-empty text and mode." });
      }
      cleanItems.push({ text: cleanText, mode: cleanMode });
    }
    const inserted = addRecentPhrasesBatch(req.patient.id, cleanItems);
    return res.status(201).json({ count: inserted.length, phrases: inserted });
  } catch (err: any) {
    console.error("Error batch-syncing phrases:", err);
    return res.status(500).json({ error: "Failed to batch-sync phrases" });
  }
});

app.delete("/api/phrases/:id", authenticateToken, (req: any, res) => {
  try {
    const { id } = req.params;
    const info = deleteRecentPhrase(req.patient.id, id);
    if (Number(info.changes) === 0) {
      return res.status(404).json({ error: "Phrase not found" });
    }
    return res.json({ success: true, message: `Phrase ${id} deleted` });
  } catch (err: any) {
    console.error("Error deleting phrase:", err);
    return res.status(500).json({ error: "Failed to delete phrase" });
  }
});

app.delete("/api/phrases", authenticateToken, (req: any, res) => {
  try {
    clearRecentPhrases(req.patient.id);
    return res.json({ success: true, message: "All phrase history cleared" });
  } catch (err: any) {
    console.error("Error clearing phrases:", err);
    return res.status(500).json({ error: "Failed to clear phrases" });
  }
});

// --- Quick Morse & Assistive Phrases ---
app.get("/api/quick-phrases", (req, res) => {
  try {
    const cached = publicDataCache.get("quick-phrases");
    if (cached) {
      res.setHeader("X-Cache", "HIT");
      return res.json(cached);
    }
    const phrases = getQuickPhrases();
    publicDataCache.set("quick-phrases", phrases);
    res.setHeader("X-Cache", "MISS");
    return res.json(phrases);
  } catch (err: any) {
    console.error("Error fetching quick phrases:", err);
    return res.status(500).json({ error: "Failed to fetch quick phrases" });
  }
});

app.post("/api/quick-phrases", authenticateToken, (req, res) => {
  try {
    const { label, morse, category } = req.body;
    if (!label || !morse) {
      return res.status(400).json({ error: "Label and morse pattern are required" });
    }
    const cleanLabel = sanitizeText(label, 100);
    const cleanMorse = sanitizeText(morse, 100);
    if (!cleanLabel || !cleanMorse) {
      return res.status(400).json({ error: "Valid non-empty label and morse pattern are required" });
    }
    const cleanCategory = category ? sanitizeText(category, 50) : undefined;
    const newQuick = addQuickPhrase(cleanLabel, cleanMorse, cleanCategory || undefined);
    publicDataCache.invalidate("quick-phrases");
    return res.status(201).json(newQuick);
  } catch (err: any) {
    console.error("Error adding quick phrase:", err);
    return res.status(500).json({ error: "Failed to add quick phrase" });
  }
});

app.delete("/api/quick-phrases/:id", authenticateToken, (req, res) => {
  try {
    const { id } = req.params;
    const info = deleteQuickPhrase(id);
    if (Number(info.changes) === 0) {
      return res.status(404).json({ error: "Quick phrase not found" });
    }
    publicDataCache.invalidate("quick-phrases");
    return res.json({ success: true, message: `Quick phrase ${id} deleted` });
  } catch (err: any) {
    console.error("Error deleting quick phrase:", err);
    return res.status(500).json({ error: "Failed to delete quick phrase" });
  }
});

// --- TTS Categories & Phrases ---
app.get("/api/categories", (req, res) => {
  try {
    const cached = publicDataCache.get("categories");
    if (cached) {
      res.setHeader("X-Cache", "HIT");
      return res.json(cached);
    }
    const categories = getCategoriesWithPhrases();
    publicDataCache.set("categories", categories);
    res.setHeader("X-Cache", "MISS");
    return res.json(categories);
  } catch (err: any) {
    console.error("Error fetching categories:", err);
    return res.status(500).json({ error: "Failed to fetch categories" });
  }
});

app.post("/api/categories", authenticateToken, (req, res) => {
  try {
    const { name } = req.body;
    if (!name) {
      return res.status(400).json({ error: "Category name is required" });
    }
    const cleanName = sanitizeText(name, 100);
    if (!cleanName) {
      return res.status(400).json({ error: "Category name cannot be empty" });
    }
    if (getCategoryByName(cleanName)) {
      return res.status(409).json({ error: "Category already exists" });
    }
    const newCat = addCategory(cleanName);
    publicDataCache.invalidate("categories");
    return res.status(201).json(newCat);
  } catch (err: any) {
    console.error("Error adding category:", err);
    return res.status(500).json({ error: "Failed to add category" });
  }
});

app.post("/api/categories/:id/phrases", authenticateToken, (req, res) => {
  try {
    const rawId = typeof req.params.id === "string" ? req.params.id.trim() : "";
    const categoryId = /^\d+$/.test(rawId) ? Number(rawId) : NaN;
    const { text } = req.body;
    if (!text || !Number.isSafeInteger(categoryId) || categoryId < 1) {
      return res.status(400).json({ error: "Valid category ID and phrase text are required" });
    }
    const cleanText = sanitizeText(text, 500);
    if (!cleanText) {
      return res.status(400).json({ error: "Phrase text cannot be empty" });
    }
    if (!getCategoryById(categoryId)) {
      return res.status(404).json({ error: "Category not found" });
    }
    const result = addPhraseToCategory(categoryId, cleanText);
    publicDataCache.invalidate("categories");
    return res.status(201).json(result);
  } catch (err: any) {
    console.error("Error adding phrase to category:", err);
    return res.status(500).json({ error: "Failed to add phrase to category" });
  }
});

// --- User Settings ---
app.get("/api/settings", (req, res) => {
  try {
    const cached = publicDataCache.get("settings");
    if (cached) {
      res.setHeader("X-Cache", "HIT");
      return res.json(cached);
    }
    const settings = getSettings();
    publicDataCache.set("settings", settings);
    res.setHeader("X-Cache", "MISS");
    return res.json(settings);
  } catch (err: any) {
    console.error("Error fetching settings:", err);
    return res.status(500).json({ error: "Failed to fetch settings" });
  }
});

app.put("/api/settings", authenticateToken, (req, res) => {
  try {
    const { key, value } = req.body;
    if (!key || value === undefined) {
      return res.status(400).json({ error: "Key and value are required" });
    }
    const cleanKey = sanitizeText(key, 100);
    const cleanValue = sanitizeText(String(value), 500);
    if (!cleanKey) {
      return res.status(400).json({ error: "Valid setting key is required" });
    }
    const updated = updateSetting(cleanKey, cleanValue);
    publicDataCache.invalidate("settings");
    return res.json(updated);
  } catch (err: any) {
    console.error("Error updating setting:", err);
    return res.status(500).json({ error: "Failed to update setting" });
  }
});

// --- User Registration / Signup ---
app.post("/api/auth/register", authRateLimiter, (req, res) => {
  try {
    const {
      email,
      password,
      name,
      age,
      medical_id,
      caregiver_name,
      caregiver_phone,
      emergency_email
    } = req.body;

    if (!email || !password || !name) {
      return res.status(400).json({ error: "Email, password, and full name are required." });
    }

    const cleanEmail = sanitizeText(email, 150).toLowerCase();
    const cleanName = sanitizeText(name, 100);
    if (!cleanName) {
      return res.status(400).json({ error: "Please enter a valid full name." });
    }

    // Email format validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }

    // Password strength check
    const strengthError = validatePasswordStrength(String(password));
    if (strengthError) {
      return res.status(400).json({ error: strengthError });
    }

    // Check duplicate email (case-insensitive)
    const existing = getPatientByEmail(cleanEmail);
    if (existing) {
      return res.status(409).json({ error: "An account with this email address already exists." });
    }

    const cleanAge = age !== undefined && age !== null && age !== ""
      ? Math.round(clampNumber(age, 0, 0, 150))
      : undefined;

    // Hash password and store in SQLite
    const passwordHash = hashPassword(password);
    const patient = createPatient(
      cleanEmail,
      passwordHash,
      cleanName,
      cleanAge,
      medical_id ? sanitizeText(medical_id, 100) : "",
      caregiver_name ? sanitizeText(caregiver_name, 100) : "",
      caregiver_phone ? sanitizeText(caregiver_phone, 50) : "",
      emergency_email ? sanitizeText(emergency_email, 150) : ""
    );

    return res.status(201).json(patient);
  } catch (err: any) {
    console.error("Registration error:", err);
    return res.status(500).json({ error: "Failed to register account." });
  }
});

// --- Patient Authentication / Login ---
app.post("/api/auth/login", authRateLimiter, (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are required." });
    }

    const emailKey = String(email).trim().toLowerCase();
    const lockState = failedLoginAttempts.get(emailKey);
    if (lockState && lockState.lockedUntil > Date.now()) {
      const retrySec = Math.max(1, Math.ceil((lockState.lockedUntil - Date.now()) / 1000));
      res.setHeader("Retry-After", retrySec.toString());
      return res.status(429).json({
        error: "Account temporarily locked due to too many failed login attempts. Please try again later."
      });
    }

    const recordLoginFailure = () => {
      const prev = failedLoginAttempts.get(emailKey) || { count: 0, lockedUntil: 0 };
      const nextCount = prev.count + 1;
      const lockedUntil = nextCount >= MAX_LOGIN_FAILURES ? Date.now() + ACCOUNT_LOCKOUT_MS : 0;
      failedLoginAttempts.set(emailKey, { count: nextCount, lockedUntil });
      if (lockedUntil > 0) {
        auditLog("ACCOUNT_LOCKED", { emailKey, attempts: nextCount, requestId: (req as any).requestId });
      }
    };

    const patient = getPatientByEmail(emailKey) as any;
    if (!patient) {
      recordLoginFailure();
      auditLog("LOGIN_FAILED", { reason: "unknown_account", requestId: (req as any).requestId });
      return res.status(401).json({ error: "Invalid credentials. Incorrect email or password." });
    }

    // Secure verification
    const isCorrect = verifyPassword(password, patient.password);
    if (!isCorrect) {
      recordLoginFailure();
      auditLog("LOGIN_FAILED", { patientId: patient.id, reason: "invalid_password", requestId: (req as any).requestId });
      return res.status(401).json({ error: "Invalid credentials. Incorrect email or password." });
    }

    failedLoginAttempts.delete(emailKey);

    // Transparently upgrade legacy password hashes to PBKDF2-HMAC-SHA512
    if (!String(patient.password).startsWith("pbkdf2$")) {
      updatePatientPassword(patient.id, hashPassword(password));
    }

    // Create session token (expires in 24 hours)
    const token = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    createSession(patient.id, token, expiresAt);
    auditLog("LOGIN_SUCCESS", { patientId: patient.id, requestId: (req as any).requestId });

    const { password: _, ...safePatient } = patient;
    return res.json({
      ...safePatient,
      sessionToken: token
    });
  } catch (err: any) {
    console.error("Error authenticating patient:", err);
    return res.status(500).json({ error: "Authentication failed." });
  }
});

// --- Fetch Logged-in Patient Profile (Me) ---
app.get("/api/auth/me", authenticateToken, (req: any, res) => {
  return res.json(req.patient);
});

// --- Fetch Patient Activity Summary ---
app.get("/api/auth/summary", authenticateToken, (req: any, res) => {
  try {
    const summary = getPatientActivitySummary(Number(req.patient.id));
    return res.json(summary);
  } catch (err: any) {
    console.error("Error fetching patient activity summary:", err);
    return res.status(500).json({ error: "Failed to fetch activity summary." });
  }
});

// --- Logout and Destroy Session ---
app.post("/api/auth/logout", (req, res) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (token) {
      deleteSession(token);
    }
    return res.json({ success: true, message: "Logged out successfully." });
  } catch (err: any) {
    console.error("Logout API request error:", err);
    return res.status(500).json({ error: "Logout failed." });
  }
});

// --- Logout All Devices ---
app.post("/api/auth/logout-all", authenticateToken, (req: any, res) => {
  try {
    deleteAllPatientSessions(Number(req.patient.id));
    auditLog("LOGOUT_ALL", { patientId: req.patient.id, requestId: req.requestId });
    return res.json({ success: true, message: "All active sessions revoked." });
  } catch (err: any) {
    console.error("Logout-all API error:", err);
    return res.status(500).json({ error: "Failed to revoke sessions." });
  }
});

// --- Delete Patient Account (Right to Erasure) ---
app.delete("/api/auth/account", authenticateToken, authRateLimiter, (req: any, res) => {
  try {
    const password = req.body?.password;
    if (!password) {
      return res.status(400).json({ error: "Current password is required to delete your account." });
    }
    const patientRecord = getPatientById(Number(req.patient.id));
    if (!patientRecord || !verifyPassword(String(password), String(patientRecord.password))) {
      return res.status(401).json({ error: "Current password is incorrect." });
    }
    const deleted = deletePatientAccount(Number(req.patient.id));
    if (!deleted) {
      return res.status(404).json({ error: "Patient account not found." });
    }
    auditLog("ACCOUNT_DELETED", { patientId: req.patient.id, requestId: req.requestId });
    return res.json({ success: true, message: "Patient account and associated data deleted." });
  } catch (err: any) {
    console.error("Delete account error:", err);
    return res.status(500).json({ error: "Failed to delete account." });
  }
});

// --- Authenticated Password Change ---
app.post("/api/auth/change-password", authenticateToken, authRateLimiter, (req: any, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: "Current password and new password are required." });
    }

    const strengthError = validatePasswordStrength(String(newPassword));
    if (strengthError) {
      return res.status(400).json({ error: strengthError });
    }

    const patientRecord = getPatientById(Number(req.patient.id));
    if (!patientRecord || !verifyPassword(String(currentPassword), String(patientRecord.password))) {
      auditLog("PASSWORD_CHANGE_FAILED", { patientId: req.patient.id, requestId: req.requestId });
      return res.status(401).json({ error: "Current password is incorrect." });
    }

    const newHash = hashPassword(String(newPassword));
    updatePatientPassword(Number(req.patient.id), newHash);
    deleteAllPatientSessions(Number(req.patient.id));

    const newToken = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    createSession(Number(req.patient.id), newToken, expiresAt);
    auditLog("PASSWORD_CHANGED", { patientId: req.patient.id, requestId: req.requestId });

    return res.json({
      success: true,
      message: "Password changed successfully. Other sessions have been revoked.",
      sessionToken: newToken
    });
  } catch (err: any) {
    console.error("Change password error:", err);
    return res.status(500).json({ error: "Failed to change password." });
  }
});

// --- Forgot Password OTP Request ---
app.post("/api/auth/forgot-password", otpRateLimiter, (req, res) => {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ error: "Email address is required." });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const patient = getPatientByEmail(cleanEmail);
    if (!patient) {
      return res.status(404).json({ error: "No patient account found with this email address." });
    }

    // Generate 6-digit OTP code using CSPRNG
    const otp = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString(); // 15 mins expiry
    createPasswordReset(cleanEmail, otp, expiresAt);
    otpAttempts.delete(cleanEmail);

    // Conspicuously log the OTP in server console
    console.log("\n✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️");
    console.log(`✉️ PASSWORD RESET OTP FOR ${email}: ${otp}`);
    console.log(`✉️ EXPIRES AT: ${new Date(expiresAt).toLocaleTimeString()}`);
    console.log("✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️✉️\n");

    // Returning the OTP to the browser is a convenience for local development
    // only; in production it would let anyone reset any account. A demo deploy
    // with no email service can opt in explicitly with EXPOSE_RESET_OTP=true.
    const exposeOtp = process.env.NODE_ENV !== "production" || process.env.EXPOSE_RESET_OTP === "true";
    return res.json({
      success: true,
      message: exposeOtp
        ? "Password reset OTP code generated."
        : "Password reset code generated. Ask your administrator for the code from the server log.",
      ...(exposeOtp ? { devOtp: otp } : {})
    });
  } catch (err: any) {
    console.error("Forgot password request error:", err);
    return res.status(500).json({ error: "Failed to dispatch recovery code." });
  }
});

// --- Reset Password with OTP ---
app.post("/api/auth/reset-password", authRateLimiter, (req, res) => {
  try {
    const { email, otp, newPassword } = req.body;
    if (!email || !otp || !newPassword) {
      return res.status(400).json({ error: "Email, OTP verification code, and new password are required." });
    }

    const emailKey = String(email).trim().toLowerCase();
    const reset = getPasswordReset(emailKey) as any;
    if (!reset || !safeEqualString(String(reset.token), String(otp))) {
      const attempts = (otpAttempts.get(emailKey) || 0) + 1;
      if (attempts >= MAX_OTP_ATTEMPTS && reset) {
        deletePasswordReset(emailKey);
        otpAttempts.delete(emailKey);
        auditLog("OTP_INVALIDATED_MAX_ATTEMPTS", { emailKey, requestId: (req as any).requestId });
        return res.status(400).json({ error: "Too many invalid OTP attempts. Please request a new recovery code." });
      }
      otpAttempts.set(emailKey, attempts);
      return res.status(400).json({ error: "Invalid OTP code. Please double check and try again." });
    }

    // Check expiry
    if (new Date(reset.expires_at) < new Date()) {
      deletePasswordReset(emailKey);
      otpAttempts.delete(emailKey);
      return res.status(400).json({ error: "OTP verification code has expired. Please request a new code." });
    }

    // Password validation check
    const strengthError = validatePasswordStrength(String(newPassword));
    if (strengthError) {
      return res.status(400).json({ error: strengthError });
    }

    const patient = getPatientByEmail(emailKey) as any;
    if (!patient) {
      return res.status(404).json({ error: "Associated patient account not found." });
    }

    // Hash password, clear OTP, and revoke active sessions atomically
    const hash = hashPassword(newPassword);
    completePasswordResetTransaction(patient.id, emailKey, hash);
    otpAttempts.delete(emailKey);
    failedLoginAttempts.delete(emailKey);

    return res.json({ success: true, message: "Password updated successfully. You can now log in." });
  } catch (err: any) {
    console.error("Reset password error:", err);
    return res.status(500).json({ error: "Failed to update security password." });
  }
});

// --- Save Patient Profile Details ---
app.post("/api/auth/profile", authenticateToken, (req: any, res) => {
  try {
    const {
      name,
      age,
      medical_id,
      caregiver_name,
      caregiver_phone,
      emergency_email,
      tts_speed,
      blink_threshold,
      commit_delay
    } = req.body;

    if (!name) {
      return res.status(400).json({ error: "Name is required." });
    }

    const cleanName = sanitizeText(name, 100);
    if (!cleanName) {
      return res.status(400).json({ error: "Name cannot be empty." });
    }
    const cleanMedicalId = medical_id ? sanitizeText(medical_id, 100) : "";
    const cleanCaregiverName = caregiver_name ? sanitizeText(caregiver_name, 100) : "";
    const cleanCaregiverPhone = caregiver_phone ? sanitizeText(caregiver_phone, 50) : "";
    const cleanEmergencyEmail = emergency_email ? sanitizeText(emergency_email, 150) : "";

    // Always update the patient who owns the session token — never an id from
    // the request body, which would let one patient overwrite another's profile.
    const updated = updatePatientProfile(
      Number(req.patient.id),
      cleanName,
      Math.round(clampNumber(age, 0, 0, 150)),
      cleanMedicalId,
      cleanCaregiverName,
      cleanCaregiverPhone,
      cleanEmergencyEmail,
      clampNumber(tts_speed, 1.0, 0.5, 2.0),
      clampNumber(blink_threshold, 0.18, 0.05, 0.5),
      Math.round(clampNumber(commit_delay, 1800, 200, 10000))
    );

    const { password: _, ...safePatient } = updated as any;
    return res.json(safePatient);
  } catch (err: any) {
    console.error("Error saving patient profile:", err);
    return res.status(500).json({ error: "Failed to update profile settings." });
  }
});

// --- Caregiver Support & Feedback Form ---
app.post("/api/support", supportRateLimiter, (req, res) => {
  try {
    const { name, email, message } = req.body;
    if (!name || !email || !message) {
      return res.status(400).json({ error: "All fields (name, email, message) are required." });
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }
    const cleanName = sanitizeText(name, 100);
    const cleanEmail = sanitizeText(email, 150);
    const cleanMessage = sanitizeText(message, 2000);
    if (!cleanName || !cleanEmail || !cleanMessage) {
      return res.status(400).json({ error: "Valid non-empty name, email, and message are required." });
    }
    const request = createSupportRequest(cleanName, cleanEmail, cleanMessage);
    return res.status(201).json(request);
  } catch (err: any) {
    console.error("Support feedback submission error:", err);
    return res.status(500).json({ error: "Failed to record support message." });
  }
});

app.get("/api/support", authenticateToken, (req, res) => {
  try {
    const limit = parsePositiveLimit(req.query.limit, 50, 100);
    const requests = getSupportRequests(limit);
    return res.json(requests);
  } catch (err: any) {
    console.error("Error fetching support requests:", err);
    return res.status(500).json({ error: "Failed to fetch support logs." });
  }
});

// --- SOS Emergency Distress Signal ---
app.post("/api/emergency/sos", sosRateLimiter, optionalAuth, (req: any, res) => {
  try {
    const { message, latitude, longitude } = req.body;
    // Only associate a patient ID from a verified session token (prevents unauthenticated spoofing)
    const resolvedPatientId = req.patient?.id ? Number(req.patient.id) : null;

    const rawIdemKey = typeof req.headers["idempotency-key"] === "string"
      ? sanitizeText(req.headers["idempotency-key"], 128)
      : "";
    const idemCacheKey = rawIdemKey ? `sos:${resolvedPatientId ?? "anon"}:${rawIdemKey}` : "";
    if (idemCacheKey) {
      const cached = sosIdempotencyCache.get(idemCacheKey);
      if (cached) {
        res.setHeader("Idempotent-Replayed", "true");
        return res.status(200).json(cached);
      }
    }

    const lat = latitude !== undefined && latitude !== null && latitude !== "" ? Number(latitude) : 0;
    const lng = longitude !== undefined && longitude !== null && longitude !== "" ? Number(longitude) : 0;

    // Validate geographic coordinate boundaries (-90 <= lat <= 90, -180 <= lng <= 180)
    if (
      typeof latitude === "boolean" ||
      typeof longitude === "boolean" ||
      !Number.isFinite(lat) ||
      lat < -90 ||
      lat > 90 ||
      !Number.isFinite(lng) ||
      lng < -180 ||
      lng > 180
    ) {
      return res.status(400).json({
        error: "Invalid geographic coordinates. Latitude must be between -90 and 90, longitude between -180 and 180."
      });
    }

    const cleanMessage = sanitizeText(message, 500) || "SOS Assistance Required";

    // Conspicuously log distress beacon in server output
    console.log("\n🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨");
    console.log(`🚨 EMERGENCY DISTRESS SIGNAL RECEIVED AT ${new Date().toLocaleTimeString()}`);
    console.log(`🚨 PATIENT ID: ${resolvedPatientId || "GUEST"}`);
    console.log(`🚨 MESSAGE: "${cleanMessage}"`);
    console.log(`🚨 POSITION: Latitude ${lat}, Longitude ${lng}`);
    console.log("🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨🚨\n");

    const result = createSosAlert(
      resolvedPatientId,
      cleanMessage,
      lat,
      lng
    );

    if (idemCacheKey) {
      sosIdempotencyCache.set(idemCacheKey, result);
    }
    auditLog("SOS_CREATED", { alertId: result.id, patientId: resolvedPatientId, requestId: req.requestId });

    return res.status(201).json(result);
  } catch (err: any) {
    console.error("Error logging emergency SOS:", err);
    return res.status(500).json({ error: "Failed to dispatch SOS alert signal" });
  }
});

app.patch("/api/emergency/sos/:id/acknowledge", authenticateToken, (req: any, res) => {
  try {
    const alertId = parseInt(req.params.id, 10);
    if (!Number.isFinite(alertId) || alertId < 1) {
      return res.status(400).json({ error: "Valid SOS alert ID is required." });
    }
    const updated = acknowledgeSosAlert(alertId, Number(req.patient.id));
    if (!updated) {
      return res.status(404).json({ error: "SOS alert not found." });
    }
    return res.json(updated);
  } catch (err: any) {
    console.error("Error acknowledging SOS alert:", err);
    return res.status(500).json({ error: "Failed to acknowledge SOS alert." });
  }
});

app.get("/api/emergency/sos", authenticateToken, (req: any, res) => {
  try {
    const limit = parsePositiveLimit(req.query.limit, 10, 50);
    const rawStatus = typeof req.query.status === "string" ? sanitizeText(req.query.status, 20).toUpperCase() : "";
    const statusFilter = rawStatus === "ACTIVE" || rawStatus === "ACKNOWLEDGED" ? rawStatus : undefined;
    const alerts = getRecentSosAlerts(Number(req.patient.id), limit, statusFilter);
    return res.json(alerts);
  } catch (err: any) {
    console.error("Error fetching SOS logs:", err);
    return res.status(500).json({ error: "Failed to fetch distress log history" });
  }
});

// --- Remote Camera Pairing Session API ---

interface RemoteSession {
  code: string;
  createdAt: number;
  laptopRes?: any;
  deviceConnected: boolean;
  lastDeviceActivityAt?: number;
}

const remoteSessions = new Map<string, RemoteSession>();
const MAX_REMOTE_SESSIONS = 1000;

function sendRemoteStreamEvent(session: RemoteSession, event: object): void {
  if (!session.laptopRes) return;
  try {
    session.laptopRes.write(`data: ${JSON.stringify(event)}\n\n`);
  } catch (error) {
    console.warn("Could not write to remote session stream:", error);
    session.laptopRes = undefined;
  }
}

const remotePresenceTimer = setInterval(() => {
  for (const session of remoteSessions.values()) {
    if (session.deviceConnected && !isRemoteDeviceConnected(session)) {
      session.deviceConnected = false;
      sendRemoteStreamEvent(session, { type: "status", connected: false });
    }
  }
}, 15000);
if (remotePresenceTimer.unref) remotePresenceTimer.unref();

// Cleanup stale sessions every 10 minutes (remove after 2 hours)
const remoteCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [code, session] of remoteSessions.entries()) {
    if (now - session.createdAt > 2 * 60 * 60 * 1000) {
      if (session.laptopRes) {
        try {
          session.laptopRes.end();
        } catch (e) { }
      }
      remoteSessions.delete(code);
    }
  }
}, 10 * 60 * 1000);
if (remoteCleanupTimer.unref) remoteCleanupTimer.unref();

app.get("/api/remote/session/info", (req, res) => {
  try {
    const ips: string[] = [];
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets)) {
      for (const net of nets[name] || []) {
        if (net.family === 'IPv4' && !net.internal) {
          ips.push(net.address);
        }
      }
    }
    return res.json({ ips, port: PORT });
  } catch (err) {
    console.error("Error retrieving network info:", err);
    return res.status(500).json({ error: "Failed to retrieve network info" });
  }
});

app.post("/api/remote/session/create", remoteCreateRateLimiter, (req, res) => {
  try {
    // Evict oldest session if map reaches capacity to prevent memory exhaustion
    if (remoteSessions.size >= MAX_REMOTE_SESSIONS) {
      const oldestKey = remoteSessions.keys().next().value;
      if (oldestKey) {
        const oldest = remoteSessions.get(oldestKey);
        if (oldest?.laptopRes) {
          try { oldest.laptopRes.end(); } catch { }
        }
        remoteSessions.delete(oldestKey);
      }
    }

    let code = "";
    // Keep generating with CSPRNG until unique
    do {
      code = crypto.randomInt(100000, 1000000).toString();
    } while (remoteSessions.has(code));

    remoteSessions.set(code, {
      code,
      createdAt: Date.now(),
      deviceConnected: false
    });

    return res.json({ code });
  } catch (err) {
    console.error("Error creating remote pairing session:", err);
    return res.status(500).json({ error: "Failed to create remote pairing session" });
  }
});

app.get("/api/remote/session/validate", (req, res) => {
  try {
    const { code } = req.query;
    if (!code || typeof code !== "string" || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ error: "A valid six-digit pairing session code is required" });
    }

    const session = remoteSessions.get(code);
    if (!session) {
      return res.status(404).json({ error: "Pairing code invalid or expired" });
    }

    return res.json({
      success: true,
      deviceConnected: isRemoteDeviceConnected(session),
    });
  } catch (err) {
    console.error("Error validating remote session:", err);
    return res.status(500).json({ error: "Failed to validate session" });
  }
});

app.get("/api/remote/session/stream", (req, res) => {
  const { code } = req.query;
  if (!code || typeof code !== "string" || !/^\d{6}$/.test(code)) {
    return res.status(400).json({ error: "A valid six-digit session code is required" });
  }

  const session = remoteSessions.get(code);
  if (!session) {
    return res.status(404).json({ error: "Session not found or expired" });
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  // Replace any stale SSE receiver stream on this pairing code cleanly
  if (session.laptopRes && session.laptopRes !== res) {
    try {
      session.laptopRes.end();
    } catch {
      // Ignore closed stream errors
    }
  }
  session.laptopRes = res;

  // Send current connection status
  sendRemoteStreamEvent(session, {
    type: "status",
    connected: isRemoteDeviceConnected(session),
  });

  // Setup keep-alive ping
  const pingInterval = setInterval(() => {
    sendRemoteStreamEvent(session, { type: "ping" });
  }, 20000);
  if (pingInterval.unref) pingInterval.unref();

  req.on("close", () => {
    clearInterval(pingInterval);
    if (session.laptopRes === res) {
      session.laptopRes = undefined;
    }
  });
});

app.post("/api/remote/session/send", (req, res) => {
  try {
    const parsed = parseRemoteEventRequest(req.body);
    if (parsed.ok === false) {
      return res.status(400).json({ error: parsed.error });
    }
    const { code, type, value } = parsed.event;

    const session = remoteSessions.get(code);
    if (!session) {
      return res.status(404).json({ error: "Session not found or expired" });
    }

    if (type === "connected") {
      session.deviceConnected = value;
      session.lastDeviceActivityAt = value ? Date.now() : undefined;
    } else if (type === "heartbeat") {
      const wasConnected = isRemoteDeviceConnected(session);
      session.deviceConnected = true;
      session.lastDeviceActivityAt = Date.now();
      if (!wasConnected) {
        sendRemoteStreamEvent(session, { type: "status", connected: true });
      }
      return res.json({ success: true });
    }

    const safeValue = typeof value === "string" ? sanitizeText(value, 500) : value;

    sendRemoteStreamEvent(session, { type, value: safeValue });

    return res.json({ success: true });
  } catch (err) {
    console.error("Error forwarding remote event:", err);
    return res.status(500).json({ error: "Failed to forward event to laptop" });
  }
});

// --- AI Smart Phrase Expansion / Completion ---
function runLocalCompletion(text: string): { expanded: string; suggestions: string[] } {
  const cleanText = (str: string) => str.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
  const cleaned = cleanText(text);

  let expanded = text;
  const matchedPhrase = completionModel.corpus.find(
    (p) => p.clean.startsWith(cleaned) || p.clean.includes(cleaned)
  );
  if (matchedPhrase) {
    expanded = matchedPhrase.original;
  } else {
    expanded = text.charAt(0).toUpperCase() + text.slice(1);
    if (!expanded.endsWith('.') && !expanded.endsWith('?') && !expanded.endsWith('!')) {
      expanded += '.';
    }
  }

  const tokens = cleaned.split(/\s+/).filter((t) => t.length > 0);
  let suggestions: string[] = [];

  if (tokens.length > 0) {
    const lastWord = tokens[tokens.length - 1];
    const transitions = (completionModel.transitions as Record<string, { word: string; prob: number }[]>)[lastWord];
    if (transitions && transitions.length > 0) {
      suggestions = transitions.slice(0, 3).map((t) => t.word.toUpperCase());
    }
  }

  if (suggestions.length === 0) {
    suggestions = completionModel.starts.slice(0, 3).map((s) => s.word.toUpperCase());
  }

  return { expanded, suggestions };
}

const GEMINI_TIMEOUT_MS = 8000;

app.post("/api/ai/complete", aiRateLimiter, async (req, res) => {
  const { text, mode, context } = req.body;
  if (!text || typeof text !== "string") {
    return res.status(400).json({ error: "Missing text input" });
  }

  const safeText = sanitizeText(text, 500);
  if (!safeText) {
    return res.status(400).json({ error: "Missing text input" });
  }

  const ai = getGeminiClient();
  if (!ai) {
    return res.json(runLocalCompletion(safeText));
  }

  try {
    const prompt = `You are an AI assistant for Echolytix, a communication tool for individuals with speech/motor impairments.
The user provided this input text fragment via ${mode || "blink/gesture/morse"}: "${safeText}".
Context: ${context || "General assistance"}.

Provide:
1. "expanded": A clear, natural, polite 1-sentence phrasing suitable for Text-to-Speech speaking aloud.
2. "suggestions": An array of 3 short relevant phrase completions or next words they might want to say.

Return ONLY a valid JSON object matching this schema:
{
  "expanded": "string",
  "suggestions": ["string", "string", "string"]
}`;

    const timeoutPromise = new Promise<never>((_, reject) => {
      const timer = setTimeout(() => reject(new Error("Gemini API timeout")), GEMINI_TIMEOUT_MS);
      if (timer.unref) timer.unref();
    });

    const response = await Promise.race([
      ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
        }
      }),
      timeoutPromise
    ]);

    const resultText = response.text || "{}";
    const parsed = JSON.parse(resultText) as Record<string, unknown>;
    const expanded = typeof parsed?.expanded === "string" ? sanitizeText(parsed.expanded, 500) : "";
    const suggestions = Array.isArray(parsed?.suggestions)
      ? parsed.suggestions
          .filter((item): item is string => typeof item === "string")
          .map((item) => sanitizeText(item, 120))
          .filter(Boolean)
          .slice(0, 3)
      : [];

    return res.json({
      expanded: expanded || safeText,
      suggestions: suggestions.length > 0 ? suggestions : [safeText + " PLEASE", safeText + " THANK YOU"]
    });
  } catch (err: any) {
    console.warn("Gemini AI failed or timed out, falling back to local model:", err?.message || err);
    return res.json({
      ...runLocalCompletion(safeText),
      fallback: true
    });
  }
});

// Start Express Server with Vite middleware in dev or static files in production
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          const normalized = filePath.replace(/\\/g, "/");
          if (normalized.endsWith("/index.html")) {
            res.setHeader("Cache-Control", "no-cache");
          } else if (normalized.includes("/assets/")) {
            res.setHeader("Cache-Control", "public, max-age=604800, immutable");
          } else if (normalized.includes("/models/") || normalized.includes("/wasm/")) {
            res.setHeader("Cache-Control", "public, max-age=86400");
          }
        }
      })
    );
    app.get("/{*splat}", (req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  // Global JSON Error Handler (catches malformed JSON bodies & oversized payloads cleanly via RFC 9457)
  app.use((err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err?.type === "entity.too.large") {
      return sendProblem(res, 413, "Payload Too Large", "Request payload exceeds 64kb limit.", req);
    }
    if (err instanceof SyntaxError && "body" in err) {
      return sendProblem(res, 400, "Bad Request", "Malformed JSON request body.", req);
    }
    console.error(`[Error] ${(req as any).requestId || "-"} Unhandled server error:`, err);
    return sendProblem(res, err?.status || 500, "Internal Server Error", "Internal server error.", req);
  });

  const server = app.listen(PORT, () => {
    console.log(`Echolytix Server & Database running locally on http://localhost:${PORT}`);
    // Retrieve and log local Wi-Fi IP address
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets)) {
      for (const net of nets[name] || []) {
        if (net.family === 'IPv4' && !net.internal) {
          console.log(`Access on your mobile device / local network: http://${net.address}:${PORT}`);
        }
      }
    }
  });

  // Graceful Shutdown Lifecycle (closes SSE streams, HTTP server, and SQLite WAL cleanly)
  let isShuttingDown = false;
  const shutdown = (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`[Lifecycle] Received ${signal}. Shutting down gracefully...`);

    for (const [, session] of remoteSessions.entries()) {
      if (session.laptopRes) {
        try {
          session.laptopRes.end();
        } catch {
          // Ignore closed stream errors
        }
      }
    }
    remoteSessions.clear();

    const forceExitTimer = setTimeout(() => {
      closeDatabase();
      process.exit(0);
    }, 5000);
    if (forceExitTimer.unref) forceExitTimer.unref();

    server.close(() => {
      clearTimeout(forceExitTimer);
      closeDatabase();
      process.exit(0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

startServer();
