#!/usr/bin/env node
/**
 * One-off: Holiday Social email (Dec 2026), sent through the Resend batch API.
 *
 * The recipient list and the HTML live OUTSIDE the repo and are passed in by
 * path. The CSV is PII: this script never prints an address, only counts.
 *
 *   node scripts/one-off/send-holiday-social.mjs \
 *     --csv <recipients.csv> --html <email.html> --log <sent-log.csv> \
 *     [--test a@b.com,c@d.com] [--dry-run] [--limit N]
 *
 * RESEND_API_KEY is read from the environment, falling back to
 * .env.production.local at the repo root. It is never printed.
 *
 * How it sends
 *   - POST /emails/batch, 100 messages per call, ONE message per recipient
 *     (each `to` is a single address; nobody is cc'd or bcc'd).
 *   - One batch every 90 seconds (about 4,000/hour).
 *   - 429s and 5xx/network errors are retried with backoff, always with the
 *     same Idempotency-Key, so a retry can never double-send.
 *
 * How it resumes
 *   - Every recipient is appended to the --log CSV with the Resend id and a
 *     status as soon as its batch returns.
 *   - On a rerun, anyone whose latest status is `sent` is skipped.
 *   - Anyone left `unknown` (Resend never answered) is replayed first, in the
 *     original grouping and with the original Idempotency-Key, so Resend
 *     de-duplicates if the first attempt did in fact go through.
 *   - A lock file next to the log stops two copies running at once.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ── the message ─────────────────────────────────────────────────────────────
const FROM = 'Adam from 704 Collective <hello@704collective.com>';
const REPLY_TO = 'hello@704collective.com';
const SUBJECT =
  'Holiday Social Saturday 2-5: free Baileys bar, spritz tasting, and people worth meeting';
const HEADERS = { 'List-Unsubscribe': '<mailto:hello@704collective.com?subject=Unsubscribe>' };
const CAMPAIGN = 'holiday_social_dec2026';
const TAGS = [{ name: 'campaign', value: CAMPAIGN }];

// ── pacing ──────────────────────────────────────────────────────────────────
const BATCH_SIZE = 100;
const BATCH_INTERVAL_MS = 90_000;
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_ATTEMPTS = 7;
const SUBCALL_PAUSE_MS = 1_000;
// A batch that Resend rejects is split to find the bad address. If more than
// this many single addresses are rejected inside one batch, the problem is the
// message, not the recipients, and the run stops.
const MAX_REJECTS_PER_BATCH = 5;

// The event starts Saturday Dec 12, 2026 at 2:00 PM Eastern. An invitation to
// it must not go out after that, whatever log file it is pointed at.
const SEND_NOT_AFTER = Date.parse('2026-12-12T19:00:00Z');

const RESEND_BATCH_URL = 'https://api.resend.com/emails/batch';
const LOG_HEADER = 'email,resend_id,status,batch,at,idem_key,error';

class FatalError extends Error {}

// ── args ────────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const args = { csv: null, html: null, log: null, test: null, dryRun: false, limit: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new FatalError(`${a} needs a value`);
      return v;
    };
    if (a === '--csv') args.csv = next();
    else if (a === '--html') args.html = next();
    else if (a === '--log') args.log = next();
    else if (a === '--test') args.test = next();
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--limit') {
      const n = Number(next());
      if (!Number.isInteger(n) || n < 1) throw new FatalError('--limit must be a positive integer');
      args.limit = n;
    } else throw new FatalError(`Unknown argument: ${a}`);
  }
  if (!args.html) throw new FatalError('--html is required');
  if (!args.test) {
    if (!args.csv) throw new FatalError('--csv is required');
    if (!args.log) throw new FatalError('--log is required');
  }
  return args;
}

// ── csv ─────────────────────────────────────────────────────────────────────
function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function csvField(value) {
  const s = String(value ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// ── recipients ──────────────────────────────────────────────────────────────
const EMAIL_RE =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,}$/;

function isValidEmail(email) {
  if (email.length < 6 || email.length > 254) return false;
  if (!EMAIL_RE.test(email)) return false;
  const local = email.slice(0, email.indexOf('@'));
  if (local.length > 64) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  return true;
}

/** Lowercase + trim, drop obvious invalids, dedupe. Returns addresses and counts only. */
function loadRecipients(csvPath) {
  const rows = parseCsv(fs.readFileSync(csvPath, 'utf8'));
  if (rows.length === 0) throw new FatalError('The CSV is empty');
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const emailCol = header.indexOf('email');
  if (emailCol === -1) throw new FatalError('The CSV has no "email" column');

  const seen = new Set();
  const emails = [];
  let total = 0;
  let blank = 0;
  let invalid = 0;
  let dupes = 0;
  for (const row of rows.slice(1)) {
    if (row.length === 1 && row[0].trim() === '') continue; // empty line
    total++;
    const email = String(row[emailCol] ?? '').trim().toLowerCase();
    if (!email) {
      blank++;
      continue;
    }
    if (!isValidEmail(email)) {
      invalid++;
      continue;
    }
    if (seen.has(email)) {
      dupes++;
      continue;
    }
    seen.add(email);
    emails.push(email);
  }
  return { emails, total, blank, invalid, dupes };
}

