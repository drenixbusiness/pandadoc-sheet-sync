/**
 * PandaDoc -> Google Sheets.
 *
 *   node sync.js           sync once and exit
 *   node sync.js --watch   sync now, then again every SYNC_MINUTES
 *
 * "Documents" sheet: one row per document. A header is created automatically
 *                    for every piece of information PandaDoc returns.
 * "History" sheet:   one row per event (created, sent, viewed, completed...).
 *
 * Both are complete but hard to read, so they are hidden. The sheets for people
 * are built from them in views.js.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { buildViews, columnName } from './views.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PANDADOC = 'https://api.pandadoc.com';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const DOCS = 'Documents';
const HISTORY = 'History';

export const options = {
  batch: 25, // documents per write
  parallel: 10,
  // PandaDoc rejects more than about 100 history requests a minute. The limit is
  // not documented, it was measured. This pause also keeps details below 600.
  historyMs: 650,
  recheck: 50, // old documents re-checked per run, see pickDocuments()
  retryMs: 2000,
};

// Never written to the sheet. shared_link opens the document as the recipient,
// without a login, so it must not be exposed there.
const SKIP = new Set(['shared_link', 'avatar', 'lock']);

const OPEN = new Set([
  'sent', 'viewed', 'waiting_approval', 'approved', 'waiting_pay', 'external_review', 'scheduled',
]);

// Always present, in this order. Everything else is added when first seen.
const CORE_KEYS = [
  'id', 'name', 'status', 'date_created', 'date_modified', 'date_sent', 'date_completed',
  'expiration_date', 'deleted', 'template.name', 'created_by.email', 'recipients.1.first_name',
  'recipients.1.last_name', 'recipients.1.email', 'recipients.1.phone', 'grand_total.amount',
  'grand_total.currency', 'synced_at', 'sync_error',
];
const HISTORY_KEYS = ['event_id', 'date', 'document_id', 'document_name', 'action', 'user_email', 'reason', 'ip_address'];
const DATE_KEYS = new Set([
  'date', 'date_created', 'date_modified', 'date_sent', 'date_completed', 'expiration_date', 'synced_at',
]);

const ACTIONS = {
  1: 'Created', 2: 'New revision', 3: 'Approval requested', 4: 'Approved', 5: 'Rejected',
  6: 'Sent', 7: 'Completed by all', 8: 'Viewed', 9: 'Completed', 10: 'Waiting for payment',
  11: 'Paid', 12: 'Forwarded', 13: 'Expired', 14: 'Bank account submitted',
  15: 'Bank account verified', 16: 'Payment submitted', 17: 'Payment failed',
  18: 'Completed manually', 19: 'Expired manually', 20: 'Paid manually', 21: 'Approval deleted',
  22: 'Approval forced', 23: 'Reassigned', 24: 'Recipient edited', 25: 'Recipient added',
  26: 'Recipient deleted', 27: 'Declined manually', 28: 'Approval step skipped',
  29: 'Edits suggested', 43: 'Declined', 44: 'Partly paid', 45: 'Partly paid manually',
};

/* ------------------------------- HTTP ------------------------------- */

/** fetch() that retries throttled, failed and dropped requests. */
async function request(url, init) {
  for (let attempt = 0; ; attempt++) {
    let wait = options.retryMs * 2 ** attempt;
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
      if ((res.status !== 429 && res.status < 500) || attempt >= 5) return res;
      await res.arrayBuffer();
      const after = Number(res.headers.get('retry-after'));
      if (after) wait = Math.max(wait, Math.min(after, 60) * 1000);
    } catch (e) {
      if (attempt >= 5) throw new Error(`Tarmoq xatosi (${new URL(url).host}): ${e.cause?.message || e.message}`);
    }
    await sleep(wait);
  }
}

async function mapParallel(items, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(options.parallel, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  }));
  return results;
}

/* ----------------------------- PandaDoc ----------------------------- */

export class PandaDoc {
  constructor(key) {
    this.headers = { Authorization: `API-Key ${key}` };
    this.nextHistory = 0;
  }

  async get(pathname) {
    const res = await request(PANDADOC + pathname, { headers: this.headers });
    if (res.status === 401) throw new Error("PandaDoc API kaliti noto'g'ri yoki o'chirilgan (401).");
    if (!res.ok) await res.arrayBuffer();
    return { code: res.status, body: res.ok ? await res.json() : null };
  }

