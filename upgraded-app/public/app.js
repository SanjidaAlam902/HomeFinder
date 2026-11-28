'use strict';
(() => {
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const view = $('#view'), dlg = $('#dlg');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const S = { me: null, favs: new Set(), maps: [], map: null, layer: null, markers: new Map(), seq: 0, adminTab: 'overview', adminStatus: 'Pending', adminQ: '',
  cfg: { currency: 'BDT', mapCenter: [23.8103, 90.4125], mapZoom: 11, amenities: [], maxImages: 8 } };
const AM = { parking: 'Parking', furnished: 'Furnished', pets: 'Pets allowed', ac: 'Air conditioning', wifi: 'Wi-Fi', gym: 'Gym', pool: 'Swimming pool', balcony: 'Balcony', garden: 'Garden', elevator: 'Elevator', security: '24/7 security', generator: 'Generator backup' };
const TYPE = { house: 'House', apartment: 'Apartment', room: 'Room', other: 'Property' };
const val = (f, k) => f.elements[k]?.value ?? '';

// ---------- formatting ----------
const fmt = opts => { try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: S.cfg.currency, maximumFractionDigits: 0, ...opts }); } catch { return { format: n => S.cfg.currency + ' ' + Number(n).toLocaleString() }; } };
const money = (p, lt) => fmt().format(p) + (lt === 'rent' ? '/mo' : '');
const short = p => fmt({ notation: 'compact', maximumFractionDigits: 1 }).format(p.price);
const day = d => { const x = new Date(d); return isNaN(x) ? '' : x.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
const img = u => typeof u === 'string' && u.startsWith('/') && !u.startsWith('//') ? u : '/img/favicon.svg';
const facts = p => [p.bedrooms ? `${p.bedrooms} bd` : 'Studio', `${p.bathrooms} ba`, p.area_sqft ? `${Number(p.area_sqft).toLocaleString()} sq ft` : ''].filter(Boolean).join(' · ');
const setTitle = t => { document.title = t ? `${t} | Home Finder` : 'Home Finder: find houses, apartments and rooms to rent or buy'; };
const safeNext = n => typeof n === 'string' && /^\/(?![/\\])/.test(n) ? n : null;

// ---------- api + feedback ----------
async function api(path, { method = 'GET', body, form } = {}) {
  const o = { method, headers: {}, credentials: 'same-origin' };
  if (form) o.body = form; else if (body !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body); }
  let r; try { r = await fetch('/api' + path, o); } catch { throw new Error('Cannot reach the server. Check your connection and try again.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.error || 'Something went wrong. Please try again.'); e.status = r.status; throw e; }
  return d;
}
let toastTimer;
function toast(m, bad) { const t = $('#toast'); t.textContent = m; t.className = 'on' + (bad ? ' bad' : ''); clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, 3500); }
const fail = e => { if (e.status === 401 && S.me) { S.me = null; nav(); } toast(e.message, true); };
async function busy(btn, fn) { if (btn) btn.disabled = true; try { return await fn(); } finally { if (btn) btn.disabled = false; } }
function ask({ title, message = '', field = null, ok = 'Confirm', danger = false }) {
  return new Promise(res => {
    dlg.innerHTML = `<form method="dialog" class="dlgform"><h2>${esc(title)}</h2>${message ? `<p>${esc(message)}</p>` : ''}${field ? `<label>${esc(field.label)}<textarea name="v" required minlength="${field.min || 1}" maxlength="${field.max || 300}" rows="3"></textarea></label>` : ''}
      <div class="row end"><button value="cancel" class="ghost" formnovalidate>Cancel</button><button value="ok" class="${danger ? 'danger' : ''}">${esc(ok)}</button></div></form>`;
    dlg.onclose = () => { dlg.onclose = null; res(dlg.returnValue === 'ok' ? (field ? dlg.querySelector('textarea').value.trim() : true) : null); };
    dlg.returnValue = ''; dlg.showModal(); dlg.querySelector('textarea')?.focus();
  });
}

// ---------- maps ----------
function makeMap(el, center, zoom) {
  if (!window.L) { el.classList.add('nomap'); el.textContent = 'The map could not be loaded.'; return null; }
  L.Icon.Default.imagePath = '/vendor/leaflet/images/';
  const m = L.map(el).setView(center, zoom);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m);
  S.maps.push(m); return m;
}
const teardown = () => { S.maps.forEach(m => { try { m.remove(); } catch { } }); S.maps = []; S.map = null; S.layer = null; S.markers.clear(); S.pick = null; };

// ---------- shared pieces ----------
function nav() {
  const p = location.pathname, l = (h, t, cls = '') => `<a href="${h}" data-link class="${cls}"${p === h ? ' aria-current="page"' : ''}>${t}</a>`, m = S.me;
  $('#nav').innerHTML = l('/', 'Search') + (!m ? l('/login', 'Log in') + l('/register', 'Sign up', 'btn')
    : (m.role === 'seeker' ? l('/saved', 'Saved') + l('/inbox', 'My inquiries') : '')
    + (m.role === 'owner' ? l('/dashboard', 'My listings') + l('/inbox', `Inquiries${m.unanswered ? `<span class="badge" aria-label="${m.unanswered} unanswered">${m.unanswered}</span>` : ''}`) + l('/dashboard/new', 'List a property', 'btn') : '')
    + (m.role === 'admin' ? l('/admin', 'Admin') : '') + l('/account', esc(m.name.split(' ')[0])) + '<button class="ghost" data-act="logout">Log out</button>');
}
const heart = p => !S.me || S.me.role === 'seeker' ? `<button class="heart${S.favs.has(p.id) ? ' on' : ''}" data-act="fav" data-id="${p.id}" aria-pressed="${S.favs.has(p.id)}" aria-label="Save ${esc(p.title)}">${S.favs.has(p.id) ? '♥' : '♡'}</button>` : '';
const card = p => `<article class="card" data-id="${p.id}"><div class="cimg"><a href="/property/${p.id}" data-link tabindex="-1" aria-hidden="true"><img src="${esc(img(p.images?.[0]))}" alt="" loading="lazy"></a>${heart(p)}
  <span class="chip">${esc(TYPE[p.type] || 'Property')} for ${p.listing_type === 'rent' ? 'rent' : 'sale'}</span>${p.available === 0 ? '<span class="chip off">No longer available</span>' : ''}</div>
  <a class="cbody" href="/property/${p.id}" data-link><div class="price">${money(p.price, p.listing_type)}</div><strong class="ctitle">${esc(p.title)}</strong><div class="meta">${esc(facts(p))}</div><div class="meta clip">${esc(p.address)}, ${esc(p.city)}</div></a></article>`;