// ── plain text alternative ──────────────────────────────────────────────────
function decodeEntities(s) {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&zwnj;/gi, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, '&');
}

function htmlToText(html) {
  let s = html;
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<(head|style|script)\b[\s\S]*?<\/\1>/gi, '');
  // The hidden preheader is inbox-preview filler, not body copy.
  s = s.replace(/<div[^>]*display\s*:\s*none[^>]*>[\s\S]*?<\/div>/gi, '');
  // Links become "label: url". A link that only wraps an image is dropped.
  s = s.replace(/<a\b[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href, inner) => {
    const label = inner.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    return label ? `${label}: ${href}` : '';
  });
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(p|div|h[1-6]|table)>/gi, '\n\n');
  s = s.replace(/<\/tr>/gi, '\n');
  s = s.replace(/<\/td>/gi, '  ');
  s = s.replace(/<[^>]+>/g, '');
  s = decodeEntities(s);
  s = s.replace(/\u25C6\s*/g, '- '); // the gold diamond bullets
  s = s
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n');
  s = s.replace(/\n{3,}/g, '\n\n').trim();
  return `${s}\n`;
}

// ── log ─────────────────────────────────────────────────────────────────────
/** Latest status per address, plus the unknown-outcome groups to replay. */
function readLog(logPath) {
  const latest = new Map();
  if (!fs.existsSync(logPath)) return { latest, sent: new Set(), replay: [] };
  const rows = parseCsv(fs.readFileSync(logPath, 'utf8'));
  for (const row of rows) {
    const email = String(row[0] ?? '').trim().toLowerCase();
    if (!email || email === 'email') continue;
    latest.set(email, { status: row[2] ?? '', idemKey: row[5] ?? '' });
  }
  const sent = new Set();
  const groups = new Map();
  for (const [email, { status, idemKey }] of latest) {
    if (status === 'sent') sent.add(email);
    else if (status === 'unknown' && idemKey) {
      if (!groups.has(idemKey)) groups.set(idemKey, []);
      groups.get(idemKey).push(email);
    }
  }
  const replay = [...groups].map(([idemKey, emails]) => ({ idemKey, emails }));
  return { latest, sent, replay };
}

function appendLog(logPath, entries) {
  if (!fs.existsSync(logPath)) {
    fs.mkdirSync(path.dirname(path.resolve(logPath)), { recursive: true });
    fs.writeFileSync(logPath, `${LOG_HEADER}\n`);
  }
  const lines = entries.map((e) =>
    [e.email, e.id, e.status, e.batch, e.at, e.idemKey, e.error].map(csvField).join(','),
  );
  fs.appendFileSync(logPath, `${lines.join('\n')}\n`);
}

// ── lock ────────────────────────────────────────────────────────────────────
function acquireLock(logPath) {
  const lockPath = `${logPath}.lock`;
  const isAlive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (err) {
      return err.code === 'EPERM';
    }
  };
  if (fs.existsSync(lockPath)) {
    const pid = Number(fs.readFileSync(lockPath, 'utf8').trim());
    if (Number.isInteger(pid) && pid > 0 && isAlive(pid)) {
      throw new FatalError(
        `Another send is already running against this log (pid ${pid}). Refusing to start a second one.`,
      );
    }
    fs.unlinkSync(lockPath); // stale: that process is gone
  }
  fs.mkdirSync(path.dirname(path.resolve(lockPath)), { recursive: true });
  fs.writeFileSync(lockPath, String(process.pid), { flag: 'wx' });
  const release = () => {
    try {
      fs.unlinkSync(lockPath);
    } catch {}
  };
  process.on('exit', release);
  process.on('SIGINT', () => process.exit(130));
  process.on('SIGTERM', () => process.exit(143));
}

