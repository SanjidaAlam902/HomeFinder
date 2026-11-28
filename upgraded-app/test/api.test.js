'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), bcrypt = require('bcryptjs');
const { createApp } = require('../src/app'), { createTestDb } = require('./db');

let server, base, db, uploadDir, mails = [], seq = 0;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 2)]);
const PW = 'Sup3rSecret99';

function client() {
  let cookie = '';
  const call = async (method, url, { json, form, headers = {} } = {}) => {
    const o = { method, headers: { ...headers } };
    if (cookie) o.headers.cookie = cookie;
    if (json !== undefined) { o.headers['content-type'] = 'application/json'; o.body = JSON.stringify(json); }
    if (form) o.body = form;
    const r = await fetch(base + url, o), sc = r.headers.getSetCookie();
    for (const c of sc) { const kv = c.split(';')[0]; cookie = /Expires=Thu, 01 Jan 1970|Max-Age=0/i.test(c) || kv.endsWith('=') ? '' : kv; }
    const t = await r.text(); let body; try { body = JSON.parse(t); } catch { body = t; }
    return { status: r.status, body, headers: r.headers, setCookie: sc };
  };
  return { call, get: (u, o) => call('GET', u, o), post: (u, json, o) => call('POST', u, { json, ...o }), put: (u, o) => call('PUT', u, o),
    patch: (u, json) => call('PATCH', u, { json }), del: (u, json) => call('DELETE', u, { json }), get cookie() { return cookie; }, set cookie(v) { cookie = v; } };
}
async function makeUser(role = 'seeker', extra = {}) {
  const email = `u${++seq}-${role}@test.example`, [r] = await db.execute('INSERT INTO users (name,email,password_hash,role,is_banned) VALUES (?,?,?,?,?)',
    [extra.name || `Test ${role} ${seq}`, email, bcrypt.hashSync(PW, 4), role, extra.banned ? 1 : 0]);
  const c = client(); if (!extra.noLogin) { const l = await c.post('/api/auth/login', { email, password: PW }); assert.equal(l.status, 200, 'login failed in helper'); }
  return { c, id: r.insertId, email };
}
const listingForm = (o = {}, files = [PNG]) => {
  const f = new FormData(), v = { title: 'Sunny two bedroom flat', description: 'A bright flat close to shops, schools and transport links.', type: 'apartment', listing_type: 'rent',
    price: '30000', bedrooms: '2', bathrooms: '2', address: '12 Lake Road', city: 'Dhaka', lat: '23.78', lng: '90.41', area_sqft: '950', amenities: JSON.stringify(['parking', 'wifi']), ...o };
  for (const [k, x] of Object.entries(v)) if (x !== undefined) f.append(k, x);
  files.forEach((b, i) => f.append('images', new Blob([b], { type: 'image/png' }), `p${i}.png`));
  return f;
};
const publish = async (owner, admin, o, files) => {
  const r = await owner.c.call('POST', '/api/properties', { form: listingForm(o, files) }); assert.equal(r.status, 201, JSON.stringify(r.body));
  const a = await admin.c.patch(`/api/admin/properties/${r.body.id}`, { status: 'Approved' }); assert.equal(a.status, 200); return r.body.id;
};

before(async () => {
  db = createTestDb(); uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-up-'));
  const app = createApp({ db, mailer: { send: async m => { mails.push(m); } }, config: { jwtSecret: 'x'.repeat(48), uploadDir, publicDir: path.join(__dirname, '..', 'public'), bcryptCost: 4, baseUrl: 'https://homes.example' } });
  await new Promise(r => { server = app.listen(0, r); }); base = 'http://127.0.0.1:' + server.address().port;
});
after(() => { server.close(); fs.rmSync(uploadDir, { recursive: true, force: true }); });

test('health and config', async () => {
  const c = client(); assert.equal((await c.get('/api/health')).body.ok, true);
  const cfg = (await c.get('/api/config')).body; assert.ok(cfg.amenities.includes('parking')); assert.equal(cfg.currency, 'BDT');
});