const grid = rows => `<div class="grid">${rows.map(card).join('')}</div>`;
const empty = (msg, cta = '') => `<div class="empty"><p>${msg}</p>${cta}</div>`;
const field = (label, input, hint = '') => `<label>${label}${input}${hint ? `<span class="hint">${hint}</span>` : ''}</label>`;
const pwField = (name, label, auto, extra = '') => `<label>${label}<span class="pw"><input name="${name}" type="password" required maxlength="72" autocomplete="${auto}" ${extra}><button type="button" class="ghost sm" data-act="reveal" aria-label="Show password">Show</button></span></label>`;
const statusTag = s => `<span class="tag ${esc(s)}">${esc(s)}</span>`;
async function refreshMe() { try { S.me = await api('/me'); } catch { S.me = null; } S.favs = new Set(); if (S.me?.role === 'seeker') try { S.favs = new Set(await api('/favorites/ids')); } catch { } nav(); }

// ---------- search ----------
function viewSearch() {
  setTitle('');
  const u = new URLSearchParams(location.search), v = k => esc(u.get(k) || ''), sel = (k, x) => u.get(k) === x ? ' selected' : '', am = (u.get('amenities') || '').split(',');
  const opts = (k, list) => list.map(([x, t]) => `<option value="${x}"${sel(k, x)}>${t}</option>`).join('');
  view.innerHTML = `<section class="hero"><h1>Find your next home</h1><p class="sub">Browse verified homes for rent and sale, compare them on the map and message owners directly.</p>
  <form id="f" class="filters" role="search" data-form="search" aria-label="Search homes">
    <label class="wide">Location or keyword<input name="q" value="${v('q')}" placeholder="Area, street or title" maxlength="80" list="cities" autocomplete="off"></label><datalist id="cities"></datalist>
    <label>Buy or rent<select name="listing_type">${opts('listing_type', [['', 'Any'], ['rent', 'Rent'], ['sale', 'Buy']])}</select></label>
    <label>Type<select name="type">${opts('type', [['', 'Any'], ['house', 'House'], ['apartment', 'Apartment'], ['room', 'Room'], ['other', 'Other']])}</select></label>
    <label>Min price<input name="min" type="number" min="0" inputmode="numeric" value="${v('min')}"></label><label>Max price<input name="max" type="number" min="0" inputmode="numeric" value="${v('max')}"></label>
    <label>Bedrooms<select name="beds">${opts('beds', [['', 'Any'], ...[1, 2, 3, 4, 5].map(n => [String(n), n + '+'])])}</select></label>
    <label>Bathrooms<select name="baths">${opts('baths', [['', 'Any'], ...[1, 2, 3, 4].map(n => [String(n), n + '+'])])}</select></label>
    <label>Sort by<select name="sort">${opts('sort', [['newest', 'Newest'], ['price_asc', 'Price: low to high'], ['price_desc', 'Price: high to low'], ['beds', 'Most bedrooms'], ['popular', 'Most viewed']])}</select></label>
    <details class="wide more"${am[0] ? ' open' : ''}><summary>More filters</summary><div class="amgrid">${S.cfg.amenities.map(a => `<label class="check"><input type="checkbox" name="amenities" value="${a}"${am.includes(a) ? ' checked' : ''}> ${esc(AM[a] || a)}</label>`).join('')}</div></details>
    <input type="hidden" name="bbox" value="${v('bbox')}">
    <div class="row end wide"><button type="button" class="ghost" data-act="clearfilters">Clear filters</button><button>Search homes</button></div></form></section>
  <p id="count" class="meta" aria-live="polite"></p>
  <div class="split"><div><div id="results"></div><nav id="pager" class="pager" aria-label="Pages"></nav></div>
  <div class="mapwrap"><div id="map" role="region" aria-label="Map of results"></div><button type="button" class="map-btn" data-act="area">Search this area</button></div></div>`;
  S.map = makeMap($('#map'), S.cfg.mapCenter, S.cfg.mapZoom);
  S.layer = S.map ? L.layerGroup().addTo(S.map) : null;
  if (!S.map) $('.map-btn').hidden = true;
  syncAreaBtn(); search(+u.get('page') || 1);
  api('/cities').then(c => { const d = $('#cities'); if (d) d.innerHTML = c.map(x => `<option value="${esc(x)}">`).join(''); }).catch(() => { });
}
const syncAreaBtn = () => { const b = $('.map-btn'), f = $('#f'); if (b && f) b.textContent = f.elements.bbox.value ? 'Clear map area' : 'Search this area'; };
async function search(page = 1) {
  const f = $('#f'); if (!f) return; const my = ++S.seq, qs = new URLSearchParams();
  for (const [k, x] of new FormData(f)) if (x !== '' && k !== 'amenities' && !(k === 'sort' && x === 'newest')) qs.set(k, x);
  const am = $$('input[name=amenities]:checked', f).map(x => x.value); if (am.length) qs.set('amenities', am.join(','));
  if (page > 1) qs.set('page', page);
  history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs : ''));
  $('#results').setAttribute('aria-busy', 'true');
  try {
    const d = await api('/properties?' + qs); if (my !== S.seq || !$('#f')) return;
    $('#count').textContent = d.total ? `${d.total.toLocaleString()} ${d.total === 1 ? 'home' : 'homes'} found` : '';
    $('#results').innerHTML = d.rows.length ? grid(d.rows) : empty('No homes match these filters.', '<p class="meta">Try a wider price range, fewer filters or a different area.</p>');
    $('#pager').innerHTML = pager(d.page, d.pages);
    if (S.layer) {
      S.layer.clearLayers(); S.markers.clear(); const pts = [];
      d.rows.forEach(p => {
        const m = L.marker([p.lat, p.lng], { icon: L.divIcon({ className: 'pin-wrap', html: `<span class="pin">${esc(short(p))}</span>`, iconSize: [0, 0] }), title: p.title }).addTo(S.layer);
        m.bindPopup(`<a class="pop" href="/property/${p.id}" data-link><img src="${esc(img(p.images?.[0]))}" alt=""><strong>${esc(money(p.price, p.listing_type))}</strong><span>${esc(p.title)}</span></a>`);
        m.on('click', () => { const c = $(`.card[data-id="${p.id}"]`); if (c) { $$('.card.hot').forEach(x => x.classList.remove('hot')); c.classList.add('hot'); c.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } });
        S.markers.set(p.id, m); pts.push([p.lat, p.lng]);
      });
      if (pts.length && !f.elements.bbox.value) S.map.fitBounds(pts, { padding: [40, 40], maxZoom: 15 });
    }
  } catch (e) { if (my === S.seq && $('#results')) $('#results').innerHTML = empty('We could not load homes right now.', '<p><button data-act="retry">Try again</button></p>'); }
  finally { $('#results')?.removeAttribute('aria-busy'); }
}
function pager(page, pages) {
  if (pages <= 1) return '';
  const nums = [...new Set([1, pages, page - 1, page, page + 1])].filter(n => n >= 1 && n <= pages).sort((a, b) => a - b); let out = '', last = 0;
  if (page > 1) out += `<button class="ghost" data-act="page" data-p="${page - 1}">‹ Prev</button>`;
  for (const n of nums) { if (n - last > 1) out += '<span aria-hidden="true">…</span>'; out += `<button class="${n === page ? '' : 'ghost'}" data-act="page" data-p="${n}"${n === page ? ' aria-current="page"' : ''}>${n}</button>`; last = n; }
  if (page < pages) out += `<button class="ghost" data-act="page" data-p="${page + 1}">Next ›</button>`;
  return out;
}

