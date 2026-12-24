/**
 * Drive Clone – copy tệp/thư mục được chia sẻ trên Google Drive vào Drive của bạn.
 * Deploy dạng Web app với "Execute as: User accessing the web app".
 * Mỗi lần chạy được ghi vào Google Sheet "Drive Clone – Nhật ký" trong Drive của người dùng.
 */
// Mỗi lần gọi chạy tối đa ~20 giây rồi trả về để giao diện cập nhật tiến độ (giới hạn cứng của Apps Script là 6 phút/lần).
const TIME_BUDGET_MS = 20 * 1000;
const LEASE_MS = 2 * 60 * 1000; // khoá chống chạy trùng 1 link; tự hết hạn nếu tab bị đóng / cúp điện
const STALE_MS = 3 * 60 * 1000; // "Đang chạy" mà 3 phút không cập nhật = bị gián đoạn
const LOG_NAME = 'Drive Clone – Nhật ký';
const RUNS = 'Lần chạy', FILES = 'Tệp lỗi - thiếu';
const RUN_COLS = ['Mã', 'Bắt đầu', 'Cập nhật', 'Trạng thái', 'Loại', 'Tên', 'Link nguồn', 'Thư mục đích', 'Tệp mới', 'Đã có / bỏ qua', 'Lỗi', 'Thiếu', 'Tệp cuối'];
const FILE_COLS = ['Mã lần chạy', 'Thời gian', 'Loại', 'Đường dẫn', 'Lý do', 'Link tệp nguồn'];
const LABEL = { temp: 'Lỗi tạm thời (đã thử lại 3 lần)', perm: 'Lỗi cố định', full: 'Drive đầy', daily: 'Hết hạn mức hôm nay' };

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Drive Clone')
    .setFaviconUrl('https://raw.githubusercontent.com/HienPhuong99/web-app-clone-file-google-drive/claude/cool-cannon-ken5nn/assets/icon-180.png')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// Chặn deploy nhầm "Execute as: Me" (khi đó mọi người sẽ copy vào Drive của chủ app).
function guard_() {
  const active = Session.getActiveUser().getEmail();
  if (!active || active !== Session.getEffectiveUser().getEmail()) {
    throw new Error('Web app phải được deploy với "Execute as: User accessing the web app".');
  }
}

/** Lấy {id, rk} từ link Drive/Docs hoặc ID trần; rk = resourcekey của link chia sẻ kiểu cũ (thiếu thì Google báo không tìm thấy). */
function parse_(text) {
  const s = String(text || '').trim();
  const m = s.match(/\/(?:d|folders)\/([\w-]{10,})/) || s.match(/[?&]id=([\w-]{10,})/) || s.match(/^([\w-]{10,})$/);
  if (!m) throw new Error('Không nhận ra link Google Drive: ' + s);
  return { id: m[1], rk: (s.match(/[?&]resourcekey=([\w-]+)/i) || [])[1] };
}

const file_ = (id, rk) => rk ? DriveApp.getFileByIdAndResourceKey(id, rk) : DriveApp.getFileById(id);
const folder_ = (id, rk) => rk ? DriveApp.getFolderByIdAndResourceKey(id, rk) : DriveApp.getFolderById(id);

/** Trả về {type:'file'|'folder', item, rk} – tự giải shortcut. */
function open_({ id, rk }) {
  try {
    const f = file_(id, rk);
    if (f.getMimeType() === MimeType.SHORTCUT) return open_({ id: f.getTargetId(), rk: f.getTargetResourceKey() });
    if (f.getMimeType() !== MimeType.FOLDER) return { type: 'file', item: f };
  } catch (e) { /* có thể là thư mục */ }
  try {
    return { type: 'folder', item: folder_(id, rk), rk };
  } catch (e) {
    throw new Error('Không mở được (link sai, chưa được chia sẻ với tài khoản này, hoặc đã bị xoá).');
  }
}

const q_ = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

/** Thư mục con cùng tên nếu đã có, không thì null. */
function find_(parent, name) {
  const it = parent.searchFolders(`title = '${q_(name)}' and trashed = false`);
  return it.hasNext() ? it.next() : null;
}

