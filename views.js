/**
 * The clean sheets people look at: Contracts, Applications and Activity.
 *
 * They are built from the two complete sheets that sync.js fills ("Documents"
 * and "History"), which stay in the spreadsheet as hidden sheets.
 *
 * To rename, resize, add or drop a column, edit the lists below. A column is
 * shown only when at least MIN_SHARE of the rows have something in it.
 */
import crypto from 'node:crypto';

const MIN_SHARE = 0.2;
const DESIGN = '1';
const META_COLUMN = 'pandadoc-column';
const META_DESIGN = 'pandadoc-design';

/* ------------------------------ Columns ------------------------------ */

const CONTRACTS = [
  { key: 'client', label: 'Client', width: 210, bold: true },
  { key: 'status', label: 'Status', width: 110, status: true },
  { key: 'contract', label: 'Contract', width: 390 },
  { key: 'email', label: 'Email', width: 240 },
  { key: 'phone', label: 'Phone', width: 130 },
  { key: 'address', label: 'Address', width: 300 },
  { key: 'created', label: 'Created', width: 160, format: 'date' },
  { key: 'sent', label: 'Sent', width: 160, format: 'date' },
  { key: 'completed', label: 'Completed', width: 160, format: 'date' },
  { key: 'expires', label: 'Expires', width: 160, format: 'date' },
  { key: 'id', label: 'ID', width: 180, hidden: true },
];