// ---------- property page ----------
async function viewProperty(id) {
  view.innerHTML = '<p class="empty">Loading…</p>';
  let p; try { p = await api('/properties/' + id); } catch (e) { if (e.status !== 404) throw e; setTitle('Not found'); view.innerHTML = empty('This listing could not be found. It may have been removed.', '<p><a class="btn" href="/" data-link>Browse homes</a></p>'); return; }
  setTitle(`${p.title} in ${p.city}`); const m = S.me, mine = p.is_mine, ok = p.status === 'Approved';
  const gallery = p.images.map((s, i) => `<button class="thumb${i ? '' : ' on'}" data-act="photo" data-src="${esc(img(s))}" aria-label="Show photo ${i + 1}"><img src="${esc(img(s))}" alt="" loading="lazy"></button>`).join('');
  let side;
  if (!ok) side = `<p class="meta">${mine ? 'This is how your listing appears to you. It becomes public once approved.' : 'Preview of an unpublished listing.'}</p>`;
  else if (!m) side = `<p>Log in to contact the owner and save this home.</p><a class="btn block" href="/login?next=${encodeURIComponent('/property/' + id)}" data-link>Log in</a><a class="block center" href="/register" data-link>Create an account</a>`;
  else if (m.role === 'seeker') side = p.available
    ? `<form data-form="inquiry" data-id="${id}"><label>Message to ${esc(p.owner_name)}<textarea name="message" maxlength="1000" required rows="4">Hi, is this home still available? I would like to arrange a viewing.</textarea></label><p class="err" role="alert"></p><button class="block">Send inquiry</button></form>`
    : '<p class="banner">This home is no longer available.</p>';
  else side = mine ? `<a class="btn block" href="/dashboard/edit/${id}" data-link>Edit listing</a>` : '<p class="meta">Log in with a seeker account to message owners.</p>';
  const admin = m?.role === 'admin' ? `<div class="adminbar"><strong>Admin</strong> ${statusTag(p.status)} <button data-act="adm-prop" data-id="${id}" data-st="Approved">Approve</button> <button class="danger" data-act="adm-reject" data-id="${id}">Reject</button> <button class="ghost danger" data-act="adm-delete" data-id="${id}">Delete</button></div>` : '';
  view.innerHTML = `<p><a href="/" data-link class="back">← Back to search</a></p>${admin}
  ${!ok ? `<p class="banner ${p.status === 'Rejected' ? 'bad' : ''}">${statusTag(p.status)} ${p.status === 'Pending' ? 'Waiting for admin review.' : esc(p.reject_reason ? 'Not approved: ' + p.reject_reason : 'Not approved.')}</p>` : ''}
  <div class="pgrid"><section><div class="hero-img"><img id="hero" src="${esc(img(p.images[0]))}" alt="Photo of ${esc(p.title)}"></div>${p.images.length > 1 ? `<div class="thumbs">${gallery}</div>` : ''}
    <div class="ptitle"><div><h1>${esc(p.title)}</h1><p class="meta">${esc(p.address)}, ${esc(p.city)}</p></div><div class="pricebox"><div class="price big">${money(p.price, p.listing_type)}</div>${p.available ? '' : '<span class="chip off">No longer available</span>'}</div></div>
    <ul class="facts"><li><b>${esc(p.bedrooms || 'Studio')}</b>${p.bedrooms ? 'Bedrooms' : ''}</li><li><b>${p.bathrooms}</b>Bathrooms</li>${p.area_sqft ? `<li><b>${Number(p.area_sqft).toLocaleString()}</b>sq ft</li>` : ''}<li><b>${esc(TYPE[p.type])}</b>for ${p.listing_type === 'rent' ? 'rent' : 'sale'}</li></ul>
    <h2>About this home</h2><p class="desc">${esc(p.description)}</p>
    ${p.amenities.length ? `<h2>Features</h2><ul class="amlist">${p.amenities.map(a => `<li>${esc(AM[a] || a)}</li>`).join('')}</ul>` : ''}
    <h2>Location</h2><div id="mini" class="mini" role="region" aria-label="Map showing the property location"></div>
    <p class="meta">Listed by ${esc(p.owner_name)}${mine && p.views != null ? ` · ${p.views} views` : ''}</p></section>
  <aside class="side"><div class="sidecard"><div class="price">${money(p.price, p.listing_type)}</div>${side}
    ${ok ? `<div class="row"><button class="ghost" data-act="share">Share</button>${!m || m.role === 'seeker' ? `<button class="ghost heartbtn${S.favs.has(p.id) ? ' on' : ''}" data-act="fav" data-id="${p.id}" aria-pressed="${S.favs.has(p.id)}">${S.favs.has(p.id) ? '♥ Saved' : '♡ Save'}</button>` : ''}</div>` : ''}
    ${ok && m && !mine && m.role !== 'admin' ? `<details class="report"><summary>Report this listing</summary><form data-form="report" data-id="${id}"><label>What is wrong?<input name="reason" maxlength="500" required minlength="5"></label><p class="err" role="alert"></p><button class="ghost">Send report</button></form></details>` : ''}</div></aside></div>
  ${p.similar?.length ? `<h2>Similar homes in ${esc(p.city)}</h2>${grid(p.similar)}` : ''}`;
  const mm = makeMap($('#mini'), [p.lat, p.lng], 15); if (mm) L.marker([p.lat, p.lng]).addTo(mm);
}