/** Dùng lại thư mục con cùng tên nếu đã có (để chạy tiếp lần copy dở), chưa có thì tạo. */
const subfolder_ = (parent, name) => find_(parent, name) || parent.createFolder(name);

// Khoá object trong job (ID thư mục, tên tệp) luôn có hậu tố "~": google.script.run từ chối khoá kết thúc bằng "__"
// (vd. ID "…WqI__" → "User properties cannot end with __", lượt chạy chết tại đó), và tên như "constructor" không đụng Object.prototype.
const k_ = (s) => s + '~';

/** Đếm tệp đã có trong thư mục đích theo tên: {tên~: số lượng} – tệp trùng tên sẽ được bỏ qua. */
function have_(folder) {
  const m = {};
  const it = folder.searchFiles('trashed = false');
  while (it.hasNext()) { const n = k_(it.next().getName()); m[n] = (m[n] || 0) + 1; }
  return m;
}

/** Bớt đi các tệp ở đích đã được ghép với tệp nguồn (used), để tệp trùng tên phía sau không bị bỏ sót. */
function unmatched_(have, used) {
  for (const n in used || {}) have[n] = Math.max(0, (have[n] || 0) - used[n]);
  return have;
}

/** Phân loại lỗi: full = Drive đầy, daily = hết hạn mức ngày, temp = Google bận (thử lại được), perm = còn lại. */
function kind_(msg) {
  const m = String(msg);
  if (/storage ?quota|insufficient storage|hết dung lượng|bộ nhớ.*đầy/i.test(m)) return 'full';
  if (/for one day|per day|daily limit|trong một ngày|mỗi ngày/i.test(m)) return 'daily';
  if (/rate ?limit|too many|try again|timed? ?out|backend|internal error|server error|unavailable|quá nhiều|thử lại|máy chủ/i.test(m)) return 'temp';
  return 'perm';
}

/** Chạy fn, gặp lỗi tạm thời thì chờ 2s, 5s, 10s rồi thử lại. */
function retry_(fn) {
  for (let i = 0; ; i++) {
    try { return fn(); } catch (e) {
      if (i >= 3 || kind_(e.message) !== 'temp') throw e;
      Utilities.sleep([2000, 5000, 10000][i]);
    }
  }
}

const url_ = (f) => { try { return f.getUrl(); } catch (e) { return ''; } };
const join_ = (path, name) => (path ? path + '/' : '') + name;

/** Ghi một tệp lỗi; Drive đầy / hết hạn mức / Google bận liên tục thì dừng cả lần chạy. */
function fail_(job, path, name, e, url) {
  const k = kind_(e.message), p = join_(path, name);
  const hint = k === 'perm' && /permission|access|denied|not allowed|quyền/i.test(e.message) ? ' (có thể chủ tệp đã tắt quyền tải xuống/sao chép, hoặc bạn không có quyền xem)' : '';
  job.errors++;
  if (job.failed.length < 100) job.failed.push(`${p}: ${e.message}${hint}`);
  job.rows.push([job.id, new Date(), LABEL[k], p, e.message + hint, url]);
  job.streak = k === 'temp' ? job.streak + 1 : 0;
  if (k === 'full') job.stopped = 'Drive của bạn đã hết dung lượng. Dọn bớt rồi bấm Tiếp tục.';
  else if (k === 'daily') job.stopped = 'Đã chạm hạn mức của Google hôm nay. Ngày mai bấm Tiếp tục.';
  else if (job.streak >= 3) job.stopped = 'Google báo bận liên tục (có thể đã chạm hạn mức ~750 GB copy/ngày). Đợi vài giờ rồi bấm Tiếp tục.';
}

function missing_(job, path, f) {
  const p = join_(path, f.getName());
  job.missing++;
  if (job.missingList.length < 100) job.missingList.push(p);
  job.rows.push([job.id, new Date(), 'Thiếu', p, '', url_(f)]);
}

