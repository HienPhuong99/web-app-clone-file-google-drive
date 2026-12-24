// Fake Drive + Sheets to check Code.gs logic offline. Run: node test/mock_test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');

let nextId = 0, sleeps = 0;
const items = {};
const iter = (arr) => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++], getContinuationToken: () => JSON.stringify(arr.slice(i).map((x) => x.getId())) }; };
const newId = (p) => (p + nextId++).padEnd(12, '_');
function mkFile(name, parent, fail = []) {
  const id = newId('f');
  const f = { id, name, parent, getId: () => id, getName: () => name, getMimeType: () => 'x', getUrl: () => 'u' + id, isTrashed: () => false,
    makeCopy: (n, d) => { if (fail.length) { const m = fail[0] === 'always' ? fail[1] : fail.shift(); throw new Error(m); } return mkFile(n, d.getId()); } };
  items[id] = f; return f;
}
function mkShortcut(name, parent, target) {
  const f = mkFile(name, parent);
  Object.assign(f, { getMimeType: () => 's', getTargetId: () => target.id, getTargetMimeType: () => (target.isFolder ? 'folder' : 'x'), getTargetResourceKey: () => target.rk || null });
  return f;
}
function mkFolder(name, parent) {
  const id = newId('d');
  const kids = (folder) => Object.values(items).filter((x) => x.parent === id && !!x.isFolder === folder);
  const d = { id, name, parent, isFolder: true, getId: () => id, getName: () => name, getUrl: () => 'u' + id,
    getFiles: () => iter(kids(false)), getFolders: () => iter(kids(true)),
    searchFiles: (q) => iter(kids(false).filter((x) => !q.includes('title') || q.includes(`'${x.name}'`))),
    searchFolders: (q) => iter(kids(true).filter((x) => q.includes(`'${x.name}'`))), createFolder: (n) => mkFolder(n, id) };
  items[id] = d; return d;
}

// --- Sheets / Properties / Lock fakes ---
const books = {};
// giống Sheets thật: dấu ' ở đầu chỉ để đánh dấu "đây là chữ", còn "=…" thành công thức, "1-2" thành ngày
const cell = (v) => typeof v !== 'string' ? v : v[0] === "'" ? v.slice(1) : /^[=+]/.test(v) ? '#CÔNG THỨC' : /^\d+[-/]\d+$/.test(v) ? '#NGÀY' : v;
function mkSheet(name) {
  const rows = [];
  return { name, rows, appendRow: (r) => rows.push(r.map(cell)), getLastRow: () => rows.length, setFrozenRows() {},
    getRange(a, c, nr = 1, nc = 1) {
      if (a === 'A:A') return { createTextFinder: (t) => ({ matchEntireCell() { return this; }, findNext: () => { const i = rows.findIndex((r) => String(r[0]) === t); return i < 0 ? null : { getRow: () => i + 1 }; } }) };
      return { setValues(v) { v.forEach((r, i) => { rows[a - 1 + i] = rows[a - 1 + i] || []; r.forEach((x, j) => { rows[a - 1 + i][c - 1 + j] = cell(x); }); }); return this; },
        setFontWeight() { return this; }, setValue(x) { rows[a - 1][c - 1] = x; }, getValues: () => rows.slice(a - 1, a - 1 + nr).map((r) => r.slice(c - 1, c - 1 + nc)) };
    } };
}
const SpreadsheetApp = {
  create(name) {
    const id = newId('s'); const sheets = [mkSheet('Sheet1')];
    const ss = { getId: () => id, getUrl: () => 'sheet:' + id, getSheets: () => sheets, getSheetByName: (n) => sheets.find((s) => s.name === n) || null,
      insertSheet: (n) => { const s = mkSheet(n); sheets.push(s); return s; }, deleteSheet: (s) => sheets.splice(sheets.indexOf(s), 1) };
    books[id] = ss; items[id] = { getId: () => id, isTrashed: () => false, name };
    return ss;
  },
  openById: (id) => books[id],
};
const props = {};
const PropertiesService = { getUserProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; }, deleteProperty: (k) => { delete props[k]; } }) };
const LockService = { getUserLock: () => ({ waitLock() {}, releaseLock() {} }) };
let uuid = 0;
const Utilities = { sleep: () => { sleeps++; }, getUuid: () => 'run' + String(uuid++).padStart(5, '0') + '-x' };

