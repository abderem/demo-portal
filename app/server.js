// Abder Lab clientless test app. One codebase, run three times: APP=portal|docs|arch.
// LAB ONLY: static test/test login, no CSRF protection, not hardened. Never expose to the internet.
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const APP = ['docs', 'arch'].includes(process.env.APP) ? process.env.APP : 'portal';
const MODE = process.env.LINK_MODE === 'path' ? 'path' : 'hosts';
const SECRET = process.env.SECRET || 'abder-lab-secret';
const VERSION = require('./package.json').version;
const ORIGIN = { portal: 'https://portal.abder.lab', docs: 'https://docs.abder.lab', arch: 'https://arch.abder.lab:7001' };
// docs and arch always emit absolute URLs to themselves; in path mode nginx rewrites them to /docs and /arch
const SELF = APP === 'portal' ? '' : ORIGIN[APP];
const DIR = path.join(process.env.DATA_DIR || '/data', APP);
fs.mkdirSync(DIR, { recursive: true });

// ---------- signed session cookie ('s') and hand-off token ('t') ----------
const mac = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
function sign(kind, ttlSec, now = Date.now()) {
  const p = `${kind}.test.${now + ttlSec * 1000}`;
  return `${p}.${mac(p)}`;
}
function verify(kind, value, now = Date.now()) {
  const v = String(value || ''), i = v.lastIndexOf('.');
  const p = v.slice(0, Math.max(i, 0)), sig = Buffer.from(v.slice(i + 1)), good = Buffer.from(mac(p));
  const [k, , exp] = p.split('.');
  return sig.length === good.length && crypto.timingSafeEqual(sig, good) && k === kind && Number(exp) > now;
}
const setSession = res => res.cookie('sid', sign('s', 8 * 3600), { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });

// ---------- links ----------
// portal -> docs/arch: token hand-off in hosts mode (F5); one host and the shared cookie in path mode
const xurl = (app, p) => MODE === 'path' ? `/${app}${p}` : `${ORIGIN[app]}${p}${p.includes('?') ? '&' : '?'}token=${sign('t', 300)}`;
const link = (app, p) => app === APP ? SELF + p : APP === 'portal' ? xurl(app, p) : ORIGIN[app] + p;
// after login, only bounce back to a known lab app, never to an arbitrary URL
function afterLogin(next) {
  const app = ['docs', 'arch'].find(a => String(next).startsWith(ORIGIN[a] + '/'));
  return app ? xurl(app, next.slice(ORIGIN[app].length)) : '/';
}

// ---------- data ----------
const OWNERS = ['A. Benali', 'S. Haddad', 'M. Rossi', 'L. Novak'];
const DOCS = ['Network Segmentation Standard', 'Remote Access Policy', 'Port Operations Handbook', 'Vendor Onboarding Checklist',
  'Incident Response Runbook', 'Customs Declaration Guide', 'Warehouse Safety Procedure', 'Data Classification Matrix',
  'Quarterly Capacity Report', 'Free Zone Tenant Agreement'].map((title, i) => (
  { id: i + 1, title, owner: OWNERS[i % 4], date: `2026-${String(i + 1).padStart(2, '0')}-15` }));
const findDoc = id => DOCS.find(d => String(d.id) === String(id));

// EICAR is assembled at runtime so neither the repo nor local AV ever sees the contiguous test string
const EICAR = ['X5O!P%@AP[4\\PZX54(P^)7CC)7}$EIC', 'AR-STANDARD-ANTIVI', 'RUS-TEST-FILE!$H+H*'].join('');

// minimal stored (uncompressed) zip writer: enough for eicar.zip and the clean .docx
function zip(files) {
  const parts = [], central = [];
  let off = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name), d = Buffer.from(data), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x21, 12); // date 1980-01-01
    h.writeUInt32LE(zlib.crc32(d), 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(off, 42);
    parts.push(h, n, d); central.push(c, n);
    off += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

function pdf(text) {
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let out = '%PDF-1.4\n';
  const offs = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
    + `trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const SAMPLES = {
  'eicar.txt': Buffer.from(EICAR),
  'eicar.com': Buffer.from(EICAR),
  'eicar.zip': zip([['eicar.com', EICAR]]),
  'clean.pdf': pdf('Clean test PDF for the Abder Lab clientless test app.'),
  'clean.docx': zip([
    ['[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`],
    ['_rels/.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/document.xml', `${XML}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Clean test document for the Abder Lab clientless test app.</w:t></w:r></w:p></w:body></w:document>`],
  ]),
};