/** Khoá theo cặp nguồn→đích để 2 tab/máy không copy cùng lúc (sinh tệp trùng). Chỉ áp dụng khi copy. */
function lease_(job, on) {
  if (job.mode !== 'copy') return;
  const lock = LockService.getUserLock();
  lock.waitLock(10000);
  try {
    const props = PropertiesService.getUserProperties(), k = 'run:' + job.key;
    const cur = JSON.parse(props.getProperty(k) || 'null');
    if (on && cur && cur.id !== job.id && cur.until > Date.now()) {
      throw new Error('Link này đang được copy ở tab hoặc máy khác. Đợi chạy xong; nếu tab đó đã đóng thì khoảng 2 phút nữa thử lại.');
    }
    if (on) props.setProperty(k, JSON.stringify({ id: job.id, until: Date.now() + LEASE_MS }));
    else if (cur && cur.id === job.id) props.deleteProperty(k);
  } finally {
    lock.releaseLock();
  }
}

// ---------- Nhật ký (Google Sheet) ----------

function sheet_(ss, name, cols) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** Mở sổ nhật ký; create=true thì tạo mới nếu chưa có (hoặc đã bị xoá). */
function book_(create) {
  const props = PropertiesService.getUserProperties();
  const id = props.getProperty('LOG_ID');
  if (id) {
    try { if (!DriveApp.getFileById(id).isTrashed()) return SpreadsheetApp.openById(id); } catch (e) { /* đã xoá */ }
  }
  if (!create) return null;
  const ss = SpreadsheetApp.create(LOG_NAME);
  const first = ss.getSheets()[0];
  sheet_(ss, RUNS, RUN_COLS);
  sheet_(ss, FILES, FILE_COLS);
  ss.deleteSheet(first);
  props.setProperty('LOG_ID', ss.getId());
  return ss;
}

const status_ = (j) => j.stopped ? 'Dừng: ' + j.stopped
  : !j.done ? (j.mode === 'check' ? 'Đang kiểm tra' : 'Đang chạy')
  : j.mode === 'check' ? (j.missing ? 'Còn thiếu' : j.errors ? 'Có tệp lỗi' : 'Đủ')
  : j.errors ? 'Xong, có lỗi' : 'Xong';