test('security headers: strict CSP, nosniff, no framing, API not cacheable', async () => {
  const r = await client().get('/api/config'), csp = r.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'(;|$)/); assert.match(csp, /frame-ancestors 'none'/); assert.match(csp, /object-src 'none'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff'); assert.equal(r.headers.get('cache-control'), 'no-store'); assert.equal(r.headers.get('x-powered-by'), null);
});

test('registration validates input and sets a hardened cookie', async () => {
  const c = client(), ok = { name: 'Asha Rahman', email: 'asha@test.example', password: PW, role: 'seeker' };
  assert.equal((await c.post('/api/auth/register', { ...ok, password: 'short1' })).status, 400);
  assert.equal((await c.post('/api/auth/register', { ...ok, password: 'onlyletters' })).status, 400);
  assert.equal((await c.post('/api/auth/register', { ...ok, password: 'password123' })).status, 400, 'common password rejected');
  assert.equal((await c.post('/api/auth/register', { ...ok, email: 'nope' })).status, 400);
  assert.equal((await c.post('/api/auth/register', { ...ok, role: 'admin' })).status, 400, 'cannot self-register as admin');
  const r = await c.post('/api/auth/register', ok); assert.equal(r.status, 201); assert.equal(r.body.role, 'seeker'); assert.equal(r.body.password_hash, undefined);
  assert.match(r.setCookie[0], /HttpOnly/); assert.match(r.setCookie[0], /SameSite=Strict/);
  assert.equal((await client().post('/api/auth/register', ok)).status, 409, 'duplicate email');
  const [[row]] = await db.execute('SELECT password_hash FROM users WHERE email=?', [ok.email]); assert.ok(row.password_hash.startsWith('$2'), 'bcrypt hash stored');
  assert.equal((await c.get('/api/me')).body.email, ok.email);
});

test('login: wrong password is generic, repeated failures are throttled, success is not penalised', async () => {
  const u = await makeUser('seeker', { noLogin: true }), c = client();
  for (let i = 0; i < 8; i++) { const r = await c.post('/api/auth/login', { email: u.email, password: 'wrong-' + i }); assert.equal(r.status, 401); assert.equal(r.body.error, 'Incorrect email or password'); }
  assert.equal((await c.post('/api/auth/login', { email: u.email, password: PW })).status, 429, 'locked after 8 failures');
  assert.equal((await c.post('/api/auth/login', { email: 'nobody@test.example', password: 'x' })).status, 401, 'other emails unaffected');
});

test('role and session checks', async () => {
  const anon = client(), seeker = await makeUser('seeker'), owner = await makeUser('owner');
  assert.equal((await anon.post('/api/properties', {})).status, 401);
  assert.equal((await seeker.c.call('POST', '/api/properties', { form: listingForm() })).status, 403);
  assert.equal((await owner.c.get('/api/admin/stats')).status, 403);
  assert.equal((await seeker.c.get('/api/favorites')).status, 200); assert.equal((await owner.c.get('/api/favorites')).status, 403);
  const forged = client(); forged.cookie = 'token=eyJhbGciOiJub25lIn0.eyJpZCI6MX0.'; assert.equal((await forged.get('/api/me')).body, null, 'unsigned token ignored');
});

test('CSRF: cross-site, malformed and mismatched origins are refused', async () => {
  const s = await makeUser('seeker');
  for (const headers of [{ origin: 'https://evil.example' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }]) {
    const r = await s.c.call('POST', '/api/auth/logout', { json: {}, headers }); assert.equal(r.status, 403, JSON.stringify(headers));
  }
  assert.equal((await s.c.get('/api/me')).body.id, s.id, 'still logged in after blocked attempts');
  assert.equal((await s.c.call('POST', '/api/auth/logout', { json: {}, headers: { origin: base } })).status, 200, 'same-origin allowed');
});