// PandaDoc calls these form fields "Text" or "Dropdown", so their meaning was
// worked out from the answers. They are valid for OWNER_TEMPLATE only: other
// templates use the same names for other questions.
const OWNER_TEMPLATE = /^JOSHUA_INDEPENDENT OWNER CONTRACT( template.*)?$/;
const APPLICATIONS = [
  { key: 'client', label: 'Client', width: 210, bold: true },
  { key: 'status', label: 'Status', width: 110, status: true },
  { key: 'phone', label: 'Phone', width: 130 },
  { key: 'email', label: 'Email', width: 240 },
  { key: 'address', label: 'Address', width: 300 },
  { key: 'mailing', label: 'Mailing Address', width: 300, field: '8887d7fc' },
  { key: 'country', label: 'Country', width: 130, field: '01b615a5', clean: country },
  { key: 'marital', label: 'Marital Status', width: 110, field: 'Dropdown2' },
  { key: 'experience', label: 'Experience (years)', width: 105, field: '05bd63bd', clean: number, format: 'plain' },
  { key: 'credit', label: 'Credit Score', width: 100, field: 'Dropdown1' },
  { key: 'accidents', label: 'Accidents', width: 110, field: 'Dropdown4' },
  { key: 'violations', label: 'Violations', width: 110, field: 'Dropdown5' },
  { key: 'area', label: 'Driving Area', width: 110, field: 'Dropdown3', clean: (v) => v.split(/[\s(/]/)[0] },
  { key: 'schedule', label: 'Schedule', width: 110, field: 'Dropdown6', clean: (v) => (/^set/i.test(v) ? 'Set schedule' : v) },
  { key: 'contactBy', label: 'Contact By', width: 100, field: 'Dropdown7' },
  { key: 'pay', label: 'Pay Type', width: 90, field: 'Dropdown8', clean: (v) => (/^fast/i.test(v) ? 'Fast' : 'Standard') },
  { key: 'share', label: 'Owner Share (%)', width: 95, field: 'e8a87c78', clean: number, format: 'plain' },
  { key: 'amount', label: 'Amount ($)', width: 90, field: '12d5efa4', clean: number, format: 'number' },
  { key: 'miles', label: 'Weekly Miles', width: 95, field: '6c145825', clean: number, format: 'number' },
  { key: 'gross', label: 'Weekly Gross ($)', width: 95, field: '1f62c8f2', clean: number, format: 'number' },
  { key: 'ein', label: 'EIN', width: 105, field: 'Text8', clean: ein },
  { key: 'mc', label: 'MC / DOT', width: 100, field: 'a31dbf0e' },
  { key: 'leaving', label: 'Reason for Leaving', width: 260, field: 'e10b5402' },
  { key: 'truckMake', label: 'Truck Make', width: 120, field: 'Text2' },
  { key: 'truckYear', label: 'Truck Year', width: 90, field: 'Text3' },
  { key: 'vin', label: 'VIN', width: 170, field: 'Text4' },
  { key: 'created', label: 'Created', width: 160, format: 'date' },
  { key: 'completed', label: 'Completed', width: 160, format: 'date' },
  { key: 'id', label: 'ID', width: 180, hidden: true },
];

const ACTIVITY = [
  { key: 'date', label: 'Date', width: 160, format: 'date' },
  { key: 'client', label: 'Client', width: 210, bold: true },
  { key: 'action', label: 'Action', width: 170, status: true },
  { key: 'contract', label: 'Contract', width: 390 },
  { key: 'user', label: 'By', width: 240 },
  { key: 'ip', label: 'IP Address', width: 130 },
  { key: 'id', label: 'ID', width: 180, hidden: true },
];

/* ------------------------------ Cleaning ------------------------------ */

const EMPTY = /^(n\s*\/?\s*a\.?|none|null|-+|\.+|0+)$/i;

function text(v) {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return EMPTY.test(s) ? '' : s;
}

function number(v) {
  const n = Number(v.replace(/[$,%\s]/g, ''));
  return Number.isFinite(n) ? n : v;
}

function phone(v) {
  const m = /^1?(\d{3})(\d{3})(\d{4})$/.exec(v.replace(/\D/g, ''));
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : v;
}

function ein(v) {
  const m = /^(\d\d)(\d{7})$/.exec(v.replace(/[\s-]/g, ''));
  return m ? `${m[1]}-${m[2]}` : v;
}

/** "JOHN SMITH" and "john smith" -> "John Smith"; mixed case is left alone. */
function title(v) {
  if (v !== v.toUpperCase() && v !== v.toLowerCase()) return v;
  return v.toLowerCase()
    .replace(/(^|[\s.'-])(\p{L})/gu, (_, before, letter) => before + letter.toUpperCase())
    .replace(/\b(llc|inc|usa)\b/gi, (w) => (/inc/i.test(w) ? 'Inc' : w.toUpperCase()));
}

function country(v) {
  return /^(u\.?\s?s\.?\s?(a\.?)?|united states.*|america)$/i.test(v) ? 'United States' : title(v);
}

const sentence = (v) => v.charAt(0).toUpperCase() + v.slice(1).replace(/_/g, ' ');
const contractName = (v) => text(String(v ?? '').replace(/_/g, ' ').replace(/\.docx?\b/i, ''));

/* ---------------------------- Building rows ---------------------------- */

/** Raw keys of a form field: "Dropdown1" or the first part of a long ID. */
function findKeys(table, column) {
  return [...table.columns.keys()].filter((key) => key === `fields.${column.field}` || key.startsWith(`fields.text${column.field}-`));
}

function contractRows(raw) {
  const names = new Map(); // email -> name, for documents not filled in yet
  const people = raw.map((r) => {
    const email = text(r['recipients.1.email'] || r['fields.email']).toLowerCase();
    // Some people paste a whole letter into the name field.
    const name = title([`${r['recipients.1.first_name'] ?? ''} ${r['recipients.1.last_name'] ?? ''}`, r['fields.name'], r['fields.Name']]
      .map(text).find((v) => v && v.length <= 60) || '');
    if (email && name) names.set(email, name);
    return { email, name };
  });
  return raw.map((r, i) => {
    const { email, name } = people[i];
    return {
      id: r.id,
      client: name || names.get(email) || email || 'No recipient',
      status: r.deleted === true ? 'Deleted' : sentence(String(r.status)),
      contract: contractName(r.name),
      email,
      phone: phone(text(r['recipients.1.phone']) || text(r['fields.phone']) || text(r['fields.number'])),
      address: text(r['fields.address']),
      created: r.date_created,
      sent: r.date_sent,
      completed: r.date_completed,
      expires: r.expiration_date,
    };
  });
}

export async function buildViews(spreadsheet, documents, history) {
  // Which raw columns the application questions are stored in.
  await documents.loadColumns();
  const fields = APPLICATIONS.filter((c) => c.field).map((c) => ({ ...c, raw: findKeys(documents, c) }));
  const wanted = [
    'id', 'name', 'status', 'deleted', 'date_created', 'date_sent', 'date_completed', 'expiration_date',
    'template.name', 'recipients.1.first_name', 'recipients.1.last_name', 'recipients.1.email',
    'recipients.1.phone', 'fields.name', 'fields.Name', 'fields.email', 'fields.phone', 'fields.number',
    'fields.address', ...fields.flatMap((c) => c.raw),
  ];
  const raw = await documents.read([...new Set(wanted)].filter((k) => documents.columns.has(k)));
  const contracts = contractRows(raw);
  const byId = new Map(contracts.map((c) => [c.id, c]));

  const applications = [];
  raw.forEach((r, i) => {
    if (!OWNER_TEMPLATE.test(r['template.name']) || !(text(r['fields.name']) || text(r['fields.Dropdown1']))) return;
    const row = { ...contracts[i] };
    for (const c of fields) {
      const value = text(c.raw.map((k) => r[k]).find((v) => text(v)));
      row[c.key] = value && c.clean ? c.clean(value) : value;
    }
    applications.push(row);
  });

  await history.loadColumns();
  const events = await history.read(['event_id', 'date', 'document_id', 'document_name', 'action', 'user_email', 'ip_address']);
  const activity = events.map((e) => ({
    id: e.event_id,
    date: e.date,
    client: byId.get(e.document_id)?.client || '',
    action: e.action,
    contract: contractName(e.document_name),
    user: e.user_email,
    ip: e.ip_address,
  }));

  // Documents deleted in PandaDoc have almost no information. They are not
  // added, but a row that is already in the sheet stays and shows "Deleted".
  const keep = (row) => row.status !== 'Deleted';
  const created = [
    await new View(spreadsheet, 'Contracts', CONTRACTS, 'created', 0).show(contracts, keep),
    await new View(spreadsheet, 'Applications', APPLICATIONS, 'created', 1).show(applications, keep),
    await new View(spreadsheet, 'Activity', ACTIVITY, 'date', 2).show(activity),
  ];
  // Only once, so that the user can unhide the complete sheets and keep them so.
  if (created.some(Boolean)) {
    await spreadsheet.update([documents, history].map(({ sheetId }) => ({
      updateSheetProperties: { properties: { sheetId, hidden: true }, fields: 'hidden' },
    })));
  }
}

/* -------------------------------- View -------------------------------- */

const rgb = (hex) => ({ rgbColor: Object.fromEntries(['red', 'green', 'blue'].map((c, i) => [c, parseInt(hex.slice(i * 2, i * 2 + 2), 16) / 255])) });
const COLORS = { header: '1F3A5F', white: 'FFFFFF', band: 'F4F7FB', line: 'E1E7EF', text: '1F2937' };
const STATUS_COLORS = [
  ['DCF5E4', '14713A', ['Completed', 'Completed by all', 'Completed manually', 'Paid', 'Paid manually', 'Approved']],
  ['DCEBFD', '1B57A6', ['Viewed']],
  ['FFF1CF', '8A5A00', ['Sent', 'Waiting approval', 'Waiting pay', 'Scheduled', 'External review']],
  ['FCE1E1', 'A32020', ['Declined', 'Rejected', 'Expired', 'Voided', 'Declined manually', 'Expired manually']],
  ['E8EBEF', '4B5563', ['Draft', 'Uploaded', 'Created', 'Deleted', 'New revision']],
];
const FORMATS = {
  date: { type: 'DATE_TIME', pattern: 'dd mmm yyyy, hh:mm' },
  number: { type: 'NUMBER', pattern: '#,##0' },
  plain: { type: 'NUMBER', pattern: 'General' }, // keeps decimals, such as 2.5 years
};

export function columnName(index) {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/**
 * One clean sheet. Its columns are recognised by developer metadata, which is
 * invisible, so headers can be renamed or moved and columns added by the user
 * are never touched.
 */
class View {
  constructor(spreadsheet, titleText, columns, sortKey, index) {
    this.ss = spreadsheet;
    this.title = titleText;
    this.spec = columns;
    this.sortKey = sortKey;
    this.index = index;
  }

  /** Returns true when the sheet did not exist and was created. */
  async show(all, keep = () => true) {
    const existing = await this.load();
    const rowOf = new Map((existing ? await this.ids() : []).map((id, i) => [id, i + 2]).filter(([id]) => id));
    const rows = all.filter((r) => rowOf.has(r.id) || keep(r));
    if (!rows.length) return false;

    const columns = this.spec.filter((c) => c.hidden || c.key === this.sortKey || this.used(rows, c.key));
    if (existing) await this.updateColumns(columns);
    else await this.create(columns);

    const added = rows.filter((r) => !rowOf.has(r.id));
    if (added.length) {
      // New rows go directly under the header: inside the filter, the colours
      // and the formats, which therefore grow with them.
      await this.ss.update([{
        insertDimension: {
          range: { sheetId: this.sheetId, dimension: 'ROWS', startIndex: 1, endIndex: 1 + added.length },
          inheritFromBefore: false,
        },
      }]);
      for (const [id, row] of rowOf) rowOf.set(id, row + added.length);
      added.forEach((r, i) => rowOf.set(r.id, i + 2));
    }
    await this.write(rows, rowOf, columns);

    if (added.length) {
      await this.ss.update([{
        sortRange: {
          range: { sheetId: this.sheetId, startRowIndex: 1 },
          sortSpecs: [{ dimensionIndex: this.columns.get(this.sortKey), sortOrder: 'DESCENDING' }],
        },
      }]);
    }
    return !existing;
  }

  used(rows, key) {
    return rows.filter((r) => r[key] !== '' && r[key] !== undefined).length >= rows.length * MIN_SHARE;
  }

  async load() {
    const info = await this.ss.call('?fields=sheets.properties');
    const props = info.sheets.map((s) => s.properties).find((p) => p.title === this.title);
    if (!props) return false;
    this.sheetId = props.sheetId;
    const fields = 'sheets(developerMetadata(metadataKey),data(columnMetadata(developerMetadata(metadataKey,metadataValue))))';
    const res = await this.ss.call(`?ranges=${encodeURIComponent(`${this.title}!1:1`)}&fields=${encodeURIComponent(fields)}`);
    const sheet = res.sheets[0];
    if (!sheet.developerMetadata?.some((m) => m.metadataKey === META_DESIGN)) {
      throw new Error(`Jadvalda "${this.title}" nomli boshqa varaq bor. Uning nomini o'zgartiring va qayta ishga tushiring.`);
    }
    this.columns = new Map();
    (sheet.data?.[0]?.columnMetadata || []).forEach((c, i) => {
      const meta = c.developerMetadata?.find((m) => m.metadataKey === META_COLUMN);
      if (meta) this.columns.set(meta.metadataValue, i);
    });
    if (!this.columns.has('id')) throw new Error(`"${this.title}" varag'ida yashirin ID ustuni o'chirilgan. Varaqni o'chiring, skript uni qayta yaratadi.`);
    return true;
  }

  async ids() {
    const c = columnName(this.columns.get('id'));
    const res = await this.ss.call(`/values:batchGet?ranges=${encodeURIComponent(`${this.title}!${c}2:${c}`)}&majorDimension=COLUMNS`);
    return res.valueRanges[0].values?.[0] || [];
  }

  async create(columns) {
    // Own ID, so that everything is one request: a half-made sheet cannot remain.
    const sheetId = crypto.randomInt(1, 2 ** 31);
    this.sheetId = sheetId;
    this.columns = new Map(columns.map((c, i) => [c.key, i]));
    const status = columns.findIndex((c) => c.status);
    const addSheet = {
      addSheet: {
        properties: {
          sheetId,
          title: this.title,
          index: this.index,
          tabColorStyle: rgb(COLORS.header),
          gridProperties: {
            rowCount: 2, columnCount: columns.length, frozenRowCount: 1, frozenColumnCount: 1, hideGridlines: true,
          },
        },
      },
    };
    await this.ss.update([
      addSheet,
      ...columns.flatMap((c, i) => this.formatColumn(c, i)),
      { updateDimensionProperties: { range: { sheetId, dimension: 'ROWS', startIndex: 0, endIndex: 1 }, properties: { pixelSize: 44 }, fields: 'pixelSize' } },
      { updateDimensionProperties: { range: { sheetId, dimension: 'ROWS', startIndex: 1, endIndex: 2 }, properties: { pixelSize: 30 }, fields: 'pixelSize' } },
      {
        addBanding: {
          bandedRange: {
            range: { sheetId, startRowIndex: 0, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: columns.length },
            rowProperties: {
              headerColorStyle: rgb(COLORS.header), firstBandColorStyle: rgb(COLORS.white), secondBandColorStyle: rgb(COLORS.band),
            },
          },
        },
      },
      { setBasicFilter: { filter: { range: { sheetId, startRowIndex: 0, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: columns.length } } } },
      ...(status < 0 ? [] : STATUS_COLORS.flatMap(([background, foreground, values]) => values.map((value) => ({
        addConditionalFormatRule: {
          index: 0,
          rule: {
            // From the header on, so that rows added under it are included.
            ranges: [{ sheetId, startRowIndex: 0, startColumnIndex: status, endColumnIndex: status + 1 }],
            booleanRule: {
              condition: { type: 'TEXT_EQ', values: [{ userEnteredValue: value }] },
              format: { backgroundColorStyle: rgb(background), textFormat: { foregroundColorStyle: rgb(foreground), bold: true } },
            },
          },
        },
      })))),
      { createDeveloperMetadata: { developerMetadata: { metadataKey: META_DESIGN, metadataValue: DESIGN, location: { sheetId }, visibility: 'DOCUMENT' } } },
    ]);
  }

  /** Header, width, format and identity of one column. */
  formatColumn(c, index) {
    const { sheetId } = this;
    const column = { sheetId, startColumnIndex: index, endColumnIndex: index + 1 };
    const dimension = { sheetId, dimension: 'COLUMNS', startIndex: index, endIndex: index + 1 };
    const align = c.status || c.format ? 'CENTER' : 'LEFT';
    const common = { verticalAlignment: 'MIDDLE', horizontalAlignment: align, padding: { left: 10, right: 10, top: 2, bottom: 2 } };
    return [
      {
        updateCells: {
          range: { ...column, startRowIndex: 0, endRowIndex: 1 },
          rows: [{
            values: [{
              userEnteredValue: { stringValue: c.label },
              userEnteredFormat: {
                ...common,
                wrapStrategy: 'WRAP',
                textFormat: { bold: true, fontFamily: 'Roboto', fontSize: 10, foregroundColorStyle: rgb(COLORS.white) },
              },
            }],
          }],
          fields: 'userEnteredValue,userEnteredFormat',
        },
      },
      {
        repeatCell: {
          range: { ...column, startRowIndex: 1 },
          cell: {
            userEnteredFormat: {
              ...common,
              wrapStrategy: 'CLIP', // long text stays inside its own cell
              ...(c.format && { numberFormat: FORMATS[c.format] }),
              borders: { bottom: { style: 'SOLID', colorStyle: rgb(COLORS.line) } },
              textFormat: { bold: Boolean(c.bold), fontFamily: 'Roboto', fontSize: 10, foregroundColorStyle: rgb(COLORS.text) },
            },
          },
          fields: 'userEnteredFormat',
        },
      },
      { updateDimensionProperties: { range: dimension, properties: { pixelSize: c.width, hiddenByUser: Boolean(c.hidden) }, fields: 'pixelSize,hiddenByUser' } },
      {
        createDeveloperMetadata: {
          developerMetadata: {
            metadataKey: META_COLUMN, metadataValue: c.key, location: { dimensionRange: dimension }, visibility: 'DOCUMENT',
          },
        },
      },
    ];
  }

  /** Drops columns that are no longer used and adds the ones that now are. */
  async updateColumns(columns) {
    const requests = [];
    const wanted = new Set(columns.map((c) => c.key));
    const shift = (from, by) => {
      for (const [key, i] of this.columns) if (i >= from) this.columns.set(key, i + by);
    };
    for (const key of [...this.columns.keys()].filter((k) => !wanted.has(k))) {
      const index = this.columns.get(key);
      requests.push({ deleteDimension: { range: { sheetId: this.sheetId, dimension: 'COLUMNS', startIndex: index, endIndex: index + 1 } } });
      this.columns.delete(key);
      shift(index, -1);
    }
    columns.forEach((c, i) => {
      if (this.columns.has(c.key)) return;
      // Next to its neighbour in the list; "id" is last and always exists.
      const index = this.columns.get(columns.slice(i + 1).find((x) => this.columns.has(x.key)).key);
      requests.push({
        insertDimension: {
          range: { sheetId: this.sheetId, dimension: 'COLUMNS', startIndex: index, endIndex: index + 1 }, inheritFromBefore: false,
        },
      });
      shift(index, 1);
      this.columns.set(c.key, index);
      requests.push(...this.formatColumn(c, index));
    });
    if (requests.length) await this.ss.update(requests);
  }

  /** Writes column by column, so the user's own columns are not touched. */
  async write(rows, rowOf, columns) {
    const last = Math.max(...rowOf.values());
    const data = columns.map(({ key }) => {
      const cells = new Array(last - 1).fill(null); // null leaves a cell as it is
      for (const r of rows) cells[rowOf.get(r.id) - 2] = r[key] ?? '';
      const c = columnName(this.columns.get(key));
      return { range: `${this.title}!${c}2:${c}${last}`, majorDimension: 'COLUMNS', values: [cells] };
    });
    await this.ss.call('/values:batchUpdate', { valueInputOption: 'RAW', data });
  }
}