/** Dấu ' ở đầu để Sheets giữ nguyên chữ: tên tệp như "3-4" không bị đổi thành ngày hay số. */
const text_ = (row) => row.map((v) => typeof v === 'string' && /^['=+\-@\d]/.test(v) ? "'" + v : v);

/** Ghi/cập nhật dòng của lần chạy + đổ các dòng tệp lỗi/thiếu đang chờ. */
function logRun_(job, status) {
  const lock = LockService.getUserLock();
  lock.waitLock(20000);
  try {
    const ss = book_(true);
    const runs = sheet_(ss, RUNS, RUN_COLS);
    const vals = text_([job.id, new Date(job.started), new Date(), status, job.mode === 'check' ? 'Kiểm tra' : 'Copy', job.name,
      job.src, job.dst || 'My Drive', job.copied, job.skipped, job.errors, job.missing, job.last || '']);
    const hit = runs.getRange('A:A').createTextFinder(job.id).matchEntireCell(true).findNext();
    if (hit) runs.getRange(hit.getRow(), 1, 1, vals.length).setValues([vals]);
    else runs.appendRow(vals);
    if (job.rows.length) {
      const files = sheet_(ss, FILES, FILE_COLS);
      files.getRange(files.getLastRow() + 1, 1, job.rows.length, FILE_COLS.length).setValues(job.rows.map(text_));
    }
    job.rows = [];
    job.log = ss.getUrl();
  } finally {
    lock.releaseLock();
  }
}

/** Các lần copy chưa xong (bị gián đoạn / dừng / còn lỗi) – lần mới nhất của mỗi cặp nguồn→đích. */
function history() {
  guard_();
  const ss = book_(false);
  if (!ss) return { log: null, pending: [] };
  const sh = sheet_(ss, RUNS, RUN_COLS);
  const n = sh.getLastRow();
  if (n < 2) return { log: ss.getUrl(), pending: [] };
  const start = Math.max(2, n - 299);
  const rows = sh.getRange(start, 1, n - start + 1, RUN_COLS.length).getValues();
  const latest = {};
  rows.forEach((r, i) => {
    // "Đang chạy/Đang kiểm tra" mà lâu không cập nhật (tab đóng, mất mạng) → "Bị gián đoạn", cả lần Kiểm tra
    if (/^Đang/.test(r[3]) && Date.now() - new Date(r[2]).getTime() >= STALE_MS) {
      r[3] = 'Bị gián đoạn';
      sh.getRange(start + i, 4).setValue(r[3]);
    }
    if (r[4] === 'Copy') latest[r[6] + '>' + r[7]] = r;
  });
  const pending = [];
  Object.keys(latest).forEach((key) => {
    const r = latest[key], st = String(r[3]), updated = new Date(r[2]).getTime();
    if (/^Đang/.test(st) || st === 'Xong' || st === 'Đã ẩn') return; // đang chạy ở tab khác / đã xong
    pending.push({ id: String(r[0]), status: st, when: updated, name: String(r[5]), src: String(r[6]),
      dst: r[7] === 'My Drive' ? '' : String(r[7]), copied: Number(r[8]) || 0, errors: Number(r[10]) || 0 });
  });
  pending.sort((a, b) => b.when - a.when);
  return { log: ss.getUrl(), pending: pending.slice(0, 10) };
}

/** Ẩn một lần chạy khỏi danh sách "Lần trước chưa xong". */
function hide(id) {
  guard_();
  const ss = book_(false);
  if (!ss) return;
  const sh = sheet_(ss, RUNS, RUN_COLS);
  const hit = sh.getRange('A:A').createTextFinder(String(id)).matchEntireCell(true).findNext();
  if (hit) sh.getRange(hit.getRow(), 4).setValue('Đã ẩn');
}

const esc_ = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * Gửi 1 email tổng kết cho chính người dùng sau mỗi lượt bấm Clone / Kiểm tra.
 * items: [{name, link, url, mode, done, stopped, copied, skipped, errors, missing} | {name, link, error}]
 */
function notify(items) {
  guard_();
  items = (items || []).slice(0, 50);
  if (!items.length) return;
  const bad = items.filter((j) => j.error || j.stopped || j.errors || j.missing).length;
  const lines = items.map((j) => {
    const st = j.error ? 'Lỗi: ' + j.error : status_(j);
    const n = j.error ? '' : j.mode === 'check' ? `đã có ${j.skipped || 0}, thiếu ${j.missing || 0}, lỗi ${j.errors || 0}`
      : `${j.copied || 0} tệp mới, bỏ qua ${j.skipped || 0}, lỗi ${j.errors || 0}`;
    const name = j.url ? `<a href="${esc_(j.url)}">${esc_(j.name)}</a>` : esc_(j.name || j.link);
    return `<li><b>${name}</b> – ${esc_(st)}${n ? '<br>' + esc_(n) : ''}</li>`;
  });
  const ss = book_(false);
  MailApp.sendEmail({
    to: Session.getActiveUser().getEmail(),
    name: 'Drive Clone',
    subject: `Drive Clone: xong ${items.length} link${bad ? `, ${bad} cần xem lại` : ''}`,
    htmlBody: `<ul>${lines.join('')}</ul>` + (ss ? `<p><a href="${esc_(ss.getUrl())}">Xem nhật ký đầy đủ</a></p>` : ''),
  });
}

function me() {
  guard_();
  return Object.assign({ email: Session.getActiveUser().getEmail() }, history());
}

// ---------- Copy / Kiểm tra ----------

/**
 * Bắt đầu. source: link tệp/thư mục; dest: link thư mục đích (trống = My Drive);
 * mode: 'copy' hoặc 'check' (chỉ liệt kê tệp còn thiếu ở đích, không copy).
 * Trả về job; client gọi cloneStep(job) lặp lại cho đến khi job.done.
 */
function cloneStart(source, dest, mode) {
  guard_();
  mode = mode === 'check' ? 'check' : 'copy';
  try {
    return start_(source, dest, mode);
  } catch (e) {
    // link không mở được / đang copy ở tab khác: ghi vào nhật ký để xem lại được (trước đây chỉ hiện trên màn hình)
    try {
      logRun_({ id: 'r' + Utilities.getUuid().slice(0, 8), mode, started: Date.now(), name: '(không mở được)', src: String(source).trim(),
        dst: String(dest || '').trim(), copied: 0, skipped: 0, errors: 0, missing: 0, rows: [] }, 'Lỗi: ' + e.message);
    } catch (e2) { /* vẫn báo lỗi gốc */ }
    throw e;
  }
}

function start_(source, dest, mode) {
  const src = open_(parse_(source));
  let dstRoot = null;
  if (String(dest || '').trim()) {
    const to = parse_(dest);
    try { dstRoot = folder_(to.id, to.rk); } catch (e) {
      throw new Error('Không mở được thư mục đích (link sai, không phải thư mục, hoặc tài khoản này không có quyền).');
    }
  } else dstRoot = DriveApp.getRootFolder();
  const name = src.item.getName();
  const job = {
    // mã có tiền tố chữ: mã toàn số / dạng "12e45678" bị Sheets đổi thành số → không tìm lại được dòng
    id: 'r' + Utilities.getUuid().slice(0, 8), mode, started: Date.now(), src: String(source).trim(), dst: String(dest || '').trim(),
    key: src.item.getId() + '>' + dstRoot.getId(), name, url: url_(src.item),
    copied: 0, skipped: 0, errors: 0, missing: 0, failed: [], missingList: [], rows: [], streak: 0, seen: {}, queue: [], done: false, kv: 1,
  };
  lease_(job, true);
  if (src.type === 'file') {
    const existing = dstRoot.searchFiles(`title = '${q_(name)}' and trashed = false`);
    if (existing.hasNext()) { job.skipped = 1; job.url = existing.next().getUrl(); }
    else if (mode === 'check') missing_(job, '', src.item);
    else {
      try { job.url = retry_(() => src.item.makeCopy(name, dstRoot)).getUrl(); job.copied = 1; job.last = name; }
      catch (e) { fail_(job, '', name, e, url_(src.item)); }
    }
    job.done = true;
    return finish_(job);
  }
  const root = mode === 'check' ? find_(dstRoot, name) : subfolder_(dstRoot, name);
  if (root) job.url = root.getUrl();
  const id = src.item.getId();
  job.seen[k_(id)] = 1;
  if (root) job.seen[k_(root.getId())] = 1; // đích nằm trong nguồn: không copy lại chính bản sao
  job.queue.push({ src: id, rk: src.rk || null, dst: root && root.getId(), path: name, token: null, subDone: false });
  return finish_(job);
}

/** Copy (hoặc kiểm tra) tiếp cho đến khi hết giờ hoặc xong. */
function cloneStep(job) {
  guard_();
  lease_(job, true); // lần gửi lại có thể đến sau khi khoá hết hạn: tab/máy khác đã "Tiếp tục" thì dừng trước khi copy trùng
  try {
    step_(job);
  } catch (e) {
    try { logRun_(job, 'Lỗi: ' + e.message); lease_(job, false); } catch (e2) { /* vẫn báo lỗi gốc */ }
    // lỗi cố định (thư mục bị xoá / hết quyền): gắn "Lỗi: " để trình duyệt không thử lại vô ích
    throw kind_(e.message) === 'perm' ? new Error('Lỗi: ' + e.message) : e;
  }
  return finish_(job);
}

/** Người dùng bấm Dừng: ghi nhật ký, nhả khoá; "Tiếp tục" sẽ copy phần còn lại. */
function cloneStop(job) {
  guard_();
  job.stopped = 'Bạn đã bấm Dừng.' + (job.mode === 'copy' ? ' Bấm Tiếp tục để copy phần còn lại.' : '');
  return finish_(job);
}

function finish_(job) {
  if (job.stopped) job.done = true;
  lease_(job, !job.done);
  logRun_(job, status_(job));
  return job;
}

/** Đưa một thư mục con (hoặc thư mục mà lối tắt trỏ tới) vào hàng đợi; bỏ qua nếu đã gặp (lối tắt vòng lặp). */
function enqueue_(job, task, dstFolder, folder, rk) {
  const id = folder.getId();
  if (job.seen[k_(id)]) return;
  job.seen[k_(id)] = 1;
  const name = folder.getName();
  const dst = !dstFolder ? null : job.mode === 'check' ? find_(dstFolder, name) : subfolder_(dstFolder, name);
  if (dst) job.seen[k_(dst.getId())] = 1;
  job.queue.push({ src: id, rk: rk || null, dst: dst && dst.getId(), path: join_(task.path, name), token: null, subDone: false });
}

function step_(job) {
  const t0 = Date.now();
  const outOfTime = () => Date.now() - t0 > TIME_BUDGET_MS;
  if (!job.kv) { // job từ bản cũ đang chạy dở: khoá chưa có hậu tố "~"
    const fix = (o) => { const m = {}; for (const n in o || {}) m[k_(n)] = o[n]; return m; };
    job.seen = fix(job.seen);
    job.queue.forEach((t) => { if (t.have) t.have = fix(t.have); if (t.used) t.used = fix(t.used); });
    job.kv = 1;
  }
  // Trình duyệt gửi lại sau khi mất kết nối: lần trước có thể đã copy thêm tệp mà job này chưa biết → đếm lại tệp ở đích,
  // trừ đi các tệp đã xử lý trước token (task.used) vì vòng lặp sẽ không gặp lại chúng – nếu không, tệp trùng tên phía sau bị bỏ sót
  if (job.resync) {
    const t = job.queue[0];
    if (t && t.subDone && t.dst) {
      t.have = unmatched_(retry_(() => have_(DriveApp.getFolderById(t.dst))), t.used);
    }
    job.resync = false;
  }
  while (job.queue.length && !job.stopped) {
    const task = job.queue[0];
    const dstFolder = task.dst ? retry_(() => DriveApp.getFolderById(task.dst)) : null; // null: chế độ kiểm tra, đích chưa có thư mục này
    if (!task.subDone) {
      // có giới hạn giờ: thư mục có hàng nghìn thư mục con (mỗi cái 1 lần tìm/tạo) không làm 1 lượt vượt 6 phút
      const subs = retry_(() => task.subToken ? DriveApp.continueFolderIterator(task.subToken) : folder_(task.src, task.rk).getFolders());
      while (subs.hasNext()) {
        if (outOfTime()) { task.subToken = subs.getContinuationToken(); return; }
        enqueue_(job, task, dstFolder, subs.next()); // gặp lại thư mục đã thêm thì enqueue_ bỏ qua (job.seen)
      }
      task.used = task.used || {}; // có sẵn nếu thư mục trùng tên trước đó đã ghép vào cùng đích
      task.have = dstFolder ? unmatched_(retry_(() => have_(dstFolder)), task.used) : {};
      task.subDone = true;
    }
    task.used = task.used || {}; // job từ bản cũ đang chạy dở chưa có trường này
    const files = retry_(() => task.token ? DriveApp.continueFileIterator(task.token) : folder_(task.src, task.rk).getFiles());
    while (files.hasNext()) {
      if (outOfTime()) { task.token = files.getContinuationToken(); return; }
      let f = files.next(), name = f.getName();
      const srcUrl = url_(f);
      try {
        if (f.getMimeType() === MimeType.SHORTCUT) {
          // tệp chia sẻ qua link cũ / Classroom cần resource key, thiếu thì Drive báo "Không thể tìm thấy mục có mã đã cung cấp"
          const id = f.getTargetId(), rk = f.getTargetResourceKey();
          if (f.getTargetMimeType() === MimeType.FOLDER) {
            enqueue_(job, task, dstFolder, folder_(id, rk), rk);
            continue;
          }
          f = file_(id, rk);
          name = f.getName();
        }
        const key = k_(name), used = () => { task.used[key] = (task.used[key] || 0) + 1; };
        if (task.have[key]) { task.have[key]--; used(); job.skipped++; continue; } // đã có ở đích → bỏ qua
        if (job.mode === 'check') { missing_(job, task.path, f); continue; }
        // ponytail: lỗi "timed out" sau khi Google đã copy xong có thể sinh 1 bản trùng khi thử lại; hiếm, chấp nhận
        retry_(() => f.makeCopy(name, dstFolder));
        used();
        job.copied++;
        job.streak = 0;
        job.last = join_(task.path, name);
      } catch (e) {
        fail_(job, task.path, name, e, srcUrl);
        if (job.stopped) return;
      }
    }
    job.queue.shift();
    // hai thư mục nguồn trùng tên gộp vào một đích: báo cho thư mục sau biết tệp nào ở đích đã có chủ
    if (task.dst) job.queue.forEach((t) => { if (t.dst === task.dst) t.used = Object.assign({}, task.used); });
    if (outOfTime()) return;
  }
  job.done = true;
}