  async list(query = '') {
    const docs = new Map();
    for (let page = 1; ; page++) {
      const { code, body } = await this.get(`/public/v1/documents?count=100&order_by=date_created&page=${page}${query}`);
      if (code !== 200) throw new Error(`PandaDoc hujjatlar ro'yxatini bermadi (HTTP ${code}).`);
      body.results.forEach((d) => docs.set(d.id, d));
      if (body.results.length < 100) return [...docs.values()];
    }
  }

  details(id) {
    return this.get(`/public/v1/documents/${encodeURIComponent(id)}/details`);
  }

  async history(id) {
    const events = [];
    for (;;) {
      const start = Math.max(Date.now(), this.nextHistory);
      this.nextHistory = start + options.historyMs;
      await sleep(Math.max(0, start - Date.now()));
      const { code, body } = await this.get(
        `/public/v2/documents/${encodeURIComponent(id)}/audit-trail?limit=100&offset=${events.length}`,
      );
      if (code !== 200) return { code, events };
      events.push(...body.results);
      if (!body.results.length || events.length >= body.count) return { code, events };
    }
  }
}

/* --------------------------- Google Sheets --------------------------- */

export class Spreadsheet {
  constructor(id, account) {
    this.id = id;
    this.account = account;
    this.token = null;
  }