// ---------- auth + account ----------
function viewAuth(kind) {
  const reg = kind === 'register', next = new URLSearchParams(location.search).get('next');
  setTitle(reg ? 'Create account' : 'Log in');
  view.innerHTML = `<div class="panel narrow"><h1>${reg ? 'Create your account' : 'Welcome back'}</h1><form data-form="auth" data-kind="${kind}" ${next ? `data-next="${esc(next)}"` : ''}>
  ${reg ? field('Full name', '<input name="name" required minlength="2" maxlength="80" autocomplete="name">') : ''}
  ${field('Email', '<input name="email" type="email" required maxlength="190" autocomplete="email" inputmode="email">')}
  ${pwField('password', 'Password', reg ? 'new-password' : 'current-password', reg ? 'minlength="8"' : '')}${reg ? '<p class="hint">At least 8 characters, with letters and numbers.</p>' : ''}
  ${reg ? field('I want to', '<select name="role"><option value="seeker">Find a home</option><option value="owner">List properties</option></select>') : '<label class="check"><input type="checkbox" name="remember"> Keep me logged in for 30 days</label>'}
  <p class="err" role="alert"></p><button>${reg ? 'Create account' : 'Log in'}</button></form>
  <p class="center">${reg ? `Already registered? <a href="/login${next ? '?next=' + encodeURIComponent(next) : ''}" data-link>Log in</a>` : '<a href="/forgot" data-link>Forgot your password?</a><br>New here? <a href="/register" data-link>Create an account</a>'}</p></div>`;
}
function viewForgot() {
  setTitle('Reset password'); view.innerHTML = `<div class="panel narrow"><h1>Reset your password</h1><form data-form="forgot"><p>Enter your email and we will send you a link to choose a new password.</p>
  ${field('Email', '<input name="email" type="email" required autocomplete="email">')}<p class="err" role="alert"></p><button>Send reset link</button></form><p class="center"><a href="/login" data-link>Back to log in</a></p></div>`;
}
function viewReset() {
  const token = new URLSearchParams(location.search).get('token') || ''; setTitle('Choose a new password');
  view.innerHTML = `<div class="panel narrow"><h1>Choose a new password</h1><form data-form="reset" data-token="${esc(token)}">${pwField('password', 'New password', 'new-password', 'minlength="8"')}<p class="hint">At least 8 characters, with letters and numbers.</p><p class="err" role="alert"></p><button>Save new password</button></form></div>`;
}
function viewAccount() {
  setTitle('Account'); const m = S.me;
  view.innerHTML = `<h1>Your account</h1><div class="cols"><div class="panel"><h2>Profile</h2><form data-form="profile">${field('Full name', `<input name="name" value="${esc(m.name)}" required minlength="2" maxlength="80">`)}
  ${field('Email', `<input value="${esc(m.email)}" disabled>`)}<p class="meta">Account type: ${esc(m.role)}</p><p class="err" role="alert"></p><button>Save changes</button></form></div>
  <div class="panel"><h2>Change password</h2><form data-form="password">${pwField('current', 'Current password', 'current-password')}${pwField('password', 'New password', 'new-password', 'minlength="8"')}<p class="hint">Changing your password signs you out on other devices.</p><p class="err" role="alert"></p><button>Update password</button></form></div></div>
  ${m.role !== 'admin' ? `<details class="panel danger-zone"><summary>Delete my account</summary><form data-form="delete-account"><p>This permanently deletes your account${m.role === 'owner' ? ', all of your listings and their photos' : ', saved homes and inquiries'}. It cannot be undone.</p>${pwField('password', 'Confirm with your password', 'current-password')}<p class="err" role="alert"></p><button class="danger">Delete my account</button></form></details>` : ''}`;
}

// ---------- seeker + inbox ----------
async function viewSaved() {
  setTitle('Saved homes'); view.innerHTML = '<p class="empty">Loading…</p>'; const r = await api('/favorites'); S.favs = new Set(r.map(x => x.id));
  view.innerHTML = `<h1>Saved homes</h1>${r.length ? grid(r) : empty('Nothing saved yet.', '<p class="meta">Tap the heart on any home to keep it here.</p><p><a class="btn" href="/" data-link>Browse homes</a></p>')}`;
}
async function viewInbox() {
  setTitle('Inquiries'); view.innerHTML = '<p class="empty">Loading…</p>'; const r = await api('/inquiries'), owner = S.me.role === 'owner';
  if (owner) { S.me.unanswered = r.filter(i => !i.reply).length; nav(); }
  view.innerHTML = `<h1>${owner ? 'Inquiries on your listings' : 'My inquiries'}</h1><div class="list">${r.map(i => `<div class="item col"><div class="between"><strong><a href="/property/${i.property_id}" data-link>${esc(i.title)}</a></strong><span class="meta">${day(i.created_at)}</span></div>
  ${owner ? `<span class="meta">From ${esc(i.seeker_name)}</span>` : ''}<p class="msg">${esc(i.message)}</p>
  ${i.reply ? `<p class="reply"><b>${owner ? 'Your reply' : 'Reply from the owner'}:</b> ${esc(i.reply)}</p>` : owner ? `<form class="inline" data-form="reply" data-id="${i.id}"><input name="reply" placeholder="Write a reply" maxlength="1000" required aria-label="Reply to ${esc(i.seeker_name)}"><button>Send reply</button></form>` : '<p class="meta">Waiting for a reply.</p>'}</div>`).join('') || empty('No inquiries yet.', owner ? '' : '<p><a class="btn" href="/" data-link>Find a home</a></p>')}</div>`;
}

