import fs from 'node:fs';
import path from 'node:path';

function loadEnv() {
  const file = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Z0-9_]*)\s*=\s*(.*)$/i);
    if (!m) continue;
    if (process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].trim().replace(/^(["'])(.*)\1$/, '$2');
  }
}
loadEnv();

const num = (k, d) => (process.env[k] === undefined || process.env[k] === '' || isNaN(+process.env[k]) ? d : +process.env[k]);
const bool = (k, d) => (process.env[k] === undefined ? d : /^(1|true|yes|on)$/i.test(process.env[k]));
const list = (k) => (process.env[k] || '').split(/[,\s]+/).filter(Boolean);
/** RESTART_ALLOW holds whole commands, so entries are separated by ';' instead of ','. */
const semis = (k) => (process.env[k] || '').split(';').map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
const some = (k, d) => (list(k).length ? list(k) : d);

/** LOG_SOURCES entry: `name=journal:unit` | `name=pm2:app` | `name=file:/abs/path`. */
function logSource(entry) {
  const eq = entry.indexOf('=');
  if (eq < 1) return null;
  const name = entry.slice(0, eq).trim();
  const rest = entry.slice(eq + 1).trim();
  const colon = rest.indexOf(':');
  if (!/^[A-Za-z0-9._-]{1,40}$/.test(name) || colon < 0) return null;
  const kind = rest.slice(0, colon).toLowerCase();
  const target = rest.slice(colon + 1).trim();
  if (!['journal', 'pm2', 'file'].includes(kind) || !target) return null;
  return { name, kind, target };
}

export const cfg = {
  port: num('PORT', 4180),
  bind: process.env.BIND_HOST || '0.0.0.0',
  publicUrl: (process.env.PUBLIC_URL || `http://localhost:${num('PORT', 4180)}`).replace(/\/+$/, ''),
  dbPath: process.env.DB_PATH || path.resolve('data/monitor.db'),

  password: process.env.PASSWORD || 'admin',
  sessionSecret: process.env.SESSION_SECRET || '',
  // Express "trust proxy": loopback fits Caddy/nginx on the same box. Set a number (hops) or
  // a subnet if the proxy lives elsewhere, or false when the app is reached directly.
  trustProxy: (() => {
    const v = (process.env.TRUST_PROXY ?? 'loopback').trim();
    if (/^(true|false)$/i.test(v)) return /^true$/i.test(v);
    return /^\d+$/.test(v) ? +v : v;
  })(),
  sessionHours: num('SESSION_HOURS', 72),

  metricsIntervalSec: num('METRICS_INTERVAL_SEC', 30),
  checkIntervalSec: num('CHECK_INTERVAL_SEC', 60),
  // Spread checks across their interval, and cap how many run at once (small hubs: 1/8-OCPU VMs).
  checkJitter: bool('CHECK_JITTER', true),
  checkConcurrency: num('CHECK_CONCURRENCY', 16),
  statusCacheSec: num('STATUS_CACHE_SEC', 30),
  retentionDays: num('RETENTION_DAYS', 7),

  agentKeys: list('AGENT_API_KEYS'),

  cpuWarnPct: num('CPU_WARN_PCT', 90),
  memWarnPct: num('MEM_WARN_PCT', 90),
  diskWarnPct: num('DISK_WARN_PCT', 90),
  loadWarnFactor: num('LOAD_WARN_FACTOR', 2),
  warnStreak: num('WARN_STREAK', 3),
  sslWarnDays: num('SSL_WARN_DAYS', 14),

  cooldownMin: num('ALERT_COOLDOWN_MIN', 30),
  telegramOn: true, // the switches on the Integrations page
  emailOn: true,
  telegramToken: process.env.TELEGRAM_BOT_TOKEN || '',
  telegramChats: list('TELEGRAM_CHAT_IDS'),
  telegramOwners: list('TELEGRAM_OWNER_IDS'),
  telegramApi: (process.env.TELEGRAM_API_ROOT || 'https://api.telegram.org').replace(/\/+$/, ''),
  dailySummary: bool('DAILY_SUMMARY', true),
  summaryHour: num('SUMMARY_HOUR', 8),

  aiProvider: (process.env.AI_PROVIDER || 'none').toLowerCase(),
  apiKey: process.env.AI_API_KEY || process.env.OPENAI_API_KEY || '',
  aiModel: process.env.AI_MODEL || 'gpt-4o-mini',
  // Language for the plain explanations and weekly summary, e.g. English, Hindi, or "Hinglish (Hindi in Latin letters)".
  aiLanguage: process.env.AI_LANGUAGE || 'English',
  // Hard cap on AI calls per day, so a flapping service can never run up a bill.
  aiDailyLimit: Math.max(num('AI_DAILY_LIMIT', 100), 0),
  weeklyDigest: bool('WEEKLY_DIGEST', true),
  aiBaseUrl: process.env.AI_BASE_URL || 'https://api.openai.com/v1',
  n8nUrl: process.env.N8N_URL || '',
  n8nKey: process.env.N8N_API_KEY || '',

  restartEnabled: bool('RESTART_ENABLED', true),
  restartAllow: semis('RESTART_ALLOW'),
  restartBins: some('RESTART_ALLOW_BINS', ['systemctl', 'service', 'pm2', 'docker']),
  restartVerbs: some('RESTART_ALLOW_VERBS', ['restart', 'start', 'reload', 'reload-or-restart', 'try-restart']),
  restartWaitSec: num('RESTART_WAIT_SEC', 15),
  restartRetries: num('RESTART_MAX_RETRIES', 3),
  restartCooldownMin: num('RESTART_COOLDOWN_MIN', 10),
  // Circuit breaker: across ALL monitors, no more restarts than this per rolling hour.
  restartMaxPerHour: Math.max(num('RESTART_MAX_PER_HOUR', 10), 1),

  backupEnabled: bool('BACKUP_ENABLED', true),

  securityEnabled: bool('SECURITY_ENABLED', true),
  securityIntervalSec: num('SECURITY_INTERVAL_SEC', 60),
  authLogSource: process.env.AUTH_LOG_SOURCE || '/var/log/auth.log',
  sshFailedLimit: num('SSH_FAILED_LIMIT', 10),
  sshFailedWindowMin: num('SSH_FAILED_WINDOW_MIN', 10),
  securityCooldownMin: num('SECURITY_COOLDOWN_MIN', 30),
  portScan: bool('PORT_SCAN_ENABLED', true),
  fail2banJails: list('FAIL2BAN_JAILS'),

  logEnabled: bool('LOG_ENABLED', true),
  logSources: semis('LOG_SOURCES').map(logSource).filter(Boolean),
  logMaxLines: Math.min(Math.max(num('LOG_MAX_LINES', 1000), 50), 5000),
  logStreamMax: Math.max(num('LOG_STREAM_MAX', 2), 1),
  logIdleMin: Math.max(num('LOG_IDLE_MIN', 10), 1),
  logPollMs: Math.max(num('LOG_POLL_MS', 1000), 250),

  resendKey: process.env.RESEND_API_KEY || '',
  resendBaseUrl: (process.env.RESEND_BASE_URL || 'https://api.resend.com').replace(/\/+$/, ''),
  emailFrom: process.env.ALERT_EMAIL_FROM || 'Pulse Monitor <onboarding@resend.dev>',
  emailTo: list('ALERT_EMAIL_TO'),
  emailTypes: list('ALERT_EMAIL_TYPES').map((s) => s.toLowerCase()),

  googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
  allowedEmails: list('ALLOWED_EMAILS').map((s) => s.toLowerCase()),
  passwordLogin: bool('PASSWORD_LOGIN', true),
  googleTokenUrl: process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token',

  // Clients: the name shown on client status pages, reports and alert emails; weekday of the weekly report (1 = Monday).
  brandName: process.env.BRAND_NAME || 'Pulse Monitor',
  weeklyReportDay: Math.min(Math.max(num('WEEKLY_REPORT_DAY', 1), 0), 6),

  pushPublic: process.env.VAPID_PUBLIC_KEY || '',
  pushPrivate: process.env.VAPID_PRIVATE_KEY || '',
  pushSubject: process.env.VAPID_SUBJECT || 'mailto@admin.local',
};