  async accessToken() {
    if (this.token && this.token.expires > Date.now() + 60_000) return this.token.value;
    const now = Math.floor(Date.now() / 1000);
    const encode = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
      iss: this.account.client_email,
      scope: 'https://www.googleapis.com/auth/spreadsheets',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })}`;
    const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), this.account.private_key).toString('base64url');
    const res = await request('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${signature}`,
      }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(`Google kaliti qabul qilinmadi: ${body.error_description || body.error}`);
    this.token = { value: body.access_token, expires: Date.now() + body.expires_in * 1000 };
    return this.token.value;
  }

  async call(suffix, body) {
    const res = await request(`${SHEETS}/${this.id}${suffix}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${await this.accessToken()}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) return json;
    const reason = json.error?.message || `HTTP ${res.status}`;
    if (res.status === 403) {
      throw new Error(`Google ruxsat bermadi: ${reason}\nJadvalni ${this.account.client_email} ga Editor qilib ulashing va Google Sheets API yoqilganini tekshiring.`);
    }
    if (res.status === 404) {
      throw new Error(`Jadval topilmadi (ID: ${this.id}, ${this.id.length} ta belgi; odatda 44 ta bo'ladi).\n.env dagi SPREADSHEET_ID ga jadval havolasini brauzerdan to'liq ko'chirib qo'ying.`);
    }
    throw new Error(`Google Sheets xatosi: ${reason}`);
  }

  update(requests) {
    return this.call(':batchUpdate', { requests });
  }

  /** Opens a sheet, creating it and its first headers when missing. */
  async open(title, keys) {
    const info = await this.call('?fields=properties.timeZone,sheets.properties');
    this.timeZone = info.properties.timeZone;
    let props = info.sheets.map((s) => s.properties).find((p) => p.title === title);
    if (!props) {
      const res = await this.update([{ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } }]);
      props = res.replies[0].addSheet.properties;
    }
    const table = new Table(this, props);
    await table.ensureColumns(keys.map((key) => ({ key, label: label(key), date: DATE_KEYS.has(key) })));
    return table;
  }
}

/**
 * A sheet whose columns are found by the note on their header, so headers can
 * be renamed or moved, and columns added by the user are never touched.
 */
class Table {
  constructor(spreadsheet, props) {
    this.ss = spreadsheet;
    this.title = props.title;
    this.sheetId = props.sheetId;
    this.keyName = null;
  }

  async loadColumns() {
    const fields = 'sheets(properties(gridProperties),data(rowData(values(note,formattedValue))))';
    const info = await this.ss.call(`?ranges=${encodeURIComponent(`${this.title}!1:1`)}&fields=${encodeURIComponent(fields)}`);
    const { properties, data } = info.sheets[0];
    this.rows = properties.gridProperties.rowCount;
    this.width = properties.gridProperties.columnCount;
    const cells = data?.[0]?.rowData?.[0]?.values || [];
    this.columns = new Map();
    this.dates = new Set();
    this.used = 0;
    cells.forEach((c, i) => {
      if (c.note || c.formattedValue) this.used = i + 1;
      const m = /^pandadoc(-date)?:(.+)$/s.exec(c.note || '');
      if (!m) return;
      this.columns.set(m[2], i);
      if (m[1]) this.dates.add(m[2]);
    });
  }

  async ensureColumns(wanted) {
    await this.loadColumns();
    const missing = wanted.filter((w) => !this.columns.has(w.key));
    if (!missing.length) return;
    const start = this.used;
    const requests = [];
    const extra = start + missing.length - this.width;
    if (extra > 0) requests.push({ appendDimension: { sheetId: this.sheetId, dimension: 'COLUMNS', length: extra } });
    requests.push({
      updateCells: {
        start: { sheetId: this.sheetId, rowIndex: 0, columnIndex: start },
        rows: [{
          values: missing.map((m) => ({
            userEnteredValue: { stringValue: m.label },
            userEnteredFormat: { textFormat: { bold: true } },
            note: `pandadoc${m.date ? '-date' : ''}:${m.key}`,
          })),
        }],
        fields: 'userEnteredValue,userEnteredFormat.textFormat.bold,note',
      },
    });
    missing.forEach((m, i) => {
      this.columns.set(m.key, start + i);
      if (m.date) {
        this.dates.add(m.key);
        requests.push(this.dateFormat(start + i));
      }
    });
    await this.ss.update(requests);
    this.used += missing.length;
    this.width += Math.max(extra, 0);
  }

  dateFormat(column) {
    return {
      repeatCell: {
        range: { sheetId: this.sheetId, startRowIndex: 1, startColumnIndex: column, endColumnIndex: column + 1 },
        cell: { userEnteredFormat: { numberFormat: { type: 'DATE_TIME', pattern: 'yyyy-mm-dd hh:mm' } } },
        fields: 'userEnteredFormat.numberFormat',
      },
    };
  }

  async ensureRows(count) {
    if (count <= this.rows) return;
    const extra = count - this.rows + 500;
    await this.ss.update([
      { appendDimension: { sheetId: this.sheetId, dimension: 'ROWS', length: extra } },
      ...[...this.dates].map((k) => this.dateFormat(this.columns.get(k))),
    ]);
    this.rows += extra;
  }

  /** Reads the given keys of every row; the first key identifies the row. */
  async read(keys) {
    const ranges = keys.map((k) => {
      const c = columnName(this.columns.get(k));
      return `ranges=${encodeURIComponent(`${this.title}!${c}1:${c}`)}`;
    });
    const res = await this.ss.call(
      `/values:batchGet?${ranges.join('&')}&majorDimension=COLUMNS&valueRenderOption=UNFORMATTED_VALUE`,
    );
    const columns = res.valueRanges.map((r) => r.values?.[0] || []);
    const rows = [];
    for (let i = 1; i < columns[0].length; i++) {
      if (columns[0][i] === '') continue;
      rows.push({ row: i + 1, ...Object.fromEntries(keys.map((k, n) => [k, columns[n][i] ?? ''])) });
    }
    rows.next = Math.max(columns[0].length, 1) + 1;
    return rows;
  }

  /** `items`: { row, values, partial }. A partial item only sets its own keys. */
  async write(items) {
    if (!items.length) return;
    await this.ensureRows(Math.max(...items.map((i) => i.row)));
    const width = Math.max(...this.columns.values()) + 1;
    const data = items.map((item) => {
      const cells = new Array(width).fill(null); // null leaves a cell as it is
      for (const [key, column] of this.columns) {
        if (key in item.values) cells[column] = cell(item.values[key]);
        else if (!item.partial) cells[column] = '';
      }
      return { range: `${this.title}!A${item.row}`, values: [cells] };
    });
    // RAW stores text literally: phone numbers and leading zeros survive, and
    // "=IMPORTXML(...)" typed by a signer cannot run as a formula.
    await this.ss.call('/values:batchUpdate', { valueInputOption: 'RAW', data });
  }
}

function cell(v) {
  if (v === null || v === undefined) return '';
  if (isDate(v)) return v.serial;
  return typeof v === 'string' ? v.slice(0, 49_000) : v;
}

/* ------------------------------- Dates ------------------------------- */

// Sheets stores a date as the number of days since 1899-12-30, local time.
const formatters = new Map();
export function toSerial(value, timeZone) {
  if (!formatters.has(timeZone)) {
    formatters.set(timeZone, new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    }));
  }
  const p = {};
  formatters.get(timeZone).formatToParts(new Date(value)).forEach((x) => { p[x.type] = Number(x.value); });
  return { serial: Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 86_400_000 + 25_569 };
}

const isDate = (v) => v !== null && typeof v === 'object' && 'serial' in v;
const isTimestamp = (v) => typeof v === 'string'
  && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/.test(v);

/* ---------------------- Document -> flat record ---------------------- */

export function toRecord(doc, timeZone) {
  const values = {};
  const labels = {};
  const flatten = (key, value) => {
    if (SKIP.has(key.split('.').pop())) return;
    if (Array.isArray(value)) {
      if (key === 'recipients') value.forEach((r, i) => flatten(`${key}.${i + 1}`, r));
      else if (value.every((v) => v === null || typeof v !== 'object')) values[key] = value.join(', ');
      else if (value.every((v) => v && Object.keys(v).length === 1 && v.name)) values[key] = value.map((v) => v.name).join(', ');
      else values[key] = JSON.stringify(value);
    } else if (value && typeof value === 'object') {
      Object.entries(value).forEach(([k, v]) => flatten(`${key}.${k}`, v));
    } else {
      values[key] = isTimestamp(value) ? toSerial(value, timeZone) : value;
    }
  };

  for (const [key, value] of Object.entries(doc)) {
    if (key === 'fields') continue;
    if (key === 'status') values.status = String(value).replace('document.', '');
    else if (key === 'tokens') (value || []).forEach((t) => { values[`tokens.${t.name}`] = t.value; });
    else flatten(key, value);
  }
  for (const f of doc.fields || []) {
    const key = `fields.${f.field_id || f.uuid}`;
    values[key] = fieldValue(f, timeZone);
    labels[key] = fieldLabel(f);
  }
  if (values['grand_total.amount']) values['grand_total.amount'] = Number(values['grand_total.amount']);
  return { values, labels };
}

function fieldValue(f, timeZone) {
  const v = f.value;
  if (['signature', 'initials', 'stamp'].includes(f.type)) return f.is_filled ? 'Signed' : '';
  if (f.type === 'collect_file') return v?.url ? `${v.name || 'file'} | ${v.url}` : '';
  if (f.type === 'date' && isTimestamp(v)) {
    // Midnight UTC means "a day": converting its time zone could shift the day.
    return toSerial(v, /T00:00:00/.test(v) ? 'UTC' : timeZone);
  }
  return v && typeof v === 'object' ? JSON.stringify(v) : v;
}

/** PandaDoc names most fields just "Text", so the label is built from the ID. */
function fieldLabel(f) {
  const id = String(f.field_id || f.uuid);
  const uuid = id.match(/([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f-]+(?:_(\d+))?$/i);
  if (!uuid) return id;
  const hint = String(f.placeholder || '').trim();
  const generic = /^(enter value|select date|please select.*|signature|initials|click to upload.*)?$/i.test(hint);
  const suffix = uuid[2] && uuid[2] !== '0' ? `_${uuid[2]}` : '';
  return `${f.name || f.type}${generic ? '' : `: ${hint.slice(0, 60)}`} [${uuid[1]}${suffix}]`;
}

function label(key) {
  return key.replace(/^recipients\./, 'recipient.').split(/[._]+/).filter(Boolean)
    .map((w) => (w === 'id' || w === 'ip' ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(' ');
}

/* ------------------------------- Sync ------------------------------- */

export async function sync(pandadoc, spreadsheet, log = console.log) {
  const table = await spreadsheet.open(DOCS, CORE_KEYS);
  const history = await spreadsheet.open(HISTORY, HISTORY_KEYS);
  const now = () => toSerial(Date.now(), spreadsheet.timeZone);

  const active = await pandadoc.list();
  const deleted = await pandadoc.list('&deleted=true');
  const rows = await table.read(['id', 'status', 'date_modified', 'deleted', 'synced_at', 'sync_error']);
  const known = new Map(rows.map((r) => [r.id, r]));

  const { queue, changed } = pickDocuments(active, known, spreadsheet.timeZone);
  log(`PandaDoc: ${active.length} ta hujjat, ${changed} ta yangi yoki o'zgargan, ${deleted.length} ta o'chirilgan.`);
  const minutes = Math.ceil((queue.length * options.historyMs) / 60_000);
  if (minutes > 2) log(`Taxminan ${minutes} daqiqa ketadi. To'xtatib qo'ysangiz, keyingi safar qolganidan davom etadi.`);

  let events = 0;
  let failed = 0;
  for (let i = 0; i < queue.length; i += options.batch) {
    const batch = queue.slice(i, i + options.batch);
    const loaded = await mapParallel(batch, async (doc) => {
      const [details, trail] = await Promise.all([pandadoc.details(doc.id), pandadoc.history(doc.id)]);
      return { doc, details, trail };
    });

    const records = loaded.map(({ doc, details, trail }) => {
      const errors = [];
      if (details.code !== 200) errors.push(`details: HTTP ${details.code}`);
      if (trail.code !== 200) errors.push(`history: HTTP ${trail.code}`);
      if (errors.length) failed++;
      // Without details only the basic values are written, so that information
      // already in the row is kept.
      const record = toRecord(details.body || doc, spreadsheet.timeZone);
      record.partial = !details.body;
      Object.assign(record.values, { synced_at: now(), sync_error: errors.join('; ') });
      return record;
    });

    // History first: if the run stops here, the documents are simply redone.
    events += await writeHistory(history, loaded, spreadsheet.timeZone);
    await writeDocuments(table, records);
    log(`  ${Math.min(i + options.batch, queue.length)} / ${queue.length}`);
  }

  // PandaDoc only returns basic information about deleted documents.
  await writeDocuments(table, deleted.filter((d) => known.get(d.id)?.deleted !== true).map((d) => ({
    values: {
      ...(known.has(d.id) ? { id: d.id } : toRecord(d, spreadsheet.timeZone).values),
      deleted: true,
      synced_at: now(),
    },
    labels: {},
    partial: true,
  })));

  await buildViews(spreadsheet, table, history);

  log(`Tayyor: ${queue.length} ta hujjat tekshirildi, ${events} ta yangi hodisa yozildi${failed ? `, ${failed} ta xato (Sync Error ustuniga qarang)` : ''}.`);
  return { checked: queue.length, changed, events, failed };
}

/**
 * New, changed, failed and still open documents, plus the longest unchecked
 * ones: PandaDoc does not bump date_modified for every event (for example a
 * view after completion).
 */
function pickDocuments(active, known, timeZone) {
  const changed = [];
  const open = [];
  const rest = [];
  for (const doc of active) {
    const row = known.get(doc.id);
    const same = row && !row.sync_error && row.deleted !== true
      && Math.abs(row.date_modified - toSerial(doc.date_modified, timeZone).serial) < 1e-5;
    if (!same) changed.push(doc);
    else if (OPEN.has(doc.status.replace('document.', ''))) open.push(doc);
    else rest.push(doc);
  }
  rest.sort((a, b) => known.get(a.id).synced_at - known.get(b.id).synced_at);
  return { queue: [...changed, ...open, ...rest.slice(0, options.recheck)], changed: changed.length };
}

async function writeDocuments(table, records) {
  if (!records.length) return;
  // Empty information does not get a header until some document fills it in.
  const wanted = new Map();
  for (const r of records) {
    for (const [key, v] of Object.entries(r.values)) {
      if (v === null || v === undefined || v === '' || v === false || wanted.has(key)) continue;
      wanted.set(key, { key, label: r.labels[key] || label(key), date: isDate(v) });
    }
  }
  await table.ensureColumns([...wanted.values()]);

  // Row numbers are read again every time: the user may have sorted the sheet.
  const rows = await table.read(['id']);
  const rowOf = new Map(rows.map((r) => [r.id, r.row]));
  let next = rows.next;
  await table.write(records.map((r) => ({
    row: rowOf.get(r.values.id) ?? next++,
    values: r.values,
    partial: r.partial,
  })));
}

async function writeHistory(table, loaded, timeZone) {
  await table.loadColumns();
  const rows = await table.read(['event_id']);
  const seen = new Set(rows.map((r) => r.event_id));
  const fresh = loaded
    .flatMap(({ doc, details, trail }) => trail.events.map((e) => ({ e, id: doc.id, name: details.body?.name || doc.name })))
    .filter(({ e }) => !seen.has(e.id) && seen.add(e.id))
    .sort((a, b) => (a.e.date_created < b.e.date_created ? -1 : 1));
  await table.write(fresh.map(({ e, id, name }, i) => ({
    row: rows.next + i,
    partial: true,
    values: {
      event_id: e.id,
      date: toSerial(e.date_created, timeZone),
      document_id: id,
      document_name: name,
      action: ACTIONS[e.action] || `Action ${e.action}`,
      user_email: e.user?.email,
      reason: e.reason,
      ip_address: e.ip_address,
    },
  })));
  return fresh.length;
}

/* ------------------------------- Start ------------------------------- */

/** The service account from .env, or from the JSON key file when .env has none. */
function loadAccount(problems) {
  const {
    GOOGLE_SERVICE_ACCOUNT_EMAIL: email,
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: privateKey,
    GOOGLE_KEY_FILE,
  } = process.env;
  let account = null;
  let source = '.env dagi GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY';
  if (email || privateKey) {
    if (!email) problems.push('.env faylida GOOGLE_SERVICE_ACCOUNT_EMAIL yo\'q.');
    if (!privateKey) problems.push('.env faylida GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY yo\'q.');
    if (!email || !privateKey) return null;
    // Without double quotes in .env the line breaks stay as the two characters "\n".
    account = { client_email: email.trim(), private_key: privateKey.replace(/\\r/g, '').replace(/\\n/g, '\n').trim() };
  } else {
    const keyFile = path.resolve(ROOT, GOOGLE_KEY_FILE || 'google-key.json');
    source = keyFile;
    if (!fs.existsSync(keyFile)) {
      problems.push(`Google kaliti topilmadi: .env ga GOOGLE_SERVICE_ACCOUNT_EMAIL va GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY ni yozing yoki ${keyFile} faylini qo'ying.`);
      return null;
    }
    try { account = JSON.parse(fs.readFileSync(keyFile, 'utf8')); } catch { /* reported below */ }
    if (!account?.client_email || !account?.private_key) {
      problems.push(`${keyFile} service account kaliti emas.`);
      return null;
    }
  }
  try {
    crypto.createPrivateKey(account.private_key);
  } catch {
    problems.push(`${source} buzilgan yoki to'liq ko'chirilmagan.`);
  }
  return account;
}