// ---------- owner ----------
async function viewDash() {
  setTitle('My listings'); view.innerHTML = '<p class="empty">Loading…</p>'; const r = await api('/my/properties');
  const sum = k => r.reduce((a, p) => a + (p[k] || 0), 0);
  view.innerHTML = `<div class="between"><h1>My listings</h1><a class="btn" href="/dashboard/new" data-link>+ List a property</a></div>
  <div class="stats">${[['Listings', r.length], ['Live', r.filter(p => p.status === 'Approved' && p.available).length], ['Views', sum('views')], ['Inquiries', sum('inquiries')], ['Saves', sum('saves')]].map(([k, n]) => `<div class="stat"><b>${n}</b>${k}</div>`).join('')}</div>
  <div class="list">${r.map(p => `<div class="item"><img class="th" src="${esc(img(p.images[0]))}" alt=""><div class="grow"><a href="/property/${p.id}" data-link><strong>${esc(p.title)}</strong></a> ${statusTag(p.status)}${p.available ? '' : ' <span class="tag">Off the market</span>'}
    <div class="meta">${esc(p.city)} · ${money(p.price, p.listing_type)} · ${p.views} views · ${p.inquiries} inquiries · ${p.saves} saves</div>${p.status === 'Rejected' && p.reject_reason ? `<div class="banner bad">Not approved: ${esc(p.reject_reason)}. Edit the listing to resubmit it.</div>` : p.status === 'Pending' ? '<div class="meta">Waiting for admin review.</div>' : ''}</div>
    <div class="actions"><a class="btn ghost" href="/dashboard/edit/${p.id}" data-link>Edit</a><button class="ghost" data-act="avail" data-id="${p.id}" data-to="${p.available ? 0 : 1}">${p.available ? (p.listing_type === 'rent' ? 'Mark rented' : 'Mark sold') : 'Back on market'}</button><button class="danger" data-act="del-listing" data-id="${p.id}">Delete</button></div></div>`).join('') || empty('You have no listings yet.', '<p class="meta">Add your first property. An admin reviews it before it goes live.</p><p><a class="btn" href="/dashboard/new" data-link>List a property</a></p>')}</div>`;
}
async function viewForm(id) {
  let p = { title: '', description: '', type: 'apartment', listing_type: 'rent', price: '', bedrooms: 2, bathrooms: 1, area_sqft: '', address: '', city: '', lat: '', lng: '', images: [], amenities: [], available: 1 };
  if (id) { view.innerHTML = '<p class="empty">Loading…</p>'; try { p = await api('/properties/' + id); if (!p.is_mine) throw new Error('x'); } catch { view.innerHTML = empty('Listing not found.', '<p><a class="btn" href="/dashboard" data-link>Back to my listings</a></p>'); return; } }
  setTitle(id ? 'Edit listing' : 'New listing'); const o = (x, cur, t) => `<option value="${x}"${cur === x ? ' selected' : ''}>${t}</option>`;
  view.innerHTML = `<h1>${id ? 'Edit listing' : 'List a property'}</h1>${id ? '<p class="banner">Saving changes sends the listing back for review before it is public again.</p>' : ''}
  <form id="lf" class="panel wide stack" data-form="listing" ${id ? `data-id="${id}"` : ''}>
  ${field('Title', `<input name="title" required minlength="5" maxlength="120" value="${esc(p.title)}" placeholder="e.g. Bright 3-bed flat near the lake">`)}
  ${field('Description', `<textarea name="description" required minlength="20" maxlength="5000" rows="6">${esc(p.description)}</textarea>`, 'Describe the home, the neighbourhood and what is included.')}
  <div class="row3"><label>Type<select name="type">${['house', 'apartment', 'room', 'other'].map(t => o(t, p.type, TYPE[t])).join('')}</select></label><label>For<select name="listing_type">${o('rent', p.listing_type, 'Rent (per month)')}${o('sale', p.listing_type, 'Sale')}</select></label>
  ${field(`Price (${esc(S.cfg.currency)})`, `<input name="price" type="number" min="1" step="any" required value="${esc(p.price)}">`)}</div>
  <div class="row3">${field('Bedrooms', `<input name="bedrooms" type="number" min="0" max="50" required value="${esc(p.bedrooms)}">`)}${field('Bathrooms', `<input name="bathrooms" type="number" min="0" max="50" required value="${esc(p.bathrooms)}">`)}${field('Area (sq ft)', `<input name="area_sqft" type="number" min="10" max="1000000" value="${esc(p.area_sqft ?? '')}">`, 'Optional')}</div>
  <fieldset><legend>Features</legend><div class="amgrid">${S.cfg.amenities.map(a => `<label class="check"><input type="checkbox" name="amenities" value="${a}"${p.amenities.includes(a) ? ' checked' : ''}> ${esc(AM[a] || a)}</label>`).join('')}</div></fieldset>
  <div class="row">${field('Street address', `<input name="address" required minlength="5" maxlength="190" value="${esc(p.address)}">`)}${field('City', `<input name="city" required minlength="2" maxlength="80" value="${esc(p.city)}" list="cities" autocomplete="off">`)}<datalist id="cities"></datalist></div>
  <fieldset><legend>Location on the map</legend><div class="row end-align"><label class="grow">Find an address<input id="geoq" placeholder="Search for the address or area" autocomplete="off"></label><button type="button" class="ghost" data-act="geocode">Find</button><button type="button" class="ghost" data-act="locate">Use my location</button></div>
  <p class="hint">Click the map or drag the pin to the exact spot.</p><div id="pick" class="mini tall" role="application" aria-label="Choose the property location on the map"></div>
  <details class="more"><summary>Enter coordinates manually</summary><div class="row">${field('Latitude', `<input name="lat" type="number" step="any" min="-90" max="90" value="${esc(p.lat)}">`)}${field('Longitude', `<input name="lng" type="number" step="any" min="-180" max="180" value="${esc(p.lng)}">`)}</div></details></fieldset>
  <fieldset><legend>Photos</legend>${p.images.length ? `<p class="hint">Untick a photo to remove it. The first photo is the cover.</p><div class="photos" id="keep">${p.images.map(s => `<label class="ph"><img src="${esc(img(s))}" alt=""><span class="check"><input type="checkbox" value="${esc(s)}" checked> Keep</span></label>`).join('')}</div>` : ''}
  <label>${p.images.length ? 'Add more photos' : 'Add photos'} (JPG, PNG or WebP, up to 5 MB each, ${S.cfg.maxImages} in total)<input id="newimgs" type="file" accept="image/jpeg,image/png,image/webp" multiple></label><div class="photos" id="previews"></div></fieldset>
  ${id ? `<label class="check"><input type="checkbox" name="available"${p.available ? ' checked' : ''}> This home is still available</label>` : ''}
  <p class="err" role="alert"></p><div class="row end"><a class="btn ghost" href="/dashboard" data-link>Cancel</a><button>${id ? 'Save and resubmit for review' : 'Submit for review'}</button></div></form>`;
  api('/cities').then(c => { const d = $('#cities'); if (d) d.innerHTML = c.map(x => `<option value="${esc(x)}">`).join(''); }).catch(() => { });
  const f = $('#lf'), hasPt = p.lat !== '' && p.lng !== '', map = makeMap($('#pick'), hasPt ? [p.lat, p.lng] : S.cfg.mapCenter, hasPt ? 16 : S.cfg.mapZoom);
  if (map) {
    let mk = null;
    const put = (lat, lng, pan) => { lat = +(+lat).toFixed(6); lng = +(+lng).toFixed(6); f.elements.lat.value = lat; f.elements.lng.value = lng;
      if (!mk) { mk = L.marker([lat, lng], { draggable: true }).addTo(map); mk.on('dragend', () => { const q = mk.getLatLng(); put(q.lat, q.lng); }); } else mk.setLatLng([lat, lng]);
      if (pan) map.setView([lat, lng], Math.max(map.getZoom(), 16)); };
    map.on('click', e => put(e.latlng.lat, e.latlng.lng)); if (hasPt) put(p.lat, p.lng); S.pick = put;
    for (const k of ['lat', 'lng']) f.elements[k].addEventListener('change', () => { if (f.elements.lat.value && f.elements.lng.value) put(f.elements.lat.value, f.elements.lng.value, true); });
  }
  $('#newimgs').addEventListener('change', e => {
    const box = $('#previews'); box.innerHTML = ''; const files = [...e.target.files], keep = $$('#keep input:checked').length;
    if (keep + files.length > S.cfg.maxImages) { e.target.value = ''; return toast(`A listing can have up to ${S.cfg.maxImages} photos`, true); }
    for (const x of files) { if (x.size > 5 * 1024 * 1024) { e.target.value = ''; box.innerHTML = ''; return toast(`${x.name} is larger than 5 MB`, true); } const i = document.createElement('img'); i.alt = ''; i.src = URL.createObjectURL(x); i.onload = () => URL.revokeObjectURL(i.src); box.append(i); }
  });
}