test('listing lifecycle: validation, pending, moderation, rejection reason, public visibility', async () => {
  const owner = await makeUser('owner'), admin = await makeUser('admin'), anon = client();
  const bad1 = await owner.c.call('POST', '/api/properties', { form: listingForm({ price: '-5' }) }); assert.equal(bad1.status, 400);
  const bad2 = await owner.c.call('POST', '/api/properties', { form: listingForm({ lat: '999' }) }); assert.equal(bad2.status, 400);
  const bad3 = await owner.c.call('POST', '/api/properties', { form: listingForm({}, []) }); assert.equal(bad3.status, 400);
  const fake = await owner.c.call('POST', '/api/properties', { form: listingForm({}, [Buffer.from('<script>alert(1)</script>padding padding')]) });
  assert.equal(fake.status, 400, 'non-image content disguised as image/png rejected'); assert.equal(fs.readdirSync(uploadDir).length, 0, 'nothing written for rejected uploads');
  const mk = await owner.c.call('POST', '/api/properties', { form: listingForm({ title: 'Lifecycle <b>flat</b>' }, [PNG, JPG]) }); assert.equal(mk.status, 201); const pid = mk.body.id;
  assert.equal(fs.readdirSync(uploadDir).length, 2); assert.ok(fs.readdirSync(uploadDir).every(f => /^[a-f0-9]{32}\.(png|jpg)$/.test(f)), 'random server-chosen names');
  assert.equal((await anon.get(`/api/properties/${pid}`)).status, 404, 'pending listing hidden');
  assert.equal((await anon.get('/api/properties')).body.rows.some(r => r.id === pid), false);
  assert.equal((await owner.c.get(`/api/properties/${pid}`)).body.status, 'Pending');
  assert.equal((await admin.c.patch(`/api/admin/properties/${pid}`, { status: 'Rejected' })).status, 400, 'reason required');
  assert.equal((await admin.c.patch(`/api/admin/properties/${pid}`, { status: 'Rejected', reason: 'Photos are too dark' })).status, 200);
  assert.equal((await owner.c.get(`/api/properties/${pid}`)).body.reject_reason, 'Photos are too dark');
  assert.equal((await admin.c.patch(`/api/admin/properties/${pid}`, { status: 'Approved' })).status, 200);
  const pub = (await anon.get(`/api/properties/${pid}`)).body; assert.equal(pub.title, 'Lifecycle <b>flat</b>', 'API returns text verbatim (client escapes)');
  assert.equal(pub.owner_id, undefined); assert.equal(pub.reject_reason, undefined); assert.equal(pub.views, undefined); assert.deepEqual(pub.amenities, ['parking', 'wifi']); assert.equal(pub.images.length, 2);
  const log = (await admin.c.get('/api/admin/audit')).body; assert.ok(log.some(l => l.action === 'reject_listing' && l.detail === 'Photos are too dark') && log.some(l => l.action === 'approve_listing'));
});

test('ownership: other owners cannot edit, delete, toggle or reply (IDOR)', async () => {
  const a = await makeUser('owner'), b = await makeUser('owner'), admin = await makeUser('admin'), s = await makeUser('seeker');
  const pid = await publish(a, admin);
  assert.equal((await b.c.call('PUT', `/api/properties/${pid}`, { form: listingForm({ title: 'Hijacked listing' }) })).status, 404);
  assert.equal((await b.c.del(`/api/properties/${pid}`)).status, 404);
  assert.equal((await b.c.patch(`/api/properties/${pid}/availability`, { available: false })).status, 404);
  assert.equal((await s.c.post(`/api/properties/${pid}/inquiries`, { message: 'Is it available?' })).status, 201);
  const [[inq]] = await db.execute('SELECT id FROM inquiries WHERE property_id=?', [pid]);
  assert.equal((await b.c.post(`/api/inquiries/${inq.id}/reply`, { reply: 'I am not the owner' })).status, 404);
  assert.equal((await b.c.get('/api/inquiries')).body.length, 0, 'inbox only shows own listings');
  assert.equal((await a.c.get(`/api/properties/${pid}`)).body.title, 'Sunny two bedroom flat');
});