// ── resend ──────────────────────────────────────────────────────────────────
function loadApiKey() {
  let key = process.env.RESEND_API_KEY;
  if (!key) {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
    const envPath = path.join(repoRoot, '.env.production.local');
    if (fs.existsSync(envPath)) {
      for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\s*RESEND_API_KEY\s*=\s*(.*)$/);
        if (m) key = m[1].trim().replace(/^["']|["']$/g, '');
      }
    }
  }
  if (!key) throw new FatalError('RESEND_API_KEY is not set and was not found in .env.production.local');
  return key;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function idemKeyFor(emails) {
  return `${CAMPAIGN}-${createHash('sha256').update(emails.join('\n')).digest('hex')}`;
}

function buildPayload(emails, html, text) {
  return emails.map((email) => {
    if (typeof email !== 'string' || !isValidEmail(email)) {
      throw new FatalError('A recipient failed the single-address check before sending');
    }
    return {
      from: FROM,
      to: [email],
      reply_to: REPLY_TO,
      subject: SUBJECT,
      html,
      text,
      headers: HEADERS,
      tags: TAGS,
    };
  });
}

/**
 * One batch call, retried until Resend gives a definite answer.
 *   { kind: 'sent', ids }         accepted, ids index-aligned with `emails`
 *   { kind: 'rejected', message } Resend refused the payload; nothing was sent
 *   { kind: 'unknown', message }  no definite answer after every retry
 * Throws FatalError when retrying or continuing cannot help.
 */
async function postBatch(apiKey, emails, html, text, idemKey) {
  const body = JSON.stringify(buildPayload(emails, html, text));
  let lastProblem = '';
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let res;
    try {
      res = await fetch(RESEND_BATCH_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idemKey,
        },
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      lastProblem = `network: ${err?.name ?? 'error'}`;
      await sleep(Math.min(5_000 * 2 ** (attempt - 1), 120_000));
      continue;
    }

    let json = null;
    try {
      json = await res.json();
    } catch {}
    const name = json?.name ?? '';
    const message = json?.message ?? `HTTP ${res.status}`;

    if (res.ok) {
      const ids = Array.isArray(json?.data) ? json.data.map((d) => d?.id ?? '') : [];
      return { kind: 'sent', ids };
    }
    if (res.status === 429) {
      if (name === 'daily_quota_exceeded' || name === 'monthly_quota_exceeded') {
        throw new FatalError(`Resend quota reached (${name}). Nothing more can be sent on this plan right now.`);
      }
      const retryAfter = Number(res.headers.get('retry-after'));
      const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1_000 : 5_000 * 2 ** (attempt - 1);
      lastProblem = 'rate limited (429)';
      await sleep(Math.min(wait, 120_000));
      continue;
    }
    if (res.status === 409 && name === 'concurrent_idempotent_requests') {
      lastProblem = 'earlier attempt still in flight (409)';
      await sleep(5_000);
      continue;
    }
    if (res.status >= 500) {
      lastProblem = `Resend ${res.status}`;
      await sleep(Math.min(5_000 * 2 ** (attempt - 1), 120_000));
      continue;
    }
    if (res.status === 401 || res.status === 403 || res.status === 409) {
      throw new FatalError(`Resend refused the request (${res.status} ${name}): ${message}`);
    }
    return { kind: 'rejected', message: `${res.status} ${name}: ${message}`.trim() };
  }
  return { kind: 'unknown', message: lastProblem };
}

/**
 * Sends one group. Every definite answer is written to the log through
 * ctx.record the moment it arrives, so nothing accepted by Resend can go
 * unlogged if a later call stops the run. A rejected group is halved until the
 * address Resend objects to is isolated.
 */