// ---------- html ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const safe = n => path.basename(String(n)).replace(/[^\w.\- ]/g, '_').replace(/^\.+/, '_') || 'file';
const size = b => b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`;

const CSS = `
*{box-sizing:border-box}body{margin:0;font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f3f5f9;color:#172033}
a{color:#3b5bdb;text-decoration:none}a:hover{text-decoration:underline}
header{background:linear-gradient(120deg,#111a33,#27408b);color:#fff;padding:14px 24px;display:flex;flex-wrap:wrap;gap:8px 24px;align-items:center}
header a{color:#dbe4ff}.brand{font-weight:700;font-size:18px;color:#fff}.brand span{background:#4c6ef5;border-radius:999px;padding:2px 10px;font-size:12px;margin-left:6px;text-transform:uppercase}
nav{display:flex;flex-wrap:wrap;gap:4px 16px}.sub{background:#fff;border-bottom:1px solid #e3e8f0;padding:10px 24px}
main{max-width:1080px;margin:0 auto;padding:24px}h1{font-size:26px;margin:0 0 18px}
.card{background:#fff;border:1px solid #e3e8f0;border-radius:14px;padding:20px;box-shadow:0 1px 3px rgba(16,24,40,.06);margin-bottom:16px;overflow-x:auto}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:16px}.grid .card{margin:0}.grid h3{margin:0 0 4px}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:9px 10px;border-bottom:1px solid #edf0f5;vertical-align:top}th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#667085}
input[type=text],input[type=password],input[type=search]{width:100%;padding:10px 12px;border:1px solid #cdd5e0;border-radius:9px;font:inherit}
button,.btn{display:inline-block;background:#3b5bdb;color:#fff;border:0;border-radius:9px;padding:9px 16px;font:inherit;cursor:pointer}button:hover,.btn:hover{background:#2f4ac0;text-decoration:none}
button.link{background:none;color:#3b5bdb;padding:0}button.link:hover{background:none;text-decoration:underline}
.muted{color:#667085;font-size:13px}.err{background:#fde8e8;color:#b42318;border-radius:9px;padding:10px 12px;margin-bottom:12px}
.pill{background:#e7edff;color:#27408b;border-radius:999px;padding:2px 10px;font-size:12px;white-space:nowrap}
.drop{border:2px dashed #a9b7d6;border-radius:14px;padding:44px 16px;text-align:center;background:#f8faff;margin-bottom:14px}.drop.over{background:#e7edff;border-color:#3b5bdb}
.login{max-width:380px;margin:9vh auto}.login label{display:block;margin:12px 0 4px;font-weight:600}.login button{width:100%;margin-top:18px}
code{background:#eef1f6;border-radius:5px;padding:1px 5px;font-size:13px;word-break:break-all}footer{text-align:center;padding:20px}
img{max-width:100%;border-radius:10px}`;

const head = title => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Abder Lab</title><style>${CSS}</style></head><body>`;
const a = (href, text) => `<a href="${esc(href)}">${esc(text)}</a>`;
function page(title, body) {
  const local = [['/upload', 'Upload'], ['/files', 'Files'], ['/test-files', 'Test files'], ['/log', 'Request log']];
  if (APP === 'portal') local.unshift(['/', 'Home'], ['/profile', 'Profile'], ['/announcements', 'Announcements'], ['/about', 'About']);
  return `${head(title)}<header><a class="brand" href="${esc(link('portal', '/'))}">Abder Lab<span>${APP}</span></a>
<nav>${a(link('portal', '/'), 'Portal')}${a(link('portal', '/documents'), 'Documents')}${a(link('docs', '/'), 'Docs app')}${a(link('arch', '/'), 'Archive')}${a(SELF + '/logout', 'Log out')}</nav></header>
<nav class="sub">${local.map(([p, t]) => a(SELF + p, t)).join('')}</nav>
<main><h1>${esc(title)}</h1>${body}</main>
<footer class="muted">${APP} · mode <b>${MODE}</b> · v${VERSION} · isolated lab only</footer></body></html>`;
}

// ---------- app ----------
const app = express();
app.disable('x-powered-by');
app.use(express.urlencoded({ extended: false }));

// F9: last 50 requests, including the headers the publisher adds
const log = [];
app.use((req, res, next) => {
  log.unshift({ time: new Date().toISOString(), method: req.method, host: req.headers.host, path: req.originalUrl,
    ip: req.headers['x-real-ip'] || req.socket.remoteAddress, ua: req.headers['user-agent'],
    fwd: Object.entries(req.headers).filter(([k]) => k === 'via' || k === 'forwarded' || k.startsWith('x-forwarded-')) });
  log.length = Math.min(log.length, 50);
  next();
});

// auth: session cookie, or a hand-off token that is swapped for a cookie and stripped from the URL
app.use((req, res, next) => {
  const cookies = Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')));
  if (verify('t', req.query.token)) {
    setSession(res);
    const u = new URL(req.originalUrl, 'http://x');
    u.searchParams.delete('token');
    return res.redirect(SELF + u.pathname + u.search);
  }
  req.authed = verify('s', cookies.sid);
  if (req.authed || (APP === 'portal' && req.path === '/login')) return next();
  res.redirect(APP === 'portal' ? '/login' : `${ORIGIN.portal}/login?next=${encodeURIComponent(SELF + req.originalUrl)}`);
});

app.get('/logout', (req, res) => {
  res.clearCookie('sid', { path: '/' });
  res.redirect(APP === 'portal' ? '/login' : `${ORIGIN.portal}/logout`);
});

// ---------- shared: upload, files, samples, request log ----------
const upload = multer({
  storage: multer.diskStorage({ destination: DIR, filename: (req, f, cb) => cb(null, safe(f.originalname)) }),
  limits: { fileSize: 100 * 1024 * 1024 },
});

app.get('/upload', (req, res) => res.send(page('Upload', `<div class="card">
<form id="up" method="post" action="${SELF}/upload" enctype="multipart/form-data">
<div class="drop" id="drop"><b>Drag and drop files here</b><br><span class="muted">or pick them below · any type · up to 100 MB each</span></div>
<input type="file" name="files" id="files" multiple required> <button>Upload</button></form>
<p class="muted">Files are stored as-is under <code>${esc(DIR)}</code> and are never opened or executed by the server. A file with the same name is overwritten.</p></div>
<script>
const drop = document.getElementById('drop'), form = document.getElementById('up');
for (const ev of ['dragenter', 'dragover']) drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
// a dropped file goes through the same plain multipart form post as a picked one
drop.addEventListener('drop', e => { e.preventDefault(); document.getElementById('files').files = e.dataTransfer.files; drop.innerHTML = '<b>Uploading…</b>'; form.submit(); });
</script>`)));

app.post('/upload', upload.array('files'), (req, res) => res.redirect(303, `${SELF}/files`));

// F7: every file is offered three ways: plain GET, Content-Disposition: attachment, and fetch()+blob
const JS_DL = `<script>
document.addEventListener('click', async e => {
  const b = e.target.closest('.jsdl'); if (!b) return;
  try {
    const r = await fetch(b.dataset.url, { credentials: 'same-origin' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const l = document.createElement('a'); l.href = URL.createObjectURL(await r.blob()); l.download = b.dataset.name; l.click();
  } catch (err) { alert('JavaScript download failed or was blocked: ' + err.message); }
});
</script>`;
const dlCells = (base, name) => { const u = `${SELF}${base}/${encodeURIComponent(name)}`; return `<td>${a(u, 'Plain link')}</td><td>${a(u + '?att=1', 'Attachment')}</td>
<td><button class="link jsdl" data-url="${esc(u)}" data-name="${esc(name)}">JS download</button></td>`; };

app.get('/files', (req, res) => {
  const rows = fs.readdirSync(DIR).map(n => ({ n, st: fs.statSync(path.join(DIR, n)) })).sort((x, y) => y.st.mtimeMs - x.st.mtimeMs)
    .map(({ n, st }) => `<tr><td>${esc(n)}</td><td>${size(st.size)}</td><td>${st.mtime.toISOString().slice(0, 16).replace('T', ' ')}</td>${dlCells('/dl', n)}</tr>`);
  res.send(page('Files', `<div class="card"><table><tr><th>Name</th><th>Size</th><th>Uploaded (UTC)</th><th colspan="3">Download</th></tr>
${rows.join('') || '<tr><td colspan="6" class="muted">No files uploaded to this app yet.</td></tr>'}</table></div>
<p>${a(SELF + '/upload', 'Upload a file')}</p>${JS_DL}`));
});

app.get('/dl/:name', (req, res) => {
  const name = safe(req.params.name);
  // uploads are never rendered: always octet-stream + nosniff, even on the "plain" link
  // set via sendFile's headers option: sendFile would otherwise pick the type from the extension
  const headers = { 'Content-Type': 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' };
  if (req.query.att) headers['Content-Disposition'] = `attachment; filename="${name}"`;
  res.sendFile(path.join(DIR, name), { dotfiles: 'allow', headers }, err => {
    if (err && !res.headersSent) res.status(404).type('html').send(page('Not found', '<div class="card">No such file.</div>'));
  });
});

app.get('/test-files', (req, res) => res.send(page('Test files', `<div class="card"><table><tr><th>File</th><th>Size</th><th>Purpose</th><th colspan="3">Download</th></tr>
${Object.entries(SAMPLES).map(([n, b]) => `<tr><td>${n}</td><td>${size(b.length)}</td><td>${n.startsWith('eicar') ? '<span class="pill">EICAR test string</span>' : 'Clean, false-positive check'}</td>${dlCells('/sample', n)}</tr>`).join('')}</table>
<p class="muted">EICAR is the harmless industry test string that anti-malware engines detect on purpose. No real malware ships with this app. To test uploads, save a file from here (inside the lab) and upload it through the path under test.</p></div>${JS_DL}`)));

app.get('/sample/:name', (req, res) => {
  const name = req.params.name;
  if (!Object.hasOwn(SAMPLES, name)) return res.status(404).send(page('Not found', '<div class="card">No such sample.</div>'));
  res.type(path.extname(name) === '.com' ? 'application/octet-stream' : name);
  if (req.query.att) res.attachment(name);
  res.send(SAMPLES[name]);
});

app.get('/log', (req, res) => res.send(page('Request log', `<div class="card"><p class="muted">Last ${log.length} requests seen by the <b>${APP}</b> app (newest first). Client IP is the peer that connected to nginx.</p>
<table><tr><th>Time (UTC)</th><th>Host</th><th>Request</th><th>Client IP</th><th>User agent</th><th>Via / Forwarded headers</th></tr>
${log.map(r => `<tr><td>${r.time.slice(11, 19)}</td><td>${esc(r.host)}</td><td><code>${esc(r.method)} ${esc(r.path)}</code></td><td>${esc(r.ip)}</td><td class="muted">${esc(r.ua)}</td>
<td>${r.fwd.map(([k, v]) => `<code>${esc(k)}: ${esc(v)}</code>`).join('<br>') || '<span class="muted">none</span>'}</td></tr>`).join('')}</table></div>`)));

// ---------- document viewer (docs app, and the portal for V3 same-host) ----------
if (APP !== 'arch') {
  app.get('/doc/:id', (req, res) => {
    const d = findDoc(req.params.id);
    if (!d) return res.status(404).send(page('Not found', '<div class="card">No such document.</div>'));
    res.send(page(d.title, `<div class="card"><p class="muted">Document #${d.id} · ${d.date} · ${esc(d.owner)} · served by <b>${APP}</b></p>
<p>This is the lab copy of <b>${esc(d.title)}</b>. It exists to show that a document opened from the portal renders completely: this text, and the image below, which is a second request to the same app.</p>
<p>Lorem ipsum dolor sit amet, consectetur adipiscing elit. Integer nec odio. Praesent libero. Sed cursus ante dapibus diam. Sed nisi. Nulla quis sem at nibh elementum imperdiet.</p>
<img src="${SELF}/img/${d.id}.svg" alt="Figure for ${esc(d.title)}" width="640" height="220">
<p>${a(link('arch', `/search?doc=${d.id}`), 'Find this document in the archive')}</p></div>`));
  });
  app.get('/img/:id.svg', (req, res) => {
    const d = findDoc(req.params.id);
    if (!d) return res.sendStatus(404);
    res.type('svg').send(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 220"><defs><linearGradient id="g" x2="1"><stop stop-color="#111a33"/><stop offset="1" stop-color="#4c6ef5"/></linearGradient></defs>
<rect width="640" height="220" fill="url(#g)"/><text x="32" y="100" fill="#fff" font-family="sans-serif" font-size="26" font-weight="700">${esc(d.title)}</text>
<text x="32" y="140" fill="#dbe4ff" font-family="sans-serif" font-size="16">Figure 1 · document #${d.id} · image served by ${APP}</text></svg>`);
  });
}

// ---------- portal ----------
if (APP === 'portal') {
  const loginPage = (next, error) => `${head('Sign in')}<main class="login"><div class="card"><h1>Abder Lab Portal</h1>
<p class="muted">Sign in to continue. Lab credentials: <code>test</code> / <code>test</code></p>${error ? `<div class="err" role="alert">${esc(error)}</div>` : ''}
<form method="post" action="/login"><input type="hidden" name="next" value="${esc(next)}">
<label for="u">Username</label><input type="text" id="u" name="username" autocomplete="username" autofocus required>
<label for="p">Password</label><input type="password" id="p" name="password" autocomplete="current-password" required>
<button>Sign in</button></form></div></main></body></html>`;

  app.get('/login', (req, res) => req.authed ? res.redirect(afterLogin(req.query.next)) : res.send(loginPage(req.query.next)));
  app.post('/login', (req, res) => {
    if (req.body.username !== 'test' || req.body.password !== 'test') return res.status(401).send(loginPage(req.body.next, 'Wrong username or password.'));
    setSession(res);
    res.redirect(afterLogin(req.body.next));
  });

  app.get('/', (req, res) => res.send(page('Home', `<div class="grid">${[
    ['/documents', 'Documents', `${DOCS.length} documents, each reachable through five link types (V1–V5).`],
    [link('docs', '/'), 'Docs app', 'Searchable document list and viewer.'],
    [link('arch', '/'), 'Archive', 'Archive search on port 7001 in hosts mode.'],
    ['/upload', 'Upload', 'Drag-and-drop upload, any file type up to 100 MB.'],
    ['/test-files', 'Test files', 'EICAR as .txt, .com and .zip, plus a clean PDF and DOCX.'],
    ['/log', 'Request log', 'Last 50 requests with Via and X-Forwarded-* headers.'],
    ['/announcements', 'Announcements', '3 notices for lab users.'],
    ['/about', 'About', `Running in ${MODE} mode, version ${VERSION}.`],
  ].map(([h, t, d]) => `<div class="card"><h3>${a(h, t)}</h3><span class="muted">${esc(d)}</span></div>`).join('')}</div>`)));

  app.get('/profile', (req, res) => res.send(page('Profile', `<div class="card"><table>
<tr><th>Username</th><td>test</td></tr><tr><th>Display name</th><td>Lab Test User</td></tr><tr><th>Email</th><td>test@abder.lab</td></tr>
<tr><th>Role</th><td>Tester</td></tr><tr><th>Session</th><td>Signed cookie, 8 hours</td></tr></table></div>`)));

  app.get('/announcements', (req, res) => res.send(page('Announcements', [
    ['2026-11-30', 'Clientless test app is live', 'Use the Documents page to try each redirect variant through Browser Access.'],
    ['2026-11-24', 'Archive moved to port 7001', 'The archive app listens on 7001 on purpose, to reproduce the port-in-URL concern.'],
    ['2026-11-17', 'Upload storage is temporary', 'Uploaded files are wiped whenever the lab is reset. Do not store anything you need.'],
  ].map(([d, t, b]) => `<div class="card"><span class="pill">${d}</span><h3>${t}</h3>${b}</div>`).join(''))));

  app.get('/about', (req, res) => res.send(page('About', `<div class="card"><table>
<tr><th>Running mode</th><td><b>${MODE}</b> (${MODE === 'path' ? 'Mode B: path-based load balancer, everything under portal.abder.lab' : 'Mode A: separate hosts, as at JFDZ today'})</td></tr>
<tr><th>Version</th><td>${VERSION}</td></tr><tr><th>Node.js</th><td>${process.version}</td></tr>
<tr><th>Portal</th><td><code>${ORIGIN.portal}</code></td></tr>
<tr><th>Docs</th><td><code>${MODE === 'path' ? ORIGIN.portal + '/docs' : ORIGIN.docs}</code></td></tr>
<tr><th>Archive</th><td><code>${MODE === 'path' ? ORIGIN.portal + '/arch' : ORIGIN.arch}</code></td></tr></table>
<p class="muted">Switch mode with <code>LINK_MODE=hosts|path</code> in <code>.env</code>, then <code>docker compose up -d</code>.</p></div>`)));

  // redirect variants: the same document through every link type
  const sameHost = id => MODE === 'path' ? `/docs/doc/${id}` : `${ORIGIN.portal}/doc/${id}`;
  app.get('/documents', (req, res) => res.send(page('Documents', `<div class="card"><p class="muted">Each document is offered through five link types, to see which ones Netskope URL rewrite handles. Current mode: <b>${MODE}</b>.</p>
<table><tr><th>Document</th><th>V1 Direct link</th><th>V2 302 cross-host</th><th>V3 302 same host</th><th>V4 JavaScript</th><th>V5 Cross-port</th></tr>
${DOCS.map(d => `<tr><td>${esc(d.title)}<br><span class="muted">${d.date} · ${esc(d.owner)}</span></td>
<td>${a(xurl('docs', `/doc/${d.id}`), 'Open')}</td><td>${a(`/open/${d.id}`, 'Open')}</td><td>${a(`/open-same/${d.id}`, 'Open')}</td>
<td><button class="link jsgo" data-url="${esc(xurl('docs', `/doc/${d.id}`))}">Open</button></td><td>${a(xurl('arch', `/search?doc=${d.id}`), 'Archive')}</td></tr>`).join('')}</table></div>
<div class="card"><table><tr><th>Variant</th><th>Target in this mode</th></tr>
<tr><td>V1, V2, V4</td><td><code>${MODE === 'path' ? '/docs/doc/&lt;id&gt;' : ORIGIN.docs + '/doc/&lt;id&gt;?token=…'}</code></td></tr>
<tr><td>V3</td><td><code>${sameHost('&lt;id&gt;')}</code></td></tr>
<tr><td>V5</td><td><code>${MODE === 'path' ? '/arch/search?doc=&lt;id&gt;' : ORIGIN.arch + '/search?doc=&lt;id&gt;&amp;token=…'}</code></td></tr></table></div>
<script>document.addEventListener('click', e => { const b = e.target.closest('.jsgo'); if (b) window.location = b.dataset.url; });</script>`)));

  app.get('/open/:id', (req, res) => findDoc(req.params.id) ? res.redirect(xurl('docs', `/doc/${findDoc(req.params.id).id}`)) : res.sendStatus(404));
  app.get('/open-same/:id', (req, res) => findDoc(req.params.id) ? res.redirect(sameHost(findDoc(req.params.id).id)) : res.sendStatus(404));
}

// ---------- docs ----------
if (APP === 'docs') {
  app.get('/', (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const hits = DOCS.filter(d => `${d.title} ${d.owner} ${d.date}`.toLowerCase().includes(q));
    res.send(page('Documents', `<div class="card"><form method="get" action="${SELF}/" style="display:flex;gap:10px;margin-bottom:14px">
<input type="search" name="q" value="${esc(req.query.q)}" placeholder="Search title, owner or date" aria-label="Search documents"><button>Search</button></form>
<table><tr><th>Title</th><th>Date</th><th>Owner</th></tr>
${hits.map(d => `<tr><td>${a(`${SELF}/doc/${d.id}`, d.title)}</td><td>${d.date}</td><td>${esc(d.owner)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">No documents match.</td></tr>'}</table></div>`));
  });
}

// ---------- arch ----------
if (APP === 'arch') {
  const form = v => `<form method="get" action="${SELF}/search" style="display:flex;gap:10px"><input type="search" name="doc" value="${esc(v)}" placeholder="Document ID (1–${DOCS.length})" aria-label="Document ID"><button>Search</button></form>`;
  app.get('/', (req, res) => res.send(page('Archive search', `<div class="card">${form('')}<p class="muted">Example: ${a(`${SELF}/search?doc=3`, '/search?doc=3')}</p></div>`)));
  app.get('/search', (req, res) => {
    const d = findDoc(req.query.doc);
    res.status(d ? 200 : 404).send(page('Archive search', `<div class="card">${form(req.query.doc)}</div><div class="card">${d ? `<table>
<tr><th>Archive reference</th><td>ARC-2026-${String(d.id).padStart(4, '0')}</td></tr><tr><th>Document</th><td>${esc(d.title)}</td></tr>
<tr><th>Owner</th><td>${esc(d.owner)}</td></tr><tr><th>Archived on</th><td>${d.date}</td></tr>
<tr><th>Retention</th><td>7 years</td></tr><tr><th>Location</th><td>Vault B, box ${100 + d.id}</td></tr></table>` : 'No archived record for that document ID.'}</div>`));
  });
}

app.use((req, res) => res.status(404).send(page('Not found', '<div class="card">Nothing at this address.</div>')));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 500)
  .send(page('Error', `<div class="card"><div class="err">${esc(err.code === 'LIMIT_FILE_SIZE' ? 'File is larger than 100 MB.' : err.message)}</div></div>`)));

if (require.main === module) app.listen(3000, () => console.log(`${APP} listening on 3000, mode ${MODE}`));
module.exports = { sign, verify, safe, zip, afterLogin, SAMPLES };