test('editing: photos kept/added/removed on disk, edit returns listing to review', async () => {
  const o = await makeUser('owner'), admin = await makeUser('admin');
  const pid = await publish(o, admin, {}, [PNG, JPG]); const before = (await o.c.get(`/api/properties/${pid}`)).body.images; assert.equal(before.length, 2);
  const f = listingForm({ title: 'Edited sunny flat', keep: JSON.stringify([before[0]]) }, [PNG]);
  assert.equal((await o.c.call('PUT', `/api/properties/${pid}`, { form: f })).status, 200);
  const after = (await o.c.get(`/api/properties/${pid}`)).body; assert.equal(after.status, 'Pending'); assert.equal(after.images.length, 2); assert.ok(after.images.includes(before[0]) && !after.images.includes(before[1]));
  assert.equal(fs.existsSync(path.join(uploadDir, path.basename(before[1]))), false, 'removed photo deleted from disk');
  const none = listingForm({ keep: '[]' }, []); assert.equal((await o.c.call('PUT', `/api/properties/${pid}`, { form: none })).status, 400, 'cannot remove every photo');
  const foreign = listingForm({ keep: JSON.stringify(['/uploads/' + 'a'.repeat(32) + '.png']) }, []); assert.equal((await o.c.call('PUT', `/api/properties/${pid}`, { form: foreign })).status, 400, 'cannot reference foreign files');
  const eight = listingForm({}, Array(9).fill(PNG)); assert.equal((await o.c.call('PUT', `/api/properties/${pid}`, { form: eight })).status, 400, 'photo cap');
});

test('availability toggle needs no re-review; unavailable homes leave search but keep their page', async () => {
  const o = await makeUser('owner'), admin = await makeUser('admin'), s = await makeUser('seeker'), anon = client();
  const pid = await publish(o, admin, { title: 'Availability flat', city: 'Sylhet' });
  assert.equal((await o.c.patch(`/api/properties/${pid}/availability`, { available: false })).status, 200);
  assert.equal((await anon.get('/api/properties?q=Availability')).body.total, 0);
  const page = await anon.get(`/api/properties/${pid}`); assert.equal(page.status, 200); assert.equal(page.body.available, 0);
  assert.equal((await s.c.post(`/api/properties/${pid}/inquiries`, { message: 'Still there?' })).status, 409);
  await o.c.patch(`/api/properties/${pid}/availability`, { available: true }); assert.equal((await anon.get('/api/properties?q=Availability')).body.total, 1);
});

test('search: filters, sort, pagination, wildcard escaping, bbox, amenities', async () => {
  const o = await makeUser('owner'), admin = await makeUser('admin'), anon = client(), tag = 'Zq' + seq;
  await publish(o, admin, { title: `${tag} cheap room`, type: 'room', price: '8000', bedrooms: '1', bathrooms: '1', city: 'Uttara', lat: '23.87', lng: '90.38', amenities: '[]' });
  await publish(o, admin, { title: `${tag} family house`, type: 'house', listing_type: 'sale', price: '9000000', bedrooms: '4', bathrooms: '3', city: 'Chattogram', lat: '22.35', lng: '91.80', amenities: JSON.stringify(['pool', 'garden', 'parking']) });
  await publish(o, admin, { title: `${tag} mid flat`, price: '40000', bedrooms: '3', bathrooms: '2', city: 'Uttara', lat: '23.88', lng: '90.39', amenities: JSON.stringify(['parking']) });
  const q = p => anon.get(`/api/properties?q=${tag}&${p}`).then(r => r.body);
  assert.equal((await q('')).total, 3); assert.equal((await q('listing_type=sale')).total, 1); assert.equal((await q('type=room')).total, 1);
  assert.equal((await q('min=10000&max=50000')).rows[0].title, `${tag} mid flat`); assert.equal((await q('beds=3')).total, 2); assert.equal((await q('baths=3')).total, 1);
  assert.deepEqual((await q('sort=price_asc')).rows.map(r => r.price), [8000, 40000, 9000000]); assert.equal((await q('sort=price_desc')).rows[0].price, 9000000);
  assert.equal((await q('amenities=parking')).total, 2); assert.equal((await q('amenities=parking,pool')).total, 1); assert.equal((await q('amenities=nonsense')).total, 3, 'unknown amenity ignored');
  assert.equal((await q('bbox=23.8,90.3,23.95,90.5')).total, 2, 'map-area search'); assert.equal((await q('bbox=junk')).total, 3);
  assert.equal((await anon.get('/api/properties?q=%25')).body.total, 0, '% is a literal, not a wildcard');
  assert.equal((await anon.get("/api/properties?q=' OR 1=1 --")).body.total, 0, 'SQL metacharacters are inert');
  assert.equal((await anon.get('/api/properties?sort=id;DROP TABLE users')).status, 200, 'unknown sort falls back'); assert.ok((await db.execute('SELECT COUNT(*) n FROM users'))[0][0].n > 0);
  assert.equal((await anon.get('/api/properties?page=abc')).body.page, 1);
  assert.ok((await anon.get('/api/cities')).body.includes('Uttara'));
});