// --- Drive tree ---
const root = mkFolder('My Drive', null);
const src = mkFolder('SRC', 'shared');
['a', 'b', 'dup', 'dup'].forEach((n) => mkFile(n, src.id));
const sub = mkFolder('SUB', src.id); ['c', 'd'].forEach((n) => mkFile(n, sub.id));
const other = mkFolder('OTHER', 'shared'); mkFile('o', other.id);
mkShortcut('lối tắt OTHER', src.id, other); // lối tắt tới thư mục → copy cả thư mục
mkShortcut('vòng lặp', sub.id, src); // lối tắt trỏ ngược lên SRC → không lặp vô hạn
// lần copy dở trước: SRC/{a, dup} và SRC/SUB/{c}
const old = mkFolder('SRC', root.id); mkFile('a', old.id); mkFile('dup', old.id);
mkFile('c', mkFolder('SUB', old.id).id);

const mails = [];
const MailApp = { sendEmail: (m) => mails.push(m) };
const ctx = { MailApp, SpreadsheetApp, PropertiesService, LockService, Utilities, Date, JSON,
  DriveApp: { getFileById: (id) => { if (!items[id] || items[id].isFolder || items[id].rk) throw new Error('nf'); return items[id]; }, getFolderById: (id) => { if (!items[id] || items[id].rk) throw new Error('nf'); return items[id]; }, getRootFolder: () => root,
    getFileByIdAndResourceKey: (id, rk) => { if (!items[id] || items[id].isFolder || items[id].rk !== rk) throw new Error('nf'); return items[id]; },
    getFolderByIdAndResourceKey: (id, rk) => { if (!items[id] || !items[id].isFolder || items[id].rk !== rk) throw new Error('nf'); return items[id]; },
    continueFileIterator: (t) => iter(JSON.parse(t).map((id) => items[id])), continueFolderIterator: (t) => iter(JSON.parse(t).map((id) => items[id])) },
  MimeType: { SHORTCUT: 's', FOLDER: 'folder' }, Session: { getActiveUser: () => ({ getEmail: () => 'me' }), getEffectiveUser: () => ({ getEmail: () => 'me' }) } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../apps-script/Code.gs'), 'utf8'), ctx);

// như google.script.run: không Date, không khoá kết thúc bằng "__" ("User properties cannot end with __")
const noDates = (o) => JSON.stringify(o, function (k, v) { assert(!(this[k] instanceof Date), 'Date in job: ' + k); assert(!/__$/.test(k), 'key ends with __: ' + k); assert(v !== undefined || k === '', 'undefined in job: ' + k); return v; });
const link = (f) => 'https://drive.google.com/drive/folders/' + f.id;
function runAll(s, d, mode) { let job = ctx.cloneStart(s, d, mode); noDates(job); for (let i = 0; !job.done; i++) { assert(i < 50, 'chạy mãi không dừng'); job = JSON.parse(noDates(ctx.cloneStep(JSON.parse(JSON.stringify(job))))); } return job; }
const names = (f) => Object.values(items).filter((x) => x.parent === f && !x.isFolder).map((x) => x.name).sort();
const book = () => books[props.LOG_ID];
const runRow = (id) => book().getSheetByName('Lần chạy').rows.find((r) => r[0] === id);

// 1. Copy tiếp lần dở + lối tắt thư mục + chống vòng lặp
let job = runAll(link(src), '');
assert.strictEqual(job.url, 'u' + old.id, 'dùng lại thư mục gốc đã có');
assert.deepStrictEqual([job.copied, job.skipped, job.errors], [4, 3, 0]); // b, dup(2), d, OTHER/o
assert.deepStrictEqual(names(old.id), ['a', 'b', 'dup', 'dup']);
const oldOther = Object.values(items).find((x) => x.parent === old.id && x.name === 'OTHER');
assert(oldOther && names(oldOther.id).join() === 'o', 'copy thư mục mà lối tắt trỏ tới');
assert.strictEqual(Object.values(items).filter((x) => x.parent === old.id && x.isFolder).length, 2, 'không tạo trùng SUB, không lặp');
assert.strictEqual(runRow(job.id)[3], 'Xong');
assert(!Object.keys(props).some((k) => k.startsWith('run:')), 'nhả khoá khi xong');

// 2. Chạy lại: không có gì mới
job = runAll(link(src), '');
assert.deepStrictEqual([job.copied, job.skipped], [0, 7]);

// 3. Kiểm tra thiếu: không copy, không tạo thư mục, có đường dẫn
mkFile('e', sub.id); const nw = mkFolder('NEW', src.id); mkFile('x', nw.id);
const before = Object.keys(items).length;
job = runAll(link(src), '', 'check');
assert.deepStrictEqual(job.missingList.sort(), ['SRC/NEW/x', 'SRC/SUB/e']);
assert.strictEqual(Object.keys(items).length, before, 'kiểm tra không tạo gì');
assert.strictEqual(runRow(job.id)[3], 'Còn thiếu');
assert.strictEqual(book().getSheetByName('Tệp lỗi - thiếu').rows.filter((r) => r[0] === job.id && r[2] === 'Thiếu').length, 2);

// 4. Lỗi tạm thời: thử lại rồi thành công; lỗi cố định: ghi đường dẫn + loại
const s2 = mkFolder('S2', 'shared');
mkFile('t', s2.id, ['Rate Limit Exceeded', 'Rate Limit Exceeded']);
mkFile('p', s2.id, ['always', 'Access denied: DriveApp.']);
sleeps = 0;
job = runAll(link(s2), '');
assert.deepStrictEqual([job.copied, job.errors, sleeps], [1, 1, 2]);
assert(job.failed[0].startsWith('S2/p: Access denied') && job.failed[0].includes('tắt quyền'));
assert.strictEqual(runRow(job.id)[3], 'Xong, có lỗi');
assert.strictEqual(book().getSheetByName('Tệp lỗi - thiếu').rows.find((r) => r[0] === job.id)[2], 'Lỗi cố định');

// 5. Drive đầy: dừng ngay
const s3 = mkFolder('S3', 'shared');
['q1', 'q2', 'q3'].forEach((n) => mkFile(n, s3.id, ['always', "The user's Drive storage quota has been exceeded."]));
job = runAll(link(s3), '');
assert.strictEqual(job.errors, 1);
assert(job.stopped && runRow(job.id)[3].startsWith('Dừng: Drive của bạn đã hết dung lượng'));

// 6. Google bận liên tục 3 tệp: dừng
const s4 = mkFolder('S4', 'shared');
['r1', 'r2', 'r3', 'r4'].forEach((n) => mkFile(n, s4.id, ['always', 'User rate limit exceeded']));
job = runAll(link(s4), '');
assert.strictEqual(job.errors, 3);
assert(job.stopped.includes('bận liên tục'));

// 7. Khoá chống chạy trùng + hết hạn khoá
const s5 = mkFolder('S5', 'shared'); mkFile('z', s5.id);
const a = ctx.cloneStart(link(s5), ''); // chưa xong → đang giữ khoá
assert.throws(() => ctx.cloneStart(link(s5), ''), /đang được copy/);
ctx.cloneStart(link(s5), '', 'check'); // kiểm tra thì không bị khoá
const key = Object.keys(props).find((k) => k.startsWith('run:'));
props[key] = JSON.stringify({ id: a.id, until: Date.now() - 1 }); // tab cũ đóng, khoá hết hạn
const b = ctx.cloneStart(link(s5), '');
assert.notStrictEqual(b.id, a.id);

// 8. Lần trước chưa xong: "Đang chạy" quá 3 phút → Bị gián đoạn; Ẩn thì biến mất; lần mới nhất của cùng cặp nguồn→đích thắng
runRow(b.id)[2] = new Date(Date.now() - 10 * 60 * 1000);
let h = ctx.history();
const p = h.pending.find((x) => x.id === b.id);
assert(p && p.status === 'Bị gián đoạn' && runRow(b.id)[3] === 'Bị gián đoạn');
assert(!h.pending.some((x) => x.id === a.id), 'chỉ lần mới nhất của mỗi link');
assert(h.pending.some((x) => x.name === 'S2' && x.status === 'Xong, có lỗi'));
assert(!h.pending.some((x) => x.name === 'SRC'), 'đã xong thì không hiện');
ctx.hide(b.id);
h = ctx.history();
assert(!h.pending.some((x) => x.id === b.id));
assert.strictEqual(ctx.me().email, 'me');

// 9. Một tệp lẻ
const lone = mkFile('lẻ.pdf', 'shared');
job = runAll('https://drive.google.com/file/d/' + lone.id + '/view', '');
assert.deepStrictEqual([job.copied, job.done], [1, true]);
job = runAll('https://drive.google.com/file/d/' + lone.id + '/view', '', 'check');
assert.deepStrictEqual([job.skipped, job.missing], [1, 0]);

// 10. Mất kết nối rồi gửi lại (resync): tệp trùng tên đã copy trước token không làm bỏ sót bản trùng tên phía sau
const s6 = mkFolder('S6', 'shared'); ['dup', 'a', 'dup'].forEach((n) => mkFile(n, s6.id));
let j = ctx.cloneStart(link(s6), '');
const dst6 = Object.values(items).find((x) => x.parent === root.id && x.name === 'S6');
j.queue[0].subDone = true; j.queue[0].have = {}; j.queue[0].used = {};
mkFile('dup', dst6.id); j.queue[0].used['dup~'] = 1; // lượt trước đã copy 'dup' đầu tiên
j.queue[0].token = JSON.stringify(Object.values(items).filter((x) => x.parent === s6.id).slice(1).map((x) => x.id));
j.resync = true;
while (!j.done) j = JSON.parse(noDates(ctx.cloneStep(JSON.parse(noDates(j)))));
assert.deepStrictEqual(names(dst6.id), ['a', 'dup', 'dup'], 'dup thứ 2 vẫn được copy');
assert.strictEqual(j.id[0], 'r', 'mã lần chạy có tiền tố chữ');

// 11. Lỗi cố định ngoài từng tệp (thư mục nguồn bị xoá): báo "Lỗi: " để trình duyệt không thử lại
const s7 = mkFolder('S7', 'shared'); mkFile('k', s7.id);
const j7 = ctx.cloneStart(link(s7), '', 'check');
j7.queue[0].src = 'gone';
const getF = ctx.DriveApp.getFolderById;
ctx.DriveApp.getFolderById = (id) => { if (id === 'gone') throw new Error('Không thể tìm thấy mục có mã đã cung cấp.'); return getF(id); };
assert.throws(() => ctx.cloneStep(j7), /^Error: Lỗi: Không thể tìm thấy/);
ctx.DriveApp.getFolderById = getF;

// 12. Email tổng kết: 1 email, gửi cho chính người dùng, đếm link cần xem lại, chống chèn HTML
ctx.notify([
  { link: 'L1', mode: 'copy', name: 'A<b>', url: 'u1', done: true, copied: 3, skipped: 1, errors: 0, missing: 0 },
  { link: 'L2', mode: 'check', name: 'B', url: 'u2', done: true, copied: 0, skipped: 2, errors: 0, missing: 4 },
  { link: 'L3', mode: 'copy', error: 'Không mở được' },
]);
assert.strictEqual(mails.length, 1);
assert.strictEqual(mails[0].to, 'me');
assert.strictEqual(mails[0].subject, 'Drive Clone: xong 3 link, 2 cần xem lại');
assert(mails[0].htmlBody.includes('A&lt;b&gt;') && !mails[0].htmlBody.includes('A<b>'));
assert(mails[0].htmlBody.includes('Xong') && mails[0].htmlBody.includes('Còn thiếu') && mails[0].htmlBody.includes('Lỗi: Không mở được') && mails[0].htmlBody.includes('L3'));
ctx.notify([]); assert.strictEqual(mails.length, 1, 'không gửi email rỗng');

// 13. Link không mở được: báo lỗi và ghi 1 dòng "Lỗi: ..." vào nhật ký
const nRuns = book().getSheetByName('Lần chạy').rows.length;
assert.throws(() => ctx.cloneStart('https://drive.google.com/drive/folders/khong_ton_tai_123', ''), /Không mở được/);
const last = book().getSheetByName('Lần chạy').rows.slice(-1)[0];
assert.strictEqual(book().getSheetByName('Lần chạy').rows.length, nRuns + 1);
assert(last[3].startsWith('Lỗi: Không mở được') && last[6].includes('khong_ton_tai_123') && last[0][0] === 'r');

// 14. Job từ bản cũ đang chạy dở (khoá chưa có hậu tố): chuyển đổi, không copy lại tệp đã có
const s8 = mkFolder('S8', 'shared'); ['x1', 'x2', 'x3'].forEach((n) => mkFile(n, s8.id));
let j8 = ctx.cloneStart(link(s8), '');
const dst8 = Object.values(items).find((x) => x.parent === root.id && x.name === 'S8');
mkFile('x1', dst8.id); mkFile('x2', dst8.id);
delete j8.kv; j8.seen = { [s8.id]: 1 };
Object.assign(j8.queue[0], { subDone: true, have: { x1: 1, x2: 1 }, used: {} });
while (!j8.done) j8 = JSON.parse(noDates(ctx.cloneStep(JSON.parse(JSON.stringify(j8)))));
assert.deepStrictEqual(names(dst8.id), ['x1', 'x2', 'x3'], 'không copy trùng x1, x2');
assert.deepStrictEqual([j8.copied, j8.skipped], [1, 2]);

const kid = (parent, name) => Object.values(items).find((x) => x.parent === parent && x.name === name);

// 15. Thư mục đích nằm trong chính thư mục nguồn: copy một lần rồi dừng, không tự copy bản sao của mình mãi
for (const name of ['S15', 'IN']) {
  const s15 = mkFolder('S15', root.id); mkFile('m', s15.id); const in15 = mkFolder('IN', s15.id); mkFile('n', in15.id);
  const dst = name === 'IN' ? in15 : s15;
  job = runAll(link(s15), link(dst));
  const out = kid(dst.id, 'S15');
  assert.deepStrictEqual(names(out.id), ['m'], 'đích ' + name);
  assert.deepStrictEqual(names(kid(out.id, 'IN').id), ['n'], 'đích ' + name);
  assert(!kid(out.id, 'S15') && !kid(kid(out.id, 'IN').id, 'S15'), 'không lồng thêm bản sao, đích ' + name);
}

// 16. Hai thư mục con trùng tên gộp vào một thư mục đích: tệp trùng tên của thư mục thứ hai vẫn được copy
const s16 = mkFolder('S16', 'shared');
for (const own of ['chỉ1', 'chỉ2']) { const d = mkFolder('TRÙNG', s16.id); mkFile('bìa', d.id); mkFile(own, d.id); }
assert.strictEqual(runAll(link(s16), '', 'check').missing, 4);
job = runAll(link(s16), '');
assert.deepStrictEqual([job.copied, job.skipped], [4, 0]);
assert.deepStrictEqual(names(kid(kid(root.id, 'S16').id, 'TRÙNG').id), ['bìa', 'bìa', 'chỉ1', 'chỉ2']);
assert.strictEqual(runAll(link(s16), '', 'check').missing, 0);
job = runAll(link(s16), '');
assert.deepStrictEqual([job.copied, job.skipped], [0, 4], 'chạy lại không copy thêm');

// 17. Link chia sẻ kiểu cũ có resourcekey: tệp, thư mục, và lối tắt tới thư mục
const f17 = Object.assign(mkFile('cũ.pdf', 'shared'), { rk: '0-abc' });
assert.strictEqual(runAll(`https://drive.google.com/file/d/${f17.id}/view?usp=sharing&resourcekey=0-abc`, '').copied, 1);
const s17 = Object.assign(mkFolder('S17', 'shared'), { rk: '0-Kh_9' }); mkFile('g', s17.id);
assert.strictEqual(runAll(link(s17) + '?resourcekey=0-Kh_9&usp=sharing', '').copied, 1);
const s17b = mkFolder('S17B', 'shared'); mkShortcut('tắt', s17b.id, Object.assign(mkFolder('CÓ KHOÁ', 'shared'), { rk: '0-z' }));
mkFile('h', kid('shared', 'CÓ KHOÁ').id);
assert.strictEqual(runAll(link(s17b), '').copied, 1);

// 18. Tên tệp ghi vào nhật ký luôn là chữ, đúng nguyên văn
const s18 = mkFolder('=1+1', 'shared');
['=A1', '+x', "'nháy"].forEach((n) => mkFile(n, s18.id));
job = runAll(link(s18), '', 'check');
assert.strictEqual(runRow(job.id)[5], '=1+1');
assert.deepStrictEqual(book().getSheetByName('Tệp lỗi - thiếu').rows.filter((r) => r[0] === job.id).map((r) => r[3]).sort(), ["=1+1/'nháy", '=1+1/+x', '=1+1/=A1']);
const f18 = mkFile('3-4', 'shared');
job = runAll('https://drive.google.com/file/d/' + f18.id, '');
assert.strictEqual(runRow(job.id)[5], '3-4');

// 19. Bấm Dừng: nhả khoá, nhật ký ghi "Dừng", Tiếp tục chỉ copy phần còn thiếu
const s19 = mkFolder('S19', 'shared'); mkFile('v', s19.id);
const j19 = ctx.cloneStop(ctx.cloneStart(link(s19), ''));
noDates(j19);
assert(j19.done && j19.copied === 0 && runRow(j19.id)[3].startsWith('Dừng: '));
assert(!(('run:' + j19.key) in props), 'nhả khoá');
assert(ctx.history().pending.some((x) => x.id === j19.id));
assert.strictEqual(runAll(link(s19), '').copied, 1);

// 20. Link thư mục đích sai: nói rõ là do thư mục đích
assert.throws(() => ctx.cloneStart(link(s19), 'https://drive.google.com/drive/folders/khong_ton_tai_456'), /thư mục đích/);

console.log('mock test OK');