async function sendGroup(ctx, emails, batchNumber, idemKey = idemKeyFor(emails)) {
  const result = await postBatch(ctx.apiKey, emails, ctx.html, ctx.text, idemKey);
  const at = new Date().toISOString();
  const entry = (email, id, status, error = '') => ({ email, id, status, batch: batchNumber, at, idemKey, error });

  if (result.kind === 'sent') {
    const aligned = result.ids.length === emails.length;
    ctx.record(emails.map((email, i) => entry(email, aligned ? result.ids[i] : '', 'sent', aligned ? '' : 'id_count_mismatch')));
    return;
  }
  if (result.kind === 'unknown') {
    ctx.aborted = true;
    ctx.record(emails.map((email) => entry(email, '', 'unknown', result.message)));
    return;
  }
  // rejected: nothing in this group was sent
  if (emails.length === 1) {
    ctx.record([entry(emails[0], '', 'failed', result.message)]);
    ctx.rejectsInBatch++;
    if (ctx.rejectsInBatch > MAX_REJECTS_PER_BATCH) {
      throw new FatalError(
        `Resend rejected more than ${MAX_REJECTS_PER_BATCH} single messages in one batch (${result.message}). That points at the message, not the recipients.`,
      );
    }
    return;
  }
  const mid = Math.ceil(emails.length / 2);
  for (const half of [emails.slice(0, mid), emails.slice(mid)]) {
    if (ctx.aborted) return;
    await sleep(SUBCALL_PAUSE_MS);
    await sendGroup(ctx, half, batchNumber);
  }
}