test('favourites, inquiries, replies, reports', async () => {
  const o = await makeUser('owner'), admin = await makeUser('admin'), s = await makeUser('seeker'), s2 = await makeUser('seeker');
  const pid = await publish(o, admin, { title: 'Inquiry flat' });
  assert.equal((await s.c.post(`/api/favorites/${pid}`, {})).status, 200); assert.equal((await s.c.post(`/api/favorites/${pid}`, {})).status, 200, 'idempotent');
  assert.deepEqual((await s.c.get('/api/favorites/ids')).body, [pid]); assert.equal((await s.c.get('/api/favorites')).body[0].title, 'Inquiry flat'); assert.equal((await s.c.get(`/api/properties/${pid}`)).body.is_favorite, true);
  await s.c.del(`/api/favorites/${pid}`); assert.deepEqual((await s.c.get('/api/favorites/ids')).body, []);
  assert.equal((await s.c.post(`/api/properties/${pid}/inquiries`, { message: 'hi' })).status, 400, 'too short');
  assert.equal((await s.c.post(`/api/properties/${pid}/inquiries`, { message: 'Is this still available please?' })).status, 201);
  assert.equal((await s.c.post(`/api/properties/${pid}/inquiries`, { message: 'Another message about it' })).status, 409, 'one open inquiry per home');
  assert.equal((await o.c.get('/api/me')).body.unanswered, 1);
  const inbox = (await o.c.get('/api/inquiries')).body; assert.ok(inbox[0].seeker_name); assert.equal(inbox.length, 1);
  assert.equal((await o.c.post(`/api/inquiries/${inbox[0].id}/reply`, { reply: 'Yes, come tomorrow.' })).status, 200);
  assert.equal((await o.c.post(`/api/inquiries/${inbox[0].id}/reply`, { reply: 'Second reply' })).status, 404, 'cannot overwrite a reply');
  assert.equal((await s.c.get('/api/inquiries')).body[0].reply, 'Yes, come tomorrow.'); assert.equal((await s2.c.get('/api/inquiries')).body.length, 0);
  assert.equal((await o.c.get('/api/me')).body.unanswered, 0);
  assert.equal((await o.c.post(`/api/properties/${pid}/report`, { reason: 'my own listing' })).status, 403);
  assert.equal((await s2.c.post(`/api/properties/${pid}/report`, { reason: 'Looks like a scam listing' })).status, 201);
  assert.equal((await s2.c.post(`/api/properties/${pid}/report`, { reason: 'Looks like a scam listing' })).status, 409, 'no duplicate open reports');
  const reps = (await admin.c.get('/api/admin/reports')).body; assert.equal(reps.length >= 1, true); assert.equal((await admin.c.patch(`/api/admin/reports/${reps[0].id}`)).status, 200);
});