// ---------- admin ----------
async function viewAdmin() {
  setTitle('Admin'); const tabs = [['overview', 'Overview'], ['listings', 'Listings'], ['reports', 'Reports'], ['users', 'Users'], ['audit', 'Activity log']];
  view.innerHTML = `<h1>Admin</h1><div class="tabs" role="tablist">${tabs.map(([k, t]) => `<button role="tab" class="${S.adminTab === k ? 'on' : 'ghost'}" aria-selected="${S.adminTab === k}" data-act="tab" data-tab="${k}">${t}</button>`).join('')}</div><div id="adm" aria-live="polite"><p class="empty">Loading…</p></div>`;
  const box = $('#adm'), t = S.adminTab;
  const row = (p, extra) => `<div class="item"><img class="th" src="${esc(img(p.images?.[0]))}" alt=""><div class="grow"><a href="/property/${p.id}" data-link><strong>${esc(p.title)}</strong></a> ${p.status ? statusTag(p.status) : ''}<div class="meta">${esc(p.city)} · ${money(p.price, p.listing_type)} · by ${esc(p.owner_name)}</div>${p.reject_reason ? `<div class="meta">Reason: ${esc(p.reject_reason)}</div>` : ''}</div><div class="actions">${extra}</div></div>`;
  if (t === 'overview') { const s = await api('/admin/stats'); box.innerHTML = `<div class="stats">${[['Users', s.users], ['Listings', s.properties], ['Awaiting review', s.pending], ['Approved', s.approved], ['Rejected', s.rejected], ['Inquiries', s.inquiries], ['Open reports', s.open_reports]].map(([k, n]) => `<div class="stat"><b>${n}</b>${k}</div>`).join('')}</div>${s.pending ? `<p><button data-act="tab" data-tab="listings">Review ${s.pending} pending ${s.pending === 1 ? 'listing' : 'listings'}</button></p>` : '<p class="meta">Nothing is waiting for review.</p>'}`; }
  else if (t === 'listings') { const r = await api('/admin/properties?status=' + S.adminStatus); box.innerHTML = `<div class="tabs sub">${['Pending', 'Approved', 'Rejected'].map(s => `<button class="${S.adminStatus === s ? 'on' : 'ghost'}" data-act="astatus" data-s="${s}">${s}</button>`).join('')}</div><div class="list">${r.map(p => row(p, `<a class="btn ghost" href="/property/${p.id}" data-link>View</a>${p.status !== 'Approved' ? `<button data-act="adm-prop" data-id="${p.id}" data-st="Approved">Approve</button>` : ''}${p.status !== 'Rejected' ? `<button class="danger" data-act="adm-reject" data-id="${p.id}">Reject</button>` : ''}<button class="ghost danger" data-act="adm-delete" data-id="${p.id}">Delete</button>`)).join('') || empty(`No ${S.adminStatus.toLowerCase()} listings.`)}</div>`; }
  else if (t === 'reports') { const r = await api('/admin/reports'); box.innerHTML = `<div class="list">${r.map(x => `<div class="item"><div class="grow"><a href="/property/${x.property_id}" data-link><strong>${esc(x.title)}</strong></a><div class="meta">Reported by ${esc(x.reporter_name)} on ${day(x.created_at)}</div><p>${esc(x.reason)}</p></div><div class="actions"><button class="danger" data-act="adm-reject" data-id="${x.property_id}" data-rep="${x.id}">Take down</button><button class="ghost" data-act="adm-dismiss" data-id="${x.id}">Dismiss</button></div></div>`).join('') || empty('No open reports.')}</div>`; }
  else if (t === 'users') { const r = await api('/admin/users?q=' + encodeURIComponent(S.adminQ)); box.innerHTML = `<form class="inline" data-form="usersearch"><input name="q" value="${esc(S.adminQ)}" placeholder="Search name or email" aria-label="Search users"><button>Search</button></form><div class="list">${r.map(u => `<div class="item"><div class="grow"><strong>${esc(u.name)}</strong> <span class="tag">${esc(u.role)}</span>${u.is_banned ? ' <span class="tag Rejected">Banned</span>' : ''}<div class="meta">${esc(u.email)} · joined ${day(u.created_at)}</div></div>${u.role !== 'admin' ? `<button class="${u.is_banned ? 'ghost' : 'danger'}" data-act="ban" data-id="${u.id}" data-to="${u.is_banned ? 0 : 1}">${u.is_banned ? 'Unban' : 'Ban'}</button>` : ''}</div>`).join('') || empty('No users found.')}</div>`; }
  else if (t === 'audit') { const r = await api('/admin/audit'); box.innerHTML = `<div class="list">${r.map(a => `<div class="item"><div class="grow"><strong>${esc(a.action.replace(/_/g, ' '))}</strong> <span class="meta">${esc(a.target_type)} #${a.target_id}${a.detail ? ' · ' + esc(a.detail) : ''}</span></div><span class="meta">${esc(a.admin_name)} · ${day(a.created_at)}</span></div>`).join('') || empty('No activity yet.')}</div>`; }
}

// ---------- static pages ----------
const LEGAL = { terms: ['Terms of use', ['Home Finder lets owners advertise properties and lets seekers search and contact them. Listings are reviewed before publication, but we cannot guarantee their accuracy; always view a property and verify documents before paying any money.', 'You agree to post only genuine, accurate listings that you are entitled to advertise, to treat other users with respect, and not to misuse the service. We may remove listings or suspend accounts that break these rules.', 'Never send money to someone you have not met or for a property you have not seen.']],
  privacy: ['Privacy policy', ['We store your name, email address and a securely hashed password to run your account, plus the listings, inquiries and saved homes you create. Inquiries are visible to the owner of the property you contact.', 'We use a single strictly necessary cookie to keep you signed in. We do not sell your data or show third-party advertising.', 'You can change your password or permanently delete your account and its data at any time from the Account page.']] };
function viewLegal(k) { const [t, ps] = LEGAL[k]; setTitle(t); view.innerHTML = `<article class="panel prose"><h1>${t}</h1>${ps.map(x => `<p>${esc(x)}</p>`).join('')}<p class="meta">This is a starting template. Have it reviewed against the laws that apply to your business before launch.</p></article>`; }
const notFound = () => { setTitle('Page not found'); view.innerHTML = empty('We could not find that page.', '<p><a class="btn" href="/" data-link>Go to search</a></p>'); };

// ---------- router ----------
const ANY = ['seeker', 'owner', 'admin'];
const routes = [[/^\/$/, viewSearch], [/^\/property\/(\d+)$/, viewProperty], [/^\/login$/, () => viewAuth('login')], [/^\/register$/, () => viewAuth('register')], [/^\/forgot$/, viewForgot], [/^\/reset$/, viewReset],
  [/^\/saved$/, viewSaved, ['seeker']], [/^\/inbox$/, viewInbox, ['seeker', 'owner']], [/^\/account$/, viewAccount, ANY], [/^\/dashboard$/, viewDash, ['owner']], [/^\/dashboard\/new$/, () => viewForm(), ['owner']], [/^\/dashboard\/edit\/(\d+)$/, viewForm, ['owner']],
  [/^\/admin$/, viewAdmin, ['admin']], [/^\/terms$/, () => viewLegal('terms')], [/^\/privacy$/, () => viewLegal('privacy')]];
async function route() {
  teardown(); S.seq++; const path = location.pathname.replace(/\/+$/, '') || '/';
  if (S.me && (path === '/login' || path === '/register')) return go(S.me.role === 'owner' ? '/dashboard' : S.me.role === 'admin' ? '/admin' : '/', true);
  for (const [re, fn, roles] of routes) {
    const m = path.match(re); if (!m) continue;
    if (roles && !(S.me && roles.includes(S.me.role))) return go(S.me ? '/' : '/login?next=' + encodeURIComponent(path), true);
    nav();
    try { await fn(...m.slice(1)); }
    catch (e) { if (e.status === 401) { S.me = null; return go('/login?next=' + encodeURIComponent(path), true); } view.innerHTML = empty(esc(e.message), '<p><button data-act="retry">Try again</button></p>'); }
    if (path !== '/') window.scrollTo(0, 0);
    return view.focus({ preventScroll: true });
  }
  nav(); notFound();
}
function go(url, replace) { history[replace ? 'replaceState' : 'pushState'](null, '', url); return route(); }
window.addEventListener('popstate', route);

// ---------- actions ----------
const ACT = {
  logout: async () => { try { await api('/auth/logout', { method: 'POST' }); } catch { } S.me = null; S.favs = new Set(); await go('/'); toast('You have been logged out.'); },
  retry: () => route(),
  reveal: b => { const i = b.previousElementSibling, show = i.type === 'password'; i.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show'; b.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); },
  page: b => { search(+b.dataset.p); $('#count')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
  clearfilters: () => { const f = $('#f'); $$('input,select', f).forEach(x => { if (x.type === 'checkbox') x.checked = false; else if (x.tagName === 'SELECT') x.selectedIndex = 0; else x.value = ''; }); syncAreaBtn(); search(); },
  area: () => { const f = $('#f'), b = f.elements.bbox; if (b.value) b.value = ''; else if (S.map) { const x = S.map.getBounds(); b.value = [x.getSouth(), x.getWest(), x.getNorth(), x.getEast()].map(n => n.toFixed(5)).join(','); } syncAreaBtn(); search(); },
  photo: b => { $('#hero').src = b.dataset.src; $$('.thumb').forEach(t => t.classList.toggle('on', t === b)); },
  share: async () => { try { if (navigator.share) await navigator.share({ title: document.title, url: location.href }); else { await navigator.clipboard.writeText(location.href); toast('Link copied to clipboard'); } } catch { } },
  fav: async b => {
    if (!S.me) return go('/login?next=' + encodeURIComponent(location.pathname));
    if (S.me.role !== 'seeker') return; const id = +b.dataset.id, on = !S.favs.has(id);
    await api('/favorites/' + id, { method: on ? 'POST' : 'DELETE' }); on ? S.favs.add(id) : S.favs.delete(id);
    $$(`[data-act=fav][data-id="${id}"]`).forEach(x => { x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); x.textContent = x.classList.contains('heartbtn') ? (on ? '♥ Saved' : '♡ Save') : (on ? '♥' : '♡'); });
    if (location.pathname === '/saved' && !on) $(`.card[data-id="${id}"]`)?.remove();
  },
  avail: async b => { await api(`/properties/${b.dataset.id}/availability`, { method: 'PATCH', body: { available: b.dataset.to === '1' } }); viewDash(); },
  'del-listing': async b => { if (!await ask({ title: 'Delete this listing?', message: 'It will be removed permanently, along with its photos and inquiries.', ok: 'Delete listing', danger: true })) return; await api('/properties/' + b.dataset.id, { method: 'DELETE' }); toast('Listing deleted'); viewDash(); },
  geocode: async b => {
    const q = $('#geoq').value.trim(); if (!q) return;
    await busy(b, async () => { try { const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=' + encodeURIComponent(q), { headers: { Accept: 'application/json' } }), d = await r.json();
      if (!d[0]) return toast('No match found. Try a nearby landmark or click the map.', true); S.pick?.(d[0].lat, d[0].lon, true); } catch { toast('Address search is unavailable. Click the map instead.', true); } });
  },
  locate: () => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => S.pick?.(p.coords.latitude, p.coords.longitude, true), () => toast('Could not get your location.', true)) : toast('Location is not available in this browser.', true),
  tab: b => { S.adminTab = b.dataset.tab; return viewAdmin(); },
  astatus: b => { S.adminStatus = b.dataset.s; return viewAdmin(); },
  'adm-prop': async b => { await api('/admin/properties/' + b.dataset.id, { method: 'PATCH', body: { status: b.dataset.st } }); toast('Listing approved'); return location.pathname.startsWith('/property/') ? route() : viewAdmin(); },
  'adm-reject': async b => { const reason = await ask({ title: 'Reject this listing', message: 'The owner will see this reason and can fix the listing and resubmit it.', field: { label: 'Reason', min: 5, max: 300 }, ok: 'Reject listing', danger: true }); if (!reason) return;
    await api('/admin/properties/' + b.dataset.id, { method: 'PATCH', body: { status: 'Rejected', reason } }); if (b.dataset.rep) await api('/admin/reports/' + b.dataset.rep, { method: 'PATCH' }); toast('Listing rejected'); return location.pathname.startsWith('/property/') ? route() : viewAdmin(); },
  'adm-delete': async b => { if (!await ask({ title: 'Delete this listing?', message: 'This permanently removes the listing and its photos.', ok: 'Delete', danger: true })) return; await api('/properties/' + b.dataset.id, { method: 'DELETE' }); toast('Listing deleted'); return location.pathname.startsWith('/property/') ? go('/admin') : viewAdmin(); },
  'adm-dismiss': async b => { await api('/admin/reports/' + b.dataset.id, { method: 'PATCH' }); return viewAdmin(); },
  ban: async b => { const ban = b.dataset.to === '1'; if (ban && !await ask({ title: 'Ban this user?', message: 'They are signed out immediately and their listings are hidden. You can unban them later.', ok: 'Ban user', danger: true })) return;
    await api('/admin/users/' + b.dataset.id, { method: 'PATCH', body: { is_banned: ban } }); return viewAdmin(); }
};
const FORM = {
  search: () => search(),
  usersearch: f => { S.adminQ = val(f, 'q').trim(); return viewAdmin(); },
  auth: async f => { const reg = f.dataset.kind === 'register', d = Object.fromEntries(new FormData(f)); d.remember = !!f.elements.remember?.checked;
    await api(reg ? '/auth/register' : '/auth/login', { method: 'POST', body: d }); await refreshMe(); toast(reg ? 'Welcome to Home Finder!' : 'Welcome back, ' + S.me.name.split(' ')[0] + '.');
    await go(safeNext(f.dataset.next) || (S.me.role === 'owner' ? '/dashboard' : S.me.role === 'admin' ? '/admin' : '/'), true); },
  forgot: async f => { const r = await api('/auth/forgot', { method: 'POST', body: { email: val(f, 'email') } }); f.innerHTML = `<p class="banner ok">${esc(r.message)}</p><p><a href="/login" data-link>Back to log in</a></p>`; },
  reset: async f => { await api('/auth/reset', { method: 'POST', body: { token: f.dataset.token, password: val(f, 'password') } }); S.me = null; nav(); toast('Password updated. Please log in.'); await go('/login', true); },
  profile: async f => { const r = await api('/me', { method: 'PATCH', body: { name: val(f, 'name') } }); S.me = { ...S.me, name: r.name }; nav(); toast('Profile saved'); },
  password: async f => { await api('/auth/password', { method: 'POST', body: { current: val(f, 'current'), password: val(f, 'password') } }); f.reset(); toast('Password updated. Other devices were signed out.'); },
  'delete-account': async f => { if (!await ask({ title: 'Delete your account?', message: 'This is permanent.', ok: 'Delete my account', danger: true })) return; await api('/me', { method: 'DELETE', body: { password: val(f, 'password') } }); S.me = null; S.favs = new Set(); await go('/', true); toast('Your account was deleted.'); },
  inquiry: async f => { await api(`/properties/${f.dataset.id}/inquiries`, { method: 'POST', body: { message: val(f, 'message') } }); f.innerHTML = '<p class="banner ok">Inquiry sent. The owner will reply in your inbox.</p><p><a href="/inbox" data-link>View my inquiries</a></p>'; },
  report: async f => { await api(`/properties/${f.dataset.id}/report`, { method: 'POST', body: { reason: val(f, 'reason') } }); f.innerHTML = '<p class="banner ok">Thanks. Our team will review this listing.</p>'; },
  reply: async f => { await api(`/inquiries/${f.dataset.id}/reply`, { method: 'POST', body: { reply: val(f, 'reply') } }); toast('Reply sent'); return viewInbox(); },
  listing: async f => {
    const fd = new FormData(), id = f.dataset.id; for (const k of ['title', 'description', 'type', 'listing_type', 'price', 'bedrooms', 'bathrooms', 'area_sqft', 'address', 'city', 'lat', 'lng']) fd.append(k, val(f, k));
    fd.append('amenities', JSON.stringify($$('input[name=amenities]:checked', f).map(x => x.value)));
    const kept = $$('#keep input:checked', f).map(x => x.value), files = [...$('#newimgs').files];
    if (!val(f, 'lat') || !val(f, 'lng')) throw new Error('Pick the property location on the map');
    if (kept.length + files.length < 1) throw new Error('Add at least one photo');
    if (id) { fd.append('keep', JSON.stringify(kept)); fd.append('available', f.elements.available.checked ? 'true' : 'false'); }
    files.forEach(x => fd.append('images', x));
    await api(id ? '/properties/' + id : '/properties', { method: id ? 'PUT' : 'POST', form: fd }); toast('Submitted. An admin will review it shortly.'); await go('/dashboard');
  }
};

document.addEventListener('click', e => {
  const a = e.target.closest('a[data-link]');
  if (a && !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && a.origin === location.origin) { e.preventDefault(); if (dlg.open) dlg.close(); go(a.pathname + a.search); return; }
  const b = e.target.closest('[data-act]'); if (b && ACT[b.dataset.act]) { e.preventDefault(); Promise.resolve(ACT[b.dataset.act](b, e)).catch(fail); }
});
document.addEventListener('submit', async e => {
  const f = e.target.closest('form[data-form]'); if (!f) return; e.preventDefault();
  const err = $('.err', f), btn = f.querySelector('button:not([type=button]):not(.ghost)') || f.querySelector('button:not([type=button])'); if (err) err.textContent = '';
  try { await busy(btn, () => FORM[f.dataset.form](f, e)); }
  catch (x) { if (x.status === 401 && f.dataset.form !== 'auth' && S.me) { S.me = null; nav(); } if (err) { err.textContent = x.message; err.scrollIntoView({ block: 'nearest' }); } else toast(x.message, true); }
});
let deb; const later = () => { clearTimeout(deb); deb = setTimeout(() => search(), 350); };
document.addEventListener('input', e => { const t = e.target; if (t.closest('#f') && t.tagName === 'INPUT' && t.type !== 'checkbox' && t.type !== 'hidden') later(); });
document.addEventListener('change', e => { const t = e.target; if (t.closest('#f') && (t.tagName === 'SELECT' || t.type === 'checkbox')) later(); });
document.addEventListener('mouseover', e => { const c = e.target.closest('.card[data-id]'); if (!c || !S.markers.size) return; S.markers.forEach(m => m._icon?.classList.remove('hot')); S.markers.get(+c.dataset.id)?._icon?.classList.add('hot'); });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'geoq') { e.preventDefault(); ACT.geocode($('[data-act=geocode]')); } });

$('#yr').textContent = new Date().getFullYear();
(async () => { try { S.cfg = { ...S.cfg, ...await api('/config') }; } catch { } await refreshMe(); route(); })();
})();