// ── output helpers ──────────────────────────────────────────────────────────
const fmtEastern = (ms) =>
  new Date(ms).toLocaleString('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  }) + ' ET';

const fmtDuration = (ms) => {
  const totalMin = Math.round(ms / 60_000);
  return `${Math.floor(totalMin / 60)}h ${String(totalMin % 60).padStart(2, '0')}m`;
};

const maskEmail = (email) => `***@${email.slice(email.indexOf('@') + 1)}`;

function assertBeforeCutoff() {
  if (Date.now() >= SEND_NOT_AFTER) {
    throw new FatalError(`The Holiday Social has started (${fmtEastern(SEND_NOT_AFTER)}). This email is no longer sendable.`);
  }
}

// ── modes ───────────────────────────────────────────────────────────────────
async function runTest(args, html, text) {
  const emails = [...new Set(args.test.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (emails.length === 0) throw new FatalError('--test needs at least one address');
  if (emails.length > BATCH_SIZE) throw new FatalError(`--test takes at most ${BATCH_SIZE} addresses`);
  const bad = emails.filter((e) => !isValidEmail(e));
  if (bad.length > 0) throw new FatalError(`${bad.length} of the --test addresses are not valid`);

  console.log(`TEST: ${emails.length} message(s), one per address. The --log file is not touched.`);
  if (args.dryRun) {
    console.log('Dry run: nothing sent.');
    return 0;
  }
  assertBeforeCutoff();
  // A fresh key per test run so a repeated test really sends again.
  const idemKey = `${CAMPAIGN}-test-${Date.now()}`;
  const result = await postBatch(loadApiKey(), emails, html, text, idemKey);
  if (result.kind !== 'sent') {
    console.log(`TEST FAILED (${result.kind}): ${result.message}`);
    return 2;
  }
  emails.forEach((email, i) => console.log(`  ${i + 1}. ${maskEmail(email)}  resend id ${result.ids[i] || '(none returned)'}`));
  return 0;
}

async function runSend(args, html, text) {
  const { emails, total, blank, invalid, dupes } = loadRecipients(args.csv);
  const { sent, replay } = readLog(args.log);
  const replaying = new Set(replay.flatMap((g) => g.emails));
  let pending = emails.filter((e) => !sent.has(e) && !replaying.has(e));
  const alreadySent = emails.filter((e) => sent.has(e)).length;
  if (args.limit !== null) pending = pending.slice(0, args.limit);

  const groups = replay.map((g) => ({ ...g, replay: true }));
  for (let i = 0; i < pending.length; i += BATCH_SIZE) {
    groups.push({ emails: pending.slice(i, i + BATCH_SIZE), idemKey: undefined, replay: false });
  }
  const toSend = groups.reduce((n, g) => n + g.emails.length, 0);
  const estMs = Math.max(groups.length - 1, 0) * BATCH_INTERVAL_MS;

  console.log('RECIPIENTS');
  console.log(`  rows in CSV                 : ${total}`);
  console.log(`  blank email dropped         : ${blank}`);
  console.log(`  invalid dropped             : ${invalid}`);
  console.log(`  duplicates dropped          : ${dupes}`);
  console.log(`  unique valid                : ${emails.length}`);
  console.log(`  already sent (from the log) : ${alreadySent}`);
  if (replay.length > 0) console.log(`  unknown outcome, replaying  : ${replaying.size} in ${replay.length} group(s)`);
  if (args.limit !== null) console.log(`  --limit                     : ${args.limit}`);
  console.log(`  to send this run            : ${toSend}`);
  console.log('PLAN');
  console.log(`  batches                     : ${groups.length} (up to ${BATCH_SIZE} each, one message per recipient)`);
  console.log(`  pacing                      : one batch every ${BATCH_INTERVAL_MS / 1000}s`);
  console.log(`  estimated duration          : ${fmtDuration(estMs)}`);
  console.log(`  if started now, last batch  : ${fmtEastern(Date.now() + estMs)}`);
  console.log(`  hard stop                   : ${fmtEastern(SEND_NOT_AFTER)}`);
  console.log('MESSAGE');
  console.log(`  from     : ${FROM.replace(/<[^>]*>/, '<***@704collective.com>')}`);
  console.log(`  subject  : ${SUBJECT}`);
  console.log(`  html     : ${Buffer.byteLength(html)} bytes, text alternative ${Buffer.byteLength(text)} bytes`);
  console.log(`  tag      : campaign=${CAMPAIGN}`);

  if (args.dryRun) {
    console.log('\n--- plain text alternative ---');
    console.log(text);
    console.log('Dry run: nothing sent, log not touched.');
    return 0;
  }
  if (toSend === 0) {
    console.log('\nNothing left to send.');
    return 0;
  }

  assertBeforeCutoff();
  const totals = { sent: 0, failed: 0, unknown: 0 };
  let batchEntries = [];
  const ctx = {
    apiKey: loadApiKey(),
    html,
    text,
    aborted: false,
    rejectsInBatch: 0,
    record(entries) {
      appendLog(args.log, entries);
      batchEntries.push(...entries);
      for (const e of entries) totals[e.status]++;
    },
  };
  acquireLock(args.log);

  const startedAt = Date.now();
  console.log(`\nSTART ${fmtEastern(startedAt)}  log: ${args.log}`);

  for (let i = 0; i < groups.length; i++) {
    const batchStart = Date.now();
    if (batchStart >= SEND_NOT_AFTER) {
      console.log('Hard stop reached: the event has started. Stopping.');
      return 2;
    }
    const group = groups[i];
    const label = `${i + 1}/${groups.length}${group.replay ? ' (replay)' : ''}`;
    ctx.rejectsInBatch = 0;
    batchEntries = [];

    let fatal = null;
    try {
      await sendGroup(ctx, group.emails, i + 1, group.idemKey);
    } catch (err) {
      if (!(err instanceof FatalError)) throw err;
      fatal = err;
    }
    const count = (status) => batchEntries.filter((e) => e.status === status).length;
    const firstId = batchEntries.find((e) => e.id)?.id;

    console.log(
      `[${fmtEastern(Date.now())}] batch ${label}: sent ${count('sent')}, failed ${count('failed')}, unknown ${count('unknown')}` +
        ` | run total ${totals.sent}/${toSend}` +
        (i === 0 && firstId ? ` | first resend id ${firstId}` : ''),
    );

    if (fatal) {
      console.log(`STOPPED: ${fatal.message}`);
      console.log('Recipients not yet attempted are untouched. Rerun the same command to continue.');
      return 2;
    }
    if (ctx.aborted) {
      console.log('STOPPED: Resend did not give a definite answer for this batch after every retry.');
      console.log('Those recipients are logged as `unknown`. Rerun the same command: they are replayed with the same idempotency key, so nobody is emailed twice.');
      return 2;
    }
    if (i < groups.length - 1) {
      const wait = BATCH_INTERVAL_MS - (Date.now() - batchStart);
      if (wait > 0) await sleep(wait);
    }
  }

  console.log(
    `\nDONE ${fmtEastern(Date.now())}: sent ${totals.sent}, failed ${totals.failed}, unknown ${totals.unknown}, elapsed ${fmtDuration(Date.now() - startedAt)}`,
  );
  return 0;
}

// ── main ────────────────────────────────────────────────────────────────────
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const html = fs.readFileSync(args.html, 'utf8');
  if (!/<html[\s>]/i.test(html)) throw new FatalError('--html does not look like an HTML document');
  const text = htmlToText(html);
  return args.test ? runTest(args, html, text) : runSend(args, html, text);
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    console.error(err instanceof FatalError ? `ERROR: ${err.message}` : err);
    process.exitCode = 1;
  },
);