test('banning revokes sessions at once and hides the owner\'s listings; admins cannot be banned', async () => {
  const o = await makeUser('owner'), admin = await makeUser('admin'), anon = client();
  const pid = await publish(o, admin, { title: 'Ban test flat' }); assert.equal((await anon.get(`/api/properties/${pid}`)).status, 200);
  assert.equal((await admin.c.patch(`/api/admin/users/${o.id}`, { is_banned: true })).status, 200);
  assert.equal((await o.c.get('/api/me')).body, null, 'existing session dead immediately'); assert.equal((await o.c.post('/api/auth/login', { email: o.email, password: PW })).status, 401);
  assert.equal((await anon.get(`/api/properties/${pid}`)).status, 404); assert.equal((await anon.get('/api/properties?q=Ban test')).body.total, 0);
  assert.equal((await admin.c.patch(`/api/admin/users/${admin.id}`, { is_banned: true })).status, 400, 'cannot ban yourself');
  const other = await makeUser('admin'); assert.equal((await admin.c.patch(`/api/admin/users/${other.id}`, { is_banned: true })).status, 404, 'admins are protected');
  await admin.c.patch(`/api/admin/users/${o.id}`, { is_banned: false }); assert.equal((await anon.get(`/api/properties/${pid}`)).status, 200, 'unban restores');
});

test('password reset: generic response, single use, revokes sessions, mail never leaks the hash', async () => {
  const u = await makeUser('seeker'), other = client(); mails.length = 0;
  const unknown = await other.post('/api/auth/forgot', { email: 'ghost@test.example' }), known = await other.post('/api/auth/forgot', { email: u.email });
  assert.deepEqual(unknown.body, known.body); assert.equal(mails.length, 1); assert.equal(mails[0].to, u.email);
  const token = mails[0].text.match(/token=([a-f0-9]{64})/)[1]; assert.ok(mails[0].text.includes('https://homes.example/reset?token='));
  const [[stored]] = await db.execute('SELECT token_hash FROM password_resets WHERE user_id=?', [u.id]); assert.notEqual(stored.token_hash, token, 'only a hash is stored');
  assert.equal((await other.post('/api/auth/reset', { token: 'f'.repeat(64), password: 'NewPassw0rd1' })).status, 400);
  assert.equal((await other.post('/api/auth/reset', { token, password: 'weak' })).status, 400, 'weak password does not burn the token');
  assert.equal((await other.post('/api/auth/reset', { token, password: 'NewPassw0rd1' })).status, 200);
  assert.equal((await other.post('/api/auth/reset', { token, password: 'AnotherPassw0rd2' })).status, 400, 'token is single-use');
  assert.equal((await u.c.get('/api/me')).body, null, 'old session revoked');
  assert.equal((await client().post('/api/auth/login', { email: u.email, password: PW })).status, 401); assert.equal((await client().post('/api/auth/login', { email: u.email, password: 'NewPassw0rd1' })).status, 200);
  await db.execute('UPDATE password_resets SET expires_at=?', ['2000-01-01 00:00:00']); await other.post('/api/auth/forgot', { email: u.email });
  const t2 = mails.at(-1).text.match(/token=([a-f0-9]{64})/)[1]; await db.execute('UPDATE password_resets SET expires_at=?', ['2000-01-01 00:00:00']);
  assert.equal((await other.post('/api/auth/reset', { token: t2, password: 'ThirdPassw0rd3' })).status, 400, 'expired token refused');
});