export function loadConfig() {
  const envFile = path.join(ROOT, '.env');
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const { PANDADOC_API_KEY: key, SPREADSHEET_ID: sheet, SYNC_MINUTES = '60' } = process.env;
  const problems = [];
  if (!key) problems.push('.env faylida PANDADOC_API_KEY yo\'q.');
  if (!sheet) problems.push('.env faylida SPREADSHEET_ID yo\'q (jadval havolasini to\'liq qo\'ysangiz ham bo\'ladi).');
  const account = loadAccount(problems);
  const minutes = Number(SYNC_MINUTES);
  if (!(minutes >= 1)) problems.push('SYNC_MINUTES 1 yoki undan katta son bo\'lishi kerak.');
  if (problems.length) throw new Error(`${problems.join('\n')}\nQanday sozlash README.md da yozilgan.`);
  return { key, account, minutes, sheetId: sheet.match(/\/d\/([\w-]+)/)?.[1] || sheet.trim() };
}

async function main() {
  const config = loadConfig();
  const pandadoc = new PandaDoc(config.key);
  const spreadsheet = new Spreadsheet(config.sheetId, config.account);
  if (!process.argv.includes('--watch')) {
    await sync(pandadoc, spreadsheet);
    return;
  }
  for (;;) {
    console.log(`\n[${new Date().toLocaleString()}]`);
    try {
      await sync(pandadoc, spreadsheet);
    } catch (e) {
      console.error(`Xato: ${e.message}`);
    }
    console.log(`Keyingi yangilash ${config.minutes} daqiqadan keyin.`);
    await sleep(config.minutes * 60_000);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`Xato: ${e.message}`);
    process.exitCode = 1;
  });
}