test('change password keeps this session, signs out others; account deletion cleans up files', async () => {
  const u = await makeUser('owner'), admin = await makeUser('admin'), second = client(); await second.post('/api/auth/login', { email: u.email, password: PW });
  assert.equal((await u.c.post('/api/auth/password', { current: 'wrong', password: 'NewPassw0rd1' })).status, 403);
  assert.equal((await u.c.post('/api/auth/password', { current: PW, password: 'NewPassw0rd1' })).status, 200);
  assert.equal((await u.c.get('/api/me')).body.id, u.id, 'current session continues'); assert.equal((await second.get('/api/me')).body, null, 'other session revoked');
  const pid = await publish(u, admin, {}, [PNG]), img = (await u.c.get(`/api/properties/${pid}`)).body.images[0]; assert.ok(fs.existsSync(path.join(uploadDir, path.basename(img))));
  assert.equal((await u.c.del('/api/me', { password: 'nope' })).status, 403);
  assert.equal((await u.c.del('/api/me', { password: 'NewPassw0rd1' })).status, 200);
  assert.equal(fs.existsSync(path.join(uploadDir, path.basename(img))), false); assert.equal((await client().get(`/api/properties/${pid}`)).status, 404);
  assert.equal((await admin.c.del('/api/me', { password: PW })).status, 403, 'admin accounts cannot self-delete');
});

test('views count only for outsiders; admin deletion is audited', async () => {
  const o = await makeUser('owner'), admin = await makeUser('admin'), anon = client(); const pid = await publish(o, admin);
  await anon.get(`/api/properties/${pid}`); await anon.get(`/api/properties/${pid}`); await o.c.get(`/api/properties/${pid}`);
  const mine = (await o.c.get('/api/my/properties')).body[0]; assert.equal(mine.views, 2); assert.equal(typeof mine.inquiries, 'number');
  assert.equal((await admin.c.del(`/api/properties/${pid}`)).status, 200); assert.ok((await admin.c.get('/api/admin/audit')).body.some(a => a.action === 'delete_listing'));
});

test('pages: SPA fallback with escaped social tags, sitemap, robots, uploads sandboxing, traversal', async () => {
  const o = await makeUser('owner'), admin = await makeUser('admin'), anon = client();
  const pid = await publish(o, admin, { title: 'Quote"><script>alert(1)</script> flat', description: 'Nice place with "quotes" & <tags> that should be escaped properly in meta.' });
  const html = (await anon.get(`/property/${pid}`)).body; assert.ok(html.includes('og:title')); assert.ok(!html.includes('<script>alert(1)'), 'title escaped in HTML');
  assert.ok(html.includes('https://homes.example/property/' + pid) && html.includes('og:image'));
  assert.ok((await anon.get('/login')).body.includes('<!doctype html>')); assert.ok((await anon.get('/sitemap.xml')).body.includes(`/property/${pid}</loc>`));
  assert.match((await anon.get('/robots.txt')).body, /Disallow: \/api\//);
  const img = (await anon.get(`/api/properties/${pid}`)).body.images[0], r = await fetch(base + img); assert.equal(r.status, 200); assert.match(r.headers.get('content-security-policy'), /sandbox/); assert.equal(r.headers.get('content-type'), 'image/png');
  for (const p of ['/uploads/..%2f..%2fpackage.json', '/uploads/../package.json', '/uploads/.gitkeep']) assert.ok([400, 403, 404].includes((await fetch(base + p)).status), p);
  assert.equal((await fetch(base + '/missing.js')).status, 404); assert.equal((await anon.get('/api/nope')).status, 404);
  assert.equal((await anon.post('/api/auth/login', {})).status, 401, 'empty login body is just a failed login');
});

test('malformed input never crashes the server', async () => {
  const c = client();
  const bad = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' }); assert.equal(bad.status, 400);
  const big = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ x: 'a'.repeat(60000) }) }); assert.equal(big.status, 413);
  assert.equal((await c.post('/api/auth/login', { email: { $ne: '' }, password: ['x'] })).status, 401);
  assert.equal((await c.get('/api/properties/abc')).status, 404); assert.equal((await c.get('/api/properties/99999999999')).status, 404);
  assert.equal((await c.get('/api/properties?min[]=1&type[]=house')).status, 200); assert.equal((await c.get('/api/health')).status, 200);
});
