// Zenith Hub: a store for every Zenith app. The catalog comes from accounts.zenithapp.dev/v1/hub/catalog
// (built from the latest GitHub releases), so new apps and versions show up without updating Hub.
(() => {
  'use strict';
  const API = 'https://accounts.zenithapp.dev/v1/hub';
  const T = window.__TAURI__;
  const invoke = (cmd, args) => T ? T.core.invoke(cmd, args) : Promise.reject(new Error('Not in the app'));
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const PLATFORMS = { windows: 'Windows', mac: 'Mac', linux: 'Linux', android: 'Android', androidtv: 'Android TV' };
  const DEVICE_WORD = { windows: 'PC', mac: 'Mac', linux: 'PC', android: 'phone', androidtv: 'TV' };
  const KINDS = {
    exe: ['Installer', '.exe'], portable: ['Portable', 'no install'], msi: ['Installer', '.msi'], zip: ['Zip', '.zip'],
    dmg: ['Disk image', '.dmg'], deb: ['Debian, Ubuntu, Mint', '.deb'], rpm: ['Fedora, openSUSE', '.rpm'],
    appimage: ['AppImage', 'any Linux'], tar: ['Archive', '.tar.gz'], apk: ['Android app', '.apk'],
  };
  const FORMATS = { windows: ['exe', 'portable', 'zip'], mac: ['dmg', 'zip'], linux: ['deb', 'rpm', 'appimage', 'tar'], android: ['apk'], androidtv: ['apk'] };

  // ---- Settings (kept on this device) ----
  const saved = (() => { try { return JSON.parse(localStorage.getItem('hub') || '{}'); } catch { return {}; } })();
  const settings = { platform: 'auto', formats: {}, firstRunDone: false, ...saved };
  const save = () => { try { localStorage.setItem('hub', JSON.stringify(settings)); } catch {} };

  let device = null, detected = 'windows', guessed = {}, catalog = null, query = '';
  const platform = () => settings.platform !== 'auto' ? settings.platform : detected;
  const formatFor = (p) => settings.formats[p] || guessed[p] || FORMATS[p][0];

  // ---- What device is this? ----
  async function detect() {
    try { device = await invoke('device'); } catch { device = null; }
    const os = device?.os || (/Android/i.test(navigator.userAgent) ? 'android' : /Mac/i.test(navigator.platform) ? 'macos' : /Linux/i.test(navigator.platform) ? 'linux' : 'windows');
    if (os === 'android') {
      // A TV has no touch screen and is driven by a remote (Android says so directly when it can)
      let tv; try { tv = window.HubAndroid ? window.HubAndroid.isTelevision() : null; } catch { tv = null; }
      if (tv == null) tv = navigator.maxTouchPoints === 0 || matchMedia('(pointer: none)').matches;
      detected = tv ? 'androidtv' : 'android';
    } else detected = os === 'macos' ? 'mac' : os;
    if (detected === 'androidtv') document.body.classList.add('tv');
    // Linux: the package type this distro installs
    const like = `${device?.distro || ''} ${device?.distro_like || ''}`.toLowerCase();
    guessed.linux = /debian|ubuntu|mint|pop|elementary|zorin|kali|raspbian/.test(like) || device?.has_dpkg ? 'deb'
      : /fedora|rhel|centos|suse|opensuse|rocky|alma|nobara/.test(like) || device?.has_rpm ? 'rpm' : 'appimage';
  }

  // The best download of a product for a platform, in the format the user prefers (then any format)
  function pick(p, plat = platform()) {
    const list = (p.downloads || []).filter((d) => d.platform === plat);
    if (!list.length) return null;
    const order = [formatFor(plat), ...FORMATS[plat]];
    for (const k of order) { const d = list.find((x) => x.kind === k); if (d) return d; }
    return list[0];
  }
  const available = (p) => !p.comingSoon && (!!pick(p) || !!p.web);

  // ---- Catalog ----
  async function load() {
    try {
      const r = await fetch(API + '/catalog', { cache: 'no-store' });
      if (!r.ok) throw new Error();
      catalog = await r.json();
      try { localStorage.setItem('hub-catalog', JSON.stringify(catalog)); } catch {}
    } catch {
      try { catalog = JSON.parse(localStorage.getItem('hub-catalog') || 'null'); } catch {}
      if (catalog) toast("Couldn't reach the Zenith servers, showing the last list Hub saw.");
    }
    // Hub is in the catalog for the website; it doesn't list itself
    if (catalog?.products) { selfP = catalog.products.find((p) => p.id === 'zenithhub') || null; catalog.products = catalog.products.filter((p) => p.id !== 'zenithhub'); }
  }

  let selfP = null;
  // Hub's own update: a bar on Home when a newer Hub is out; Update downloads and installs it like any app
  const selfUpdate = () => (selfP && window.__HUB_VERSION && newer(selfP.version, window.__HUB_VERSION) && available(selfP) ? selfP : null);
  const selfBar = () => { const u = selfUpdate(); return u ? `<div class="selfup" style="${tint(u)}">${ball(u)}<div><b>Zenith Hub ${esc(u.version)} is out</b><small>You have ${esc(window.__HUB_VERSION)}</small></div><button class="btn" data-act="get" data-id="zenithhub">Update</button></div>` : ''; };

  // ---- Views ----
  const view = $('#view');
  // The app's real logo when the catalog has one, else its colour ball
  const ball = (p, cls = '') => p.icon ? `<img class="appicon ${cls}" src="${esc(p.icon)}" alt="" loading="lazy" draggable="false">`
    : `<span class="ball ${cls}" style="--a:${p.color[0]};--b:${p.color[1]};--c:${p.color[2]}"></span>`;
  const tint = (p) => `--a:${p.color[0]};--b:${p.color[1]};--c:${p.color[2]}`;

  // ---- Zenith account (optional): the same sign-in every Zenith app uses ----
  const ACC = 'https://accounts.zenithapp.dev/v1';
  const acct = (() => { try { return JSON.parse(localStorage.getItem('hub-account') || 'null'); } catch { return null; } })() || {};
  const saveAcct = () => { try { localStorage.setItem('hub-account', JSON.stringify(acct)); } catch {} };
  const b64 = (u) => btoa(String.fromCharCode(...u)), unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  // No answer at all: the browser only says "Failed to fetch"
  const reach = (url, opt) => fetch(url, opt).catch(() => { throw new Error("Couldn't reach the Zenith servers. Check your connection and try again."); });
  async function accCall(path, opt = {}) {
    const r = await reach(ACC + path, { method: opt.method || 'GET', headers: { ...(acct.token ? { authorization: 'Bearer ' + acct.token } : {}), ...(opt.body ? { 'content-type': 'application/json' } : {}) }, body: opt.body ? JSON.stringify(opt.body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 && acct.token) { signOut(true); throw new Error('You were signed out. Sign in again.'); }
    if (!r.ok) { const e = new Error(d.error || 'Something went wrong. Try again.'); e.twoFactor = !!d.twoFactor; throw e; }
    return d;
  }
  async function signIn(who, password, code) {
    const { salt } = await accCall('/prelogin', { method: 'POST', body: { email: who } });
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(salt), iterations: 310000 }, base, 512));
    const r = await accCall('/login', { method: 'POST', body: { email: who, auth: b64(bits.slice(0, 32)), device: 'Zenith Hub (' + PLATFORMS[detected] + ')', ...(code ? { code } : {}) } });
    Object.assign(acct, { token: r.token, email: r.email, name: (r.usernames || [])[0] || '' }); saveAcct();
    await syncLibrary();
  }
  function signOut(quiet) {
    if (acct.token && !quiet) fetch(ACC + '/sessions/current', { method: 'DELETE', headers: { authorization: 'Bearer ' + acct.token } }).catch(() => {});
    for (const k of Object.keys(acct)) delete acct[k]; saveAcct(); avatar();
  }
  const who = () => acct.name || (acct.email || '').split('@')[0];

  // ---- Library: apps you got here (and, signed in, on every device) ----
  const lib = (() => { try { return JSON.parse(localStorage.getItem('hub-lib') || '{}'); } catch { return {}; } })();
  const saveLib = () => { try { localStorage.setItem('hub-lib', JSON.stringify(lib)); } catch {} };
  async function syncLibrary() {
    if (!acct.token) return;
    try { const { apps } = await accCall('/hub/library'); Object.assign(lib, apps); saveLib(); } catch {}
  }
  function remember(p) {
    lib[p.id] = { version: p.version || '', platform: platform(), at: new Date().toISOString() }; saveLib();
    if (acct.token) accCall('/hub/library', { method: 'POST', body: { id: p.id, version: p.version || '', platform: platform() } }).catch(() => {});
  }
  const newer = (a, b) => { const x = String(a || '').split('.').map(Number), y = String(b || '').split('.').map(Number); for (let i = 0; i < 4; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
  // An app you got on your phone isn't out of date on this PC: it isn't here
  const hasUpdate = (p) => { const v = p.id in here ? here[p.id] : lib[p.id]?.platform === platform() ? lib[p.id].version : ''; return !!(p.version && v && newer(p.version, v)); };

  // ---- Already on this device: Hub looks for each Zenith app so it doesn't offer to install it twice ----
  const FIND = [
    { id: 'zenith', names: ['Zenith', 'Zenithfin', 'zenith', 'zenithfin'], android: 'com.glitch.zenith' },
    { id: 'solara', names: ['Solara', 'Zenith Solara', 'solara'], procs: ['solara'], android: 'dev.zenithapp.solara' },
    { id: 'vega', android: 'dev.zenithapp.vega' },
    { id: 'zenithclipper', names: ['ZenithClipper', 'zenithclipper'], dirs: ['%LOCALAPPDATA%\\ZenithClipper', '~/.local/share/ZenithClipper'], procs: ['ZenithClipper.Windows', 'ZenithClipper'] },
    { id: 'zenithoverdrive', names: ['ZenithOverdrive'], dirs: ['%LOCALAPPDATA%\\com.glitchthekillah.zenithoverdrive'], procs: ['ZenithOverdrive'] },
    { id: 'catalogued', names: ['Zenith Tracker', 'ZenithTracker'], dirs: ['%APPDATA%\\ZenithTracker'], procs: ['ZenithTracker'], android: 'com.glitchthekillah.zenith_tracker' },
  ];
  let here = {};
  async function scan() {
    if (window.HubAndroid?.version) { for (const f of FIND) { if (!f.android) continue; try { const v = window.HubAndroid.version(f.android); if (v) here[f.id] = v === '?' ? '' : v; } catch {} } return; }
    try { here = await invoke('installed', { hints: FIND.map(({ id, names = [], dirs = [], procs = [] }) => ({ id, path: lib[id]?.path || '', names, dirs, procs })) }) || {}; } catch { here = {}; }
  }
  const onDevice = (p) => p.id in here;

  // Release notes are written in Markdown: headings dropped, **bold** kept, "- " lines become a list
  const md = (s) => {
    const lines = String(s || '').replace(/\r/g, '').split('\n').filter((l) => !/^#{1,6}\s/.test(l));
    let out = '', list = false;
    for (const raw of lines) {
      const l = raw.trim(), item = /^[-*]\s+/.test(l);
      if (item && !list) { out += '<ul>'; list = true; }
      if (!item && list) { out += '</ul>'; list = false; }
      const html = esc(l.replace(/^[-*]\s+/, '')).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');
      if (item) out += `<li>${html}</li>`; else if (l) out += `<p>${html}</p>`;
    }
    return out + (list ? '</ul>' : '');
  };
  // ---- Shared bits ----
  const ICONS = {
    home: '<path d="M4 11l8-7 8 7v9a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
    lib: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><path d="M16.75 13.5v6.5M13.5 16.75H20"/>',
    you: '<circle cx="12" cy="8.5" r="4"/><path d="M4.5 20.5c1.4-3.6 4.2-5.4 7.5-5.4s6.1 1.8 7.5 5.4"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>', back: '<path d="M15 5l-7 7 7 7"/>', down: '<path d="M6 9l6 6 6-6"/>',
  };
  const svg = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;
  const ago = (iso) => { if (!iso) return ''; const d = (Date.now() - Date.parse(iso)) / 864e5; return d < 1 ? 'today' : d < 2 ? 'yesterday' : d < 30 ? `${Math.floor(d)} days ago` : new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); };
  const action = (p, big) => {
    const cls = big === 'hero' ? 'btn' : `btn${big ? ' wide' : ' small'}`;
    const nu = p.replacedBy && catalog?.products.find((x) => x.id === p.replacedBy);
    if (nu) { const open = onDevice(nu) && !hasUpdate(nu); return `<button class="${cls}" data-act="${open ? 'launch' : 'get'}" data-id="${nu.id}">${open ? 'Open' : onDevice(nu) ? 'Update' : 'Get'} ${esc(nu.name)}</button>`; }
    if (p.comingSoon) return big ? `<button class="${cls}" disabled>In development</button>` : '';
    if (!available(p)) return `<button class="${cls} quiet" data-act="request" data-id="${p.id}">${big ? `Request for my ${DEVICE_WORD[platform()]}` : 'Request'}</button>`;
    const d = pick(p);
    if (d && onDevice(p) && !hasUpdate(p)) return big ? `<button class="${cls}" data-act="launch" data-id="${p.id}">Open</button>` : '<span class="pchip ok">Installed</span>';
    return `<button class="${cls}" data-act="get" data-id="${p.id}">${!d ? 'Open' : hasUpdate(p) ? 'Update' : lib[p.id] ? (big ? 'Install again' : 'Get') : (big ? 'Install' : 'Get')}</button>`;
  };
  const platChip = (p) => pick(p) ? `<span class="pchip">${PLATFORMS[platform()]}</span>${pick(p).size ? `<span class="pchip">${esc(pick(p).size)}</span>` : ''}` : p.web && !p.comingSoon ? '<span class="pchip">Web</span>' : '';
  function row(p, withBtn) {
    return `<div class="lrow${available(p) || p.comingSoon ? '' : ' off'}" data-open="${p.id}" tabindex="0" role="button" style="${tint(p)}">${ball(p)}<span class="meta"><b>${esc(p.name)}</b><span class="line">${esc(p.replacedBy ? `Replaced by ${catalog?.products.find((x) => x.id === p.replacedBy)?.name || 'a newer app'}` : p.tagline)}</span><span class="chips2"><span class="pchip">${esc(p.comingSoon ? 'In development' : p.category)}</span>${platChip(p)}${hasUpdate(p) ? '<span class="pchip hot">Update</span>' : onDevice(p) && !withBtn ? '<span class="pchip ok">Installed</span>' : ''}</span></span>${withBtn ? action(p) : ''}</div>`;
  }
  // Apps on this device with a newer version out
  const updates = () => (catalog?.products || []).filter((p) => !p.replacedBy && onDevice(p) && hasUpdate(p) && available(p) && pick(p));
  const updAll = (n) => n > 1 ? `<button class="btn small" data-act="updall">Update all</button>` : '';
  function badge() {
    const n = updates().length, b = $('#tabs [data-tab="lib"]');
    if (b) { if (n) b.dataset.n = n; else delete b.dataset.n; }
  }
  // One after another, so each download gets the whole connection
  let updating = false;
  async function updateAll(list = updates(), quiet = false) {
    if (updating || !list.length) return; updating = true;
    const done = [], not = [];
    try { for (const p of list) { if (busy.has(p.id)) continue; (await get(p, pick(p), quiet) ? done : not).push(p.name); } }
    finally { updating = false; }
    if (!quiet && done.length + not.length > 1) toast([done.length ? `Updated ${done.length === 1 ? done[0] : done.length + ' apps'}.` : '', not.length ? `Couldn't update ${not.join(', ')}. Try again.` : ''].filter(Boolean).join(' '));
    return done;
  }
  // Recent releases across every Zenith app, newest first
  function feed() {
    const out = [];
    for (const p of catalog?.products || []) for (const h of (p.history || []).slice(0, 3)) if (h.notes && h.date && Date.now() - Date.parse(h.date) < 45 * 864e5) out.push({ p, h });
    out.sort((a, b) => Date.parse(b.h.date) - Date.parse(a.h.date));
    if (!out.length) return '';
    const first = (n) => (String(n).replace(/\r/g, '').split('\n').map((l) => l.trim()).find((l) => /^[-*]\s+/.test(l)) || '').replace(/^[-*]\s+/, '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/`/g, '');
    return head('New from Zenith') + `<div class="feed">${out.slice(0, 6).map(({ p, h }) => `<button class="fcard" data-open="${p.id}" style="${tint(p)}"><span class="ftop">${ball(p)}<span><b>${esc(p.name)}</b><small>v${esc(String(h.version).replace(/^[^\d]*/, ''))} · ${ago(h.date)}</small></span></span><span class="fnote">${esc(first(h.notes))}</span></button>`).join('')}</div>`;
  }
  const head = (title, more, extra = '') => `<div class="shead"><h2>${title}</h2>${extra}${more ? `<button class="round" data-act="more" data-more="${more}" aria-label="See all">${svg('arrow')}</button>` : ''}</div>`;

  // ---- Home ----
  let cat = '';
  const NOLIST = `<div class="empty">Couldn't load the Zenith apps. Check your connection and open Hub again.</div>`;
  function home() {
    if (!catalog) { view.innerHTML = NOLIST; return; }
    const ps = catalog.products.filter((p) => !p.hidden), yes = ps.filter(available), no = ps.filter((p) => !available(p) && !p.comingSoon), dev = ps.filter((p) => p.comingSoon);
    const cats = [...new Set(ps.filter((p) => !p.comingSoon).map((p) => p.category))];
    const chips = `<nav class="cats">${[['', 'For you'], ...cats.map((c) => [c, c]), ...(dev.length ? [['dev', 'In development']] : [])].map(([k, l]) => `<button class="cat${cat === k ? ' on' : ''}" data-act="cat" data-cat="${esc(k)}">${esc(l)}</button>`).join('')}</nav>`;
    if (cat) {
      const list = cat === 'dev' ? dev : ps.filter((p) => p.category === cat && !p.comingSoon);
      view.innerHTML = chips + head(cat === 'dev' ? 'In development' : esc(cat)) + `<div class="list">${list.map((p) => row(p, true)).join('')}</div>`;
      return;
    }
    const feat = (yes.filter((p) => p.shots?.length).length ? yes.filter((p) => p.shots?.length) : ps.filter((p) => p.shots?.length)).sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0));
    const word = DEVICE_WORD[platform()];
    const ups = updates();
    const upBar = ups.length ? `<div class="selfup" style="${tint(ups[0])}">${ball(ups[0])}<div><b>${ups.length === 1 ? `${esc(ups[0].name)} ${esc(ups[0].version)} is out` : `${ups.length} updates ready`}</b><small>${esc(ups.length === 1 ? 'You have ' + (here[ups[0].id] || lib[ups[0].id]?.version) : ups.map((p) => p.name).join(', '))}</small></div>${ups.length === 1 ? `<button class="btn" data-act="get" data-id="${ups[0].id}">Update</button>` : '<button class="btn" data-act="updall">Update all</button>'}</div>` : '';
    view.innerHTML = `${selfBar()}${upBar}${chips}
      ${feat.length ? `<section class="hero2">${feat.map((p, i) => `<div class="hslide${i ? '' : ' on'}" style="${tint(p)}" aria-hidden="${i ? 'true' : 'false'}">
        <img class="hart" src="${esc(p.shots[0])}" alt="" draggable="false">
        <div class="htext">${ball(p)}<h1>${esc(p.name)}</h1><p>${esc(p.tagline)}</p><span class="hmeta">${esc(p.category)}${p.version ? ' · v' + esc(p.version) : ''}</span>
          <div class="actions">${action(p, 'hero')}<button class="btn quiet" data-open="${p.id}">Details</button></div></div></div>`).join('')}
        ${feat.length > 1 ? `<div class="hdots">${feat.map((p, i) => `<button class="${i ? '' : 'on'}" data-act="hero" data-i="${i}" aria-label="${esc(p.name)}"></button>`).join('')}</div>` : ''}</section>` : ''}
      ${feed()}
      ${yes.length ? head(`Recommended for you on ${PLATFORMS[platform()]}`, 'yes') + `<div class="list">${yes.map((p) => row(p)).join('')}</div>` : ''}
      ${no.length ? head(`Not on your ${word} yet`) + `<p class="hint">Ask for your ${word} and it goes straight to the developer.</p><div class="list">${no.map((p) => row(p, true)).join('')}</div>` : ''}
      ${dev.length ? head('In development') + `<div class="list">${dev.map((p) => row(p)).join('')}</div>` : ''}`;
    heroStart();
  }

  // ---- Search ----
  function search() {
    view.innerHTML = `<label class="search big">${svg('search')}<input id="q" type="search" placeholder="Search Zenith apps" autocomplete="off" spellcheck="false" value="${esc(query)}"></label><div id="results"></div>`;
    const draw = () => {
      const q = query.trim().toLowerCase();
      const all = (catalog?.products || []).filter((p) => !p.hidden && (!q || `${p.name} ${p.tagline} ${p.category} ${p.about}`.toLowerCase().includes(q)));
      $('#results').innerHTML = all.length ? `<div class="list">${all.map((p) => row(p, true)).join('')}</div>` : !catalog ? NOLIST : `<div class="empty">No Zenith app matches "${esc(query)}".</div>`;
    };
    $('#q').addEventListener('input', (e) => { query = e.target.value; draw(); });
    draw(); if (!document.body.classList.contains('tv')) setTimeout(() => $('#q')?.focus(), 0);
  }

  // ---- Library ----
  function library() {
    const mine = (catalog?.products || []).filter((p) => lib[p.id] || onDevice(p));
    const ups = mine.filter(hasUpdate), upAll = updates();
    view.innerHTML = `<h1 class="ptitle">Library</h1>
      ${acct.token ? '' : `<div class="note">Apps you get on this ${DEVICE_WORD[platform()]} show up here. <button class="link" data-act="signin">Sign in</button> to see them on every device.</div>`}
      ${ups.length ? head(`Updates (${ups.length})`, '', updAll(upAll.length)) + `<div class="list">${ups.map((p) => row(p, true)).join('')}</div>` : ''}
      ${head('Your apps')}${mine.length ? `<div class="list">${mine.map((p) => `<div class="lrow" data-open="${p.id}" tabindex="0" role="button">${ball(p)}<span class="meta"><b>${esc(p.name)}</b><span class="line">${onDevice(p) ? `${here[p.id] ? 'v' + esc(here[p.id]) + ' · ' : ''}On this ${DEVICE_WORD[platform()]}` : `${lib[p.id].version ? 'v' + esc(lib[p.id].version) + ' · ' : ''}${PLATFORMS[lib[p.id].platform] || ''} · got ${ago(lib[p.id].at)}`}</span></span>${action(p)}</div>`).join('')}</div>` : !catalog ? NOLIST : `<div class="empty">Nothing yet. Apps you get from Hub land here.</div>`}`;
  }

  // ---- You ----
  function you() {
    view.innerHTML = `<h1 class="ptitle">You</h1>
      <div class="acard">${avatarHtml(true)}<div class="meta"><b>${acct.token ? esc(who()) : 'Not signed in'}</b><span class="line">${acct.token ? 'Zenith account' : 'One Zenith account for every Zenith app'}</span></div>
        ${acct.token ? '<button class="btn small quiet" data-act="signout">Sign out</button>' : '<button class="btn small" data-act="signin">Sign in</button>'}</div>
      <div class="list menu">
        <button class="lrow" data-act="settings"><span class="meta"><b>Settings</b><span class="line">Device, download type, effects</span></span>${svg('arrow')}</button>
        <button class="lrow" data-act="portal"><span class="meta"><b>Manage your Zenith account</b><span class="line">Profiles, devices, username</span></span>${svg('arrow')}</button>
        <div class="lrow static"><span class="meta"><b>Zenith Hub</b><span class="line">Version ${esc(window.__HUB_VERSION || '0.1.0')} · made by glitch</span></span></div>
      </div>`;
  }

  // ---- An app's page ----
  function detail(id) {
    const p = catalog?.products.find((x) => x.id === id);
    if (!p) return home();
    const plat = platform(), d = pick(p);
    const mine = (p.downloads || []).filter((x) => x.platform === plat);
    const plats = Object.keys(PLATFORMS).filter((k) => (p.downloads || []).some((x) => x.platform === k));
    const hist = (p.history || []).filter((h) => h.notes);
    const clean = md;
    view.innerHTML = `<div class="apage" style="${tint(p)}"><div class="glow"></div>
      <button class="round" data-act="back" aria-label="Back">${svg('back')}</button>
      <div class="ahead">${ball(p)}<div><h1>${esc(p.name)}</h1><div class="by">glitch</div>${d?.label && d.label !== p.name ? `<div class="part">Installs the ${esc(d.label)}, the part of ${esc(p.name)} that runs on your device</div>` : ''}${p.comingSoon ? '<div class="by">In development</div>' : ''}</div></div>
      <div class="astats">
        <div><b>${p.version ? 'v' + esc(p.version) : p.comingSoon ? 'Not yet' : 'None'}</b><span>Version</span></div>
        <div><b>${esc(d?.size || (p.web ? 'Web' : p.comingSoon ? 'Not yet' : 'None'))}</b><span>${d ? 'Download' : 'Size'}</span></div>
        <div><b>${esc(p.category)}</b><span>Category</span></div>
        <div><b>${plats.length || (p.web ? 1 : 0)}</b><span>${plats.length === 1 ? 'Platform' : 'Platforms'}</span></div>
      </div>
      <div class="aact">${action(p, true)}${onDevice(p) ? `<button class="btn wide quiet danger" data-act="uninstall" data-id="${p.id}">Uninstall</button>` : ''}${d && p.web ? `<button class="btn wide quiet" data-act="web" data-id="${p.id}">Website</button>` : ''}</div>
      ${p.shots?.length ? `<div class="shots">${p.shots.map((u, i) => `<button class="shot" data-act="shot" data-id="${p.id}" data-i="${i}"><img src="${esc(u)}" alt="${esc(p.name)} screenshot ${i + 1}" loading="lazy" draggable="false"></button>`).join('')}</div>` : ''}
      <section class="block"><h3>About this app</h3><p class="clamp" id="about">${esc(p.about)}</p>${p.about.length > 160 ? '<button class="link" data-act="expand" data-t="about">More</button>' : ''}
        <div class="tags">${plats.map((k) => `<span class="pchip${k === plat ? ' hot' : ''}">${PLATFORMS[k]}</span>`).join('')}${p.web ? '<span class="pchip">Web</span>' : ''}</div></section>
      ${p.notes ? `<section class="block"><h3>What's new</h3><div class="meta2">${p.version ? 'v' + esc(p.version) : ''}${p.released ? ' · ' + ago(p.released) : ''}</div><div class="notes clamp" id="news">${clean(p.notes)}</div><button class="link" data-act="expand" data-t="news">More</button></section>` : ''}
      ${hist.length > 1 ? `<section class="block"><h3>Update history</h3>${hist.map((h) => `<details class="rel"><summary><b>v${esc(h.version)}</b><span>${ago(h.date)}</span>${svg('down')}</summary><div class="notes">${clean(h.notes)}</div></details>`).join('')}</section>` : ''}
      ${mine.length > 1 ? `<section class="block"><h3>Other downloads for ${PLATFORMS[plat]}</h3>${mine.map((x) => `<div class="file"><span class="what">${esc(KINDS[x.kind]?.[0] || x.kind)}${x.label ? ' · ' + esc(x.label) : ''}<small>${esc(x.name)}${x.size ? ' · ' + esc(x.size) : ''}</small></span><button class="btn small quiet" data-act="file" data-id="${p.id}" data-i="${(p.downloads || []).indexOf(x)}">Download</button></div>`).join('')}</section>` : ''}
    </div>`;
  }

  // "More" only shows when the text really is cut off
  function trimMore() { document.querySelectorAll('[data-act="expand"]').forEach((b) => { const el = document.getElementById(b.dataset.t); if (el && !el.classList.contains('open') && el.scrollHeight <= el.clientHeight + 2) b.remove(); }); }

  // ---- Sign-in screen (first open, or from You / Library) ----
  function gate(first) {
    const el = $('#gate');
    el.innerHTML = `<div class="gbox"><span class="ball hub big"></span><h1>Zenith Hub</h1><p>Sign in with your Zenith account, the same one every Zenith app uses.</p>
      <form id="gform"><input id="gwho" autocomplete="username" placeholder="Email or username" required><input id="gpw" type="password" autocomplete="current-password" placeholder="Password" required><input id="gcode" inputmode="numeric" autocomplete="one-time-code" placeholder="Code from your authenticator app" hidden>
      <button class="btn wide" id="ggo">Sign in</button></form>
      <button class="btn wide quiet" data-act="skip">${first ? 'Continue without signing in' : 'Not now'}</button>
      <button class="link" data-act="newacct">Make a Zenith account</button></div>`;
    barRoom(); el.hidden = false; setTimeout(() => $('#gwho').focus(), 0);
    $('#gform').onsubmit = async (e) => {
      e.preventDefault(); const b = $('#ggo'); b.disabled = true; b.textContent = 'Signing in';
      try { await signIn($('#gwho').value.trim(), $('#gpw').value, $('#gcode').hidden ? '' : $('#gcode').value.trim()); closeGate(); toast(`Signed in as ${who()}.`); go(route, false); }
      // Two-factor sign-in is on: ask for the code from the authenticator app (or a backup code)
      catch (err) { if (!b.isConnected) return; b.disabled = false; b.textContent = 'Sign in'; if (err.twoFactor) { $('#gcode').hidden = false; $('#gcode').focus(); } toast(err.message); }
    };
  }
  function closeGate() { $('#gate').hidden = true; $('#gate').innerHTML = ''; const first = !settings.gateSeen; settings.gateSeen = true; save(); avatar(); if (first && !settings.firstRunDone) firstRun(); }
  // Your profile picture (the one on your Libra profile), over your initial until it loads
  const avatarHtml = (big) => `<span class="avatar${big ? ' big' : ''}">${acct.token ? esc(who().slice(0, 1).toUpperCase()) + (acct.name ? `<img src="https://libra.zenithapp.dev/api/avatar/${encodeURIComponent(acct.name)}" alt="">` : '') : svg('you')}</span>`;
  document.addEventListener('error', (e) => { if (e.target?.matches?.('.avatar img')) e.target.remove(); }, true);
  function avatar() { $('#me').innerHTML = avatarHtml(); $('#me').setAttribute('aria-label', acct.token ? 'You: ' + who() : 'Sign in'); }

  // ---- Tabs and pages ----
  let route = 'home';
  const TABS = ['home', 'search', 'lib', 'you'];
  function go(r, push = true) {
    const same = r === route, y = window.scrollY;
    route = r;
    if (push && !same) history.pushState({ r }, '');
    ({ home, search, lib: library, you }[r] || (() => detail(r.slice(4))))();
    requestAnimationFrame(trimMore); badge();
    document.querySelectorAll('#tabs [data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === (TABS.includes(r) ? r : 'home')));
    document.body.classList.toggle('inapp', !TABS.includes(r));
    window.scrollTo(0, same && !push ? y : 0); // redrawn where you are: you keep your place
    if (document.body.classList.contains('tv') && $('#sheet').hidden && $('#gate').hidden) setTimeout(() => $('#view .btn, #view .lrow, #view .round, #view .banner')?.focus(), 0);
  }
  // The featured hero: one app at a time, turns every 7 seconds (not while you point at it), swipe on phones
  let heroAt = 0, heroTimer = 0;
  function heroTo(i) {
    const s = document.querySelectorAll('.hslide'); if (!s.length) return;
    heroAt = (i + s.length) % s.length;
    s.forEach((el, k) => { el.classList.toggle('on', k === heroAt); el.setAttribute('aria-hidden', k === heroAt ? 'false' : 'true'); });
    document.querySelectorAll('.hdots button').forEach((b, k) => b.classList.toggle('on', k === heroAt));
  }
  function heroStart() {
    clearInterval(heroTimer); heroAt = 0;
    const h = $('.hero2'); if (!h || h.querySelectorAll('.hslide').length < 2) return;
    let hover = false, x0 = null;
    h.onmouseenter = () => (hover = true); h.onmouseleave = () => (hover = false);
    h.addEventListener('touchstart', (e) => (x0 = e.touches[0].clientX), { passive: true });
    h.addEventListener('touchend', (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 40) heroTo(heroAt + (dx < 0 ? 1 : -1)); x0 = null; });
    heroTimer = setInterval(() => { if (!hover && !document.hidden && $('.hero2')) heroTo(heroAt + 1); }, 7000);
  }
  // Rows that scroll sideways fade at the edge that has more, like Zenithfin's rows
  const edges = (s) => { const sh = s.closest('.shelf'); if (!sh) return; const max = s.scrollWidth - s.clientWidth; sh.classList.toggle('more-l', s.scrollLeft > 4); sh.classList.toggle('more-r', s.scrollLeft < max - 4); };
  document.addEventListener('scroll', (e) => { if (e.target.classList?.contains('carousel')) edges(e.target); }, true);
  addEventListener('resize', () => document.querySelectorAll('.carousel').forEach(edges));
  new MutationObserver(() => document.querySelectorAll('.carousel').forEach(edges)).observe(document.getElementById('view'), { childList: true });
  let rescanning = false;
  async function rescan() {
    if (rescanning || !catalog) return; rescanning = true;
    const before = JSON.stringify(here); await scan(); rescanning = false;
    if (JSON.stringify(here) !== before && !busy.size && $('#sheet').hidden) go(route, false);
  }
  addEventListener('focus', rescan);
  addEventListener('popstate', (e) => {
    // Back with something open closes that and stays on the page
    if (!$('#sheet').hidden || !$('#gate').hidden) { $('#sheet').hidden ? closeGate() : closeSheet(); return history.pushState({ r: route }, ''); }
    go(e.state?.r || 'home', false);
  });

  // ---- Getting an app ----
  const busy = new Set();
  // Download and install progress lives here, not in the button, so a page redrawn after switching tabs
  // gets its progress bar back instead of a plain Get button
  const prog = new Map();
  const set = (el, k, v) => { if (el[k] !== v) el[k] = v; };
  function paint(id) {
    const s = prog.get(id); if (!s) return;
    document.querySelectorAll(`[data-act="get"][data-id="${id}"], [data-act="file"][data-id="${id}"]`).forEach((b) => {
      if (!b.classList.contains('dling')) {
        b.disabled = true; b.dataset.label = b.dataset.label || b.textContent; b.classList.add('dling');
        b.innerHTML = '<span class="fill"><i class="sweep"></i></span><span class="lbl"><b></b><small></small></span>';
      }
      if (s.inst && !b.classList.contains('installing')) b.classList.add('installing');
      if (b.style.getPropertyValue('--p') !== s.pct + '%') b.style.setProperty('--p', s.pct + '%');
      const l = b.querySelector('.lbl'); if (!l) return;
      set(l.firstChild, 'textContent', s.title); set(l.lastChild, 'textContent', s.sub);
    });
  }
  new MutationObserver(() => { for (const id of prog.keys()) paint(id); }).observe(document.body, { childList: true, subtree: true });
  async function get(p, d, quiet = false) {
    if (!d) { if (p.web) open(p.web); return; }
    if (busy.has(p.id)) return;
    if (!T) { remember(p); open(d.url); return; }
    const android = !!window.HubAndroid;
    // Hub on Android can only install an APK (a different device type's file goes to the browser)
    if (android && d.kind !== 'apk') { open(d.url); return; }
    busy.add(p.id);
    const buttons = () => document.querySelectorAll(`[data-act="get"][data-id="${p.id}"], [data-act="file"][data-id="${p.id}"]`);
    // The button turns into the progress bar: a glowing fill that grows, a light sweep across it, and size and speed
    const mb = (n) => (n / 1048576).toFixed(n < 10485760 ? 1 : 0);
    prog.set(p.id, { pct: 0, title: 'Starting download', sub: '', inst: false }); paint(p.id);
    let t0 = performance.now(), g0 = 0, speed = 0, ok = false;
    const off = await T.event.listen('dl', (e) => {
      if (e.payload.id !== p.id) return;
      if (!e.payload.total) { const s = prog.get(p.id); if (s && !s.inst) { s.title = 'Downloading'; s.sub = `${mb(e.payload.got)} MB`; paint(p.id); } return; } // the size isn't known
      const { got, total } = e.payload, pct = Math.min(100, Math.round(got / total * 100)), now = performance.now();
      if (now - t0 > 500) { speed = speed ? speed * .6 + (got - g0) / ((now - t0) / 1000) * .4 : (got - g0) / ((now - t0) / 1000); t0 = now; g0 = got; }
      { const s = prog.get(p.id); if (!s) return;
        s.pct = pct; s.title = pct >= 100 ? 'Finishing up' : `Downloading ${pct}%`;
        s.sub = `${mb(got)} of ${mb(total)} MB${speed ? ` · ${mb(speed)} MB/s` : ''}`;
        paint(p.id);
      }
    });
    try {
      const path = await invoke('download', { id: p.id, url: d.url, name: d.name });
      remember(p);
      if (/\.exe$/i.test(path) && !/setup|install/i.test(path)) { lib[p.id].path = path; saveLib(); }
      if (android) {
        // Android asks the user to confirm the install
        const r = window.HubAndroid.install(path);
        if (r === 'permission') toast(`Allow Zenith Hub to install apps (Android just opened that setting), then press the button again.`);
        else if (r !== 'ok') toast(`Couldn't open the installer for ${p.name}.`);
        ok = r === 'ok';
      } else {
        // Install quietly: no setup windows, the button shows it working, then it's ready to open
        const f = FIND.find((x) => x.id === p.id) || { id: p.id };
        prog.set(p.id, { pct: 100, title: `Installing ${p.name}`, sub: 'This takes a few seconds', inst: true }); paint(p.id);
        let how = '';
        try { how = await invoke('install', { path, hint: { id: f.id, path: '', names: f.names || [], dirs: f.dirs || [], procs: f.procs || [] } }); }
        catch (e) { toast(`${String(e?.message || e)} Opening the installer instead.`); await T.opener.openPath(path).catch(() => T.opener.revealItemInDir(path).catch(() => {})); }
        ok = !!how;
        if (how === 'installed' && !quiet) toast(`${p.name} is installed.`);
        if (how === 'portable' && !quiet) toast(`${p.name} is ready. It runs without installing, so Open starts it from where Hub saved it.`);
        await scan();
      }
    } catch (err) {
      toast(`${quiet ? `Couldn't update ${p.name}: ` : ''}${String(err?.message || err || 'The download failed.')}`);
    } finally {
      off(); busy.delete(p.id); prog.delete(p.id);
      if (!busy.size) go(route, false);
      for (const ms of [15000, 60000]) setTimeout(rescan, ms);
      buttons().forEach((b) => { b.disabled = false; b.classList.remove('dling', 'installing'); b.textContent = b.dataset.label || 'Get'; });
    }
    return ok;
  }
  const open = (url) => T ? T.opener.openUrl(url).catch(() => toast("Couldn't open the link.")) : window.open(url, '_blank');

  // ---- Open an installed app ----
  async function openApp(p) {
    const f = FIND.find((x) => x.id === p.id) || { id: p.id };
    try {
      if (window.HubAndroid?.launch) { if (!(f.android && window.HubAndroid.launch(f.android))) throw new Error('notfound'); }
      else await invoke('launch', { hint: { id: f.id, path: lib[p.id]?.path || '', names: f.names || [], dirs: f.dirs || [], procs: f.procs || [] } });
      toast(`Opening ${p.name}`);
    } catch { toast(`Hub couldn't find ${p.name} to open it. Open it from ${{ windows: 'your Start menu or where you saved it', mac: 'your Applications folder', linux: 'your app menu or where you saved it' }[detected] || 'your apps'}.`); }
  }

  // ---- Uninstall ----
  function removeSheet(p) {
    sheet(`<h2>Uninstall ${esc(p.name)}?</h2><p>${esc(p.name)} will be removed from this ${DEVICE_WORD[platform()]}. You can get it again from Hub any time.</p>
      <div class="end"><button class="btn quiet" data-act="close">Cancel</button><button class="btn danger-solid" id="rm">Uninstall</button></div>`);
    $('#rm').onclick = async () => {
      closeSheet();
      const f = FIND.find((x) => x.id === p.id) || { id: p.id };
      try {
        if (window.HubAndroid?.uninstall) { if (f.android) window.HubAndroid.uninstall(f.android); }
        else {
          const r = await invoke('uninstall', { hint: { id: f.id, path: lib[p.id]?.path || '', names: f.names || [], dirs: f.dirs || [], procs: f.procs || [] } });
          if (r.startsWith('portable:')) {
            const exe = r.slice(9);
            toast(`${p.name} is a portable app with no uninstaller. ${exe ? 'Close it, then delete its folder (opening it now).' : 'Close it and delete the folder you put it in.'}`);
            if (exe) T.opener.revealItemInDir(exe).catch(() => {});
            return;
          }
          toast(r === 'done' ? `${p.name} was uninstalled.` : `${p.name}'s uninstaller is open.`);
        }
      } catch (err) { return toast(String(err?.message || err || "Couldn't uninstall it.")); }
      const again = () => scan().then(() => { if (onDevice(p)) return go(route, false); /* still here: it was called off, or isn't done yet */ delete lib[p.id]; saveLib(); if (acct.token) accCall('/hub/library', { method: 'POST', body: { id: p.id, remove: true } }).catch(() => {}); go(route, false); });
      setTimeout(again, 8000); setTimeout(again, 25000);
    };
  }

  // ---- Request for my device ----
  function specs() {
    const plat = platform();
    const s = { Device: PLATFORMS[plat] + (settings.platform !== 'auto' ? ` (detected ${PLATFORMS[detected]})` : '') };
    if (device) {
      if (device.os_name) s.System = device.os_name;
      if (device.os_version) s.Version = device.os_version;
      s.Architecture = device.arch;
      if (device.cpu) s.Processor = device.cpu;
      if (device.cores) s.Cores = String(device.cores);
      if (device.ram_gb) s.Memory = device.ram_gb + ' GB';
    } else s.Browser = navigator.userAgent.slice(0, 160);
    s['Screen'] = `${screen.width} x ${screen.height}`;
    return s;
  }

  function requestSheet(p) {
    const s = specs();
    sheet(`<h2>Request ${esc(p.name)} for your ${DEVICE_WORD[platform()]}</h2>
      <p>This sends the developer which app you want and these details about your ${DEVICE_WORD[platform()]}, nothing else.</p>
      <div class="specs">${Object.entries(s).map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
      <textarea id="note" maxlength="500" placeholder="Anything else? (optional)"></textarea>
      <div class="end"><button class="btn quiet" data-act="close">Cancel</button><button class="btn" id="send">Send request</button></div>`);
    const b = $('#send');
    b.onclick = async () => {
      b.disabled = true;
      try {
        const r = await reach(API + '/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ app: p.id, platform: platform(), specs: s, note: $('#note').value }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'The request didn\'t go through. Try again later.');
        if (b.isConnected) closeSheet(); toast(`Request sent. Thanks, the developer will see you want ${p.name} on ${PLATFORMS[platform()]}.`);
      } catch (err) { b.disabled = false; toast(err.message); }
    };
    setTimeout(() => $('#note')?.focus(), 0);
  }

  // ---- Screenshot viewer: full size, left/right through them ----
  function viewer(p, i, back) {
    const n = p.shots.length; i = (i + n) % n;
    sheet(`<div class="viewer"><img src="${esc(p.shots[i])}" alt=""><div class="end">${n > 1 ? `<button class="btn quiet" id="v-prev">Previous</button><span class="count">${i + 1} / ${n}</span><button class="btn quiet" id="v-next">Next</button>` : ''}<button class="btn" data-act="close">Close</button></div></div>`);
    $('#sheet .box').classList.add('wide');
    if (n > 1) { $('#v-prev').onclick = () => viewer(p, i - 1, true); $('#v-next').onclick = () => viewer(p, i + 1); setTimeout(() => $(back ? '#v-prev' : '#v-next')?.focus(), 0); }
  }

  // ---- Effects: the sky drops to lighter effects when the device struggles (fps guard), or by choice ----
  const applyFx = () => {
    const light = settings.fx === 'light' || (settings.fx !== 'full' && settings.autoLight);
    document.body.classList.toggle('lowfx', light);
    document.body.classList.toggle('calm', settings.fx === 'light');
  };
  (() => {
    let frames = 0, start = 0, slow = 0;
    const tick = (t) => {
      if (settings.fx && settings.fx !== 'auto') { start = 0; return requestAnimationFrame(tick); }
      if (document.hidden) { start = 0; return requestAnimationFrame(tick); }
      if (!start) { start = t; frames = 0; }
      frames++;
      if (t - start >= 3000) {
        const fps = frames * 1000 / (t - start);
        slow = fps < 40 ? slow + 1 : 0; start = t; frames = 0;
        if (slow >= 2 && !settings.autoLight) {
          settings.autoLight = true; save(); applyFx();
          toast(`Hub was running slowly (about ${Math.round(fps)} fps), so it switched to lighter effects. Change it in Settings > Effects.`);
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })();

  // ---- Settings ----
  function settingsSheet() {
    const plat = platform();
    sheet(`<h2>Settings</h2><p>Hub checked this device and picked the downloads that fit it. Change them here if that's wrong.</p>
      <div class="row"><label for="s-plat">Show apps for<small>Detected: ${PLATFORMS[detected]}${device?.os_name ? ' (' + esc(device.os_name) + ')' : ''}</small></label>
        <select id="s-plat"><option value="auto">This device (${PLATFORMS[detected]})</option>${Object.entries(PLATFORMS).map(([k, v]) => `<option value="${k}"${settings.platform === k ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
      <div class="row"><label for="s-fmt">Download type for ${PLATFORMS[plat]}<small>Used when an app offers more than one</small></label>
        <select id="s-fmt">${FORMATS[plat].map((k) => `<option value="${k}"${formatFor(plat) === k ? ' selected' : ''}>${KINDS[k][0]} (${KINDS[k][1]})</option>`).join('')}</select></div>
      <div class="row"><label for="s-fx">Effects<small>${settings.autoLight && (settings.fx || 'auto') === 'auto' ? 'Auto switched to lighter effects because Hub was running slowly' : 'Auto goes lighter if Hub runs slowly'}</small></label>
        <select id="s-fx">${[['auto', 'Auto'], ['full', 'Full'], ['light', 'Light']].map(([k, v]) => `<option value="${k}"${(settings.fx || 'auto') === k ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
      ${window.HubAndroid || !T ? '' : `<div class="row"><label for="s-auto">Update apps automatically<small>Hub checks every few hours and updates apps in the background. An app that's open waits until you close it.</small></label>
        <select id="s-auto">${[['off', 'Off'], ['on', 'On']].map(([k, v]) => `<option value="${k}"${(settings.autoUpdate ? 'on' : 'off') === k ? ' selected' : ''}>${v}</option>`).join('')}</select></div>`}
      <div class="row"><label>Zenith Hub<small>Version ${esc(window.__HUB_VERSION || '0.1.0')}</small></label></div>
      <div class="end"><button class="btn" data-act="close">Done</button></div>`);
    $('#s-plat').onchange = (e) => { settings.platform = e.target.value; save(); settingsSheet(); go(route, false); };
    $('#s-fx').onchange = (e) => { settings.fx = e.target.value; if (settings.fx !== 'auto') settings.autoLight = false; save(); applyFx(); settingsSheet(); };
    if ($('#s-auto')) $('#s-auto').onchange = (e) => { settings.autoUpdate = e.target.value === 'on'; save(); if (settings.autoUpdate) autoUpdate(); };
    $('#s-fmt').onchange = (e) => { settings.formats[platform()] = e.target.value; save(); go(route, false); };
  }

  function firstRun() {
    const plat = platform(), fmt = formatFor(plat);
    sheet(`<h2>Set up for your ${DEVICE_WORD[plat]}</h2>
      <p>Hub checked this device: it's <b>${PLATFORMS[plat]}</b>${device?.os_name ? ' (' + esc(device.os_name) + ')' : ''}, so downloads will be <b>${KINDS[fmt][0]} (${KINDS[fmt][1]})</b>.</p>
      <p>If that's not right, or you'd rather get a different type, change it any time under You, Settings.</p>
      <div class="end"><button class="btn quiet" id="fr-set">Open Settings</button><button class="btn" data-act="close">Looks right</button></div>`);
    $('#fr-set').onclick = () => settingsSheet();
    settings.firstRunDone = true; save();
  }

  // ---- Sheets and toasts ----
  let lastFocus = null;
  // Only a page that has a scrollbar keeps room for it behind a box: a short page would move aside
  const barRoom = () => { const h = document.documentElement; h.classList.toggle('bar-on', h.scrollHeight > h.clientHeight); };
  function sheet(html) {
    const el = $('#sheet');
    if (el.hidden) { lastFocus = document.activeElement; barRoom(); }
    el.innerHTML = `<div class="box" role="dialog" aria-modal="true">${html}</div>`; el.hidden = false;
    fancySelects(el);
    setTimeout(() => el.querySelector('.ddbtn, textarea, .btn:not([disabled])')?.focus(), 0);
  }
  // Hub-styled dropdowns: the real <select> stays (hidden) so the code reading it doesn't change
  function fancySelects(root) {
    root.querySelectorAll('select').forEach((sel) => {
      const wrap = document.createElement('div'); wrap.className = 'dd';
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'ddbtn';
      const list = document.createElement('div'); list.className = 'ddlist'; list.hidden = true; list.setAttribute('role', 'listbox');
      const label = () => { btn.innerHTML = `<span>${esc(sel.options[sel.selectedIndex]?.text || '')}</span><svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>`; };
      const away = (e) => { if (!wrap.contains(e.target)) close(); }; // listens only while open, so a closed box leaves nothing behind
      const close = () => { list.hidden = true; wrap.classList.remove('open'); document.removeEventListener('click', away); };
      const openList = () => {
        list.innerHTML = [...sel.options].map((o, i) => `<button type="button" role="option" class="ddopt${i === sel.selectedIndex ? ' on' : ''}" data-i="${i}">${esc(o.text)}</button>`).join('');
        document.addEventListener('click', away); list.hidden = false; wrap.classList.add('open'); list.scrollIntoView({ block: 'nearest' }); list.querySelector('.on')?.focus();
      };
      btn.onclick = (e) => { e.stopPropagation(); list.hidden ? openList() : close(); };
      list.onclick = (e) => { const o = e.target.closest('.ddopt'); if (!o) return; e.stopPropagation(); sel.selectedIndex = +o.dataset.i; label(); close(); btn.focus(); sel.dispatchEvent(new Event('change', { bubbles: true })); };
      list.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); btn.focus(); } };
      if (sel.id) btn.id = sel.id + '-btn';
      sel.hidden = true; sel.parentNode.insertBefore(wrap, sel); wrap.append(btn, list, sel); label();
    });
  }
  function closeSheet() { $('#sheet').hidden = true; $('#sheet').innerHTML = ''; lastFocus?.focus?.(); }
  $('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet' && e.detail < 2) closeSheet(); }); // the second press of a double click lands here
  let tt;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => (t.hidden = true), 4200); }

  // ---- Clicks ----
  document.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]');
    if (act) {
      e.stopPropagation();
      const p = catalog?.products.find((x) => x.id === act.dataset.id) || (act.dataset.id === 'zenithhub' ? selfP : null);
      switch (act.dataset.act) {
        case 'scroll': { const s = act.parentElement.querySelector('.carousel'); const slide = s.querySelector('.slide'); s.scrollBy({ left: +act.dataset.dir * ((slide?.offsetWidth || s.clientWidth * .8) + 14), behavior: 'smooth' }); return; }
        case 'hero': return heroTo(+act.dataset.i);
        case 'uninstall': return p && removeSheet(p);
        case 'launch': return p && openApp(p);
        case 'home': return go('home');
        case 'back': if (e.detail > 1) return; /* a double click goes back once */ return history.length > 1 ? history.back() : go('home');
        case 'cat': cat = act.dataset.cat; return home();
        case 'more': cat = ''; return go('search');
        case 'signin': return gate(false);
        case 'skip': return closeGate();
        case 'signout': signOut(); toast('Signed out.'); return you();
        case 'settings': return settingsSheet();
        case 'portal': return open('https://account.zenithapp.dev');
        case 'newacct': return open('https://account.zenithapp.dev/#signup');
        case 'expand': { const el = document.getElementById(act.dataset.t); el?.classList.toggle('open'); act.textContent = el?.classList.contains('open') ? 'Less' : 'More'; return; }
        case 'close': return closeSheet();
        case 'get': return p && get(p, pick(p));
        case 'updall': return updateAll();
        case 'file': return p && get(p, p.downloads[+act.dataset.i]);
        case 'web': return p?.web && open(p.web);
        case 'request': return p && requestSheet(p);
        case 'shot': return p && viewer(p, +act.dataset.i);
      }
    }
    const card = e.target.closest('[data-open]');
    if (card) go('app:' + card.dataset.open);
  });
  $('#home').onclick = () => { cat = ''; go('home'); };
  // Our own title bar on desktop (the window has no system frame): drag the top bar, double-click to maximize
  if (T?.window && !window.HubAndroid && !/Android/i.test(navigator.userAgent)) {
    const w = T.window.getCurrentWindow();
    $('#winbtns').hidden = false; document.body.classList.add('framed');
    document.querySelectorAll('[data-win]').forEach((b) => (b.onclick = () => ({ min: () => w.minimize(), max: () => w.toggleMaximize(), close: () => w.close() })[b.dataset.win]()));
  }
  $('#me').onclick = () => (acct.token ? go('you') : gate(false));
  document.querySelectorAll('#tabs [data-tab]').forEach((b) => (b.onclick = () => { if (b.dataset.tab === 'home') cat = ''; go(b.dataset.tab); }));
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches?.('.lrow[data-open]')) e.target.click(); });

  // ---- Remote / arrow-key navigation (TVs, keyboards): move focus to the nearest item in that direction ----
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack') {
      if (!$('#sheet').hidden) { e.preventDefault(); return closeSheet(); }
      if (!$('#gate').hidden) { e.preventDefault(); return closeGate(); }
      if (route !== 'home') { e.preventDefault(); return history.back(); }
    }
    const over = !$('#sheet').hidden ? $('#sheet') : !$('#gate').hidden ? $('#gate') : null;
    if (e.key === 'Tab' && over) { // stays inside what is open
      const l = [...over.querySelectorAll('button:not([disabled]), input, textarea')].filter((x) => x.offsetParent), i = l.indexOf(document.activeElement);
      if (l.length) { e.preventDefault(); l[(i + (e.shiftKey ? (i < 0 ? 0 : -1) : 1) + l.length) % l.length].focus(); } return;
    }
    const dir = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
    if (!dir || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) && dir[0]) return;
    const scope = over || document;
    const items = [...scope.querySelectorAll('button:not([disabled]), input, select, textarea')].filter((el) => el.offsetParent);
    const cur = document.activeElement;
    if (!items.includes(cur)) { items[0]?.focus(); e.preventDefault(); return; }
    const a = cur.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    let best = null, bestScore = Infinity;
    for (const el of items) {
      if (el === cur || cur.contains(el) || el.contains(cur)) continue;
      const b = el.getBoundingClientRect(), dx = b.left + b.width / 2 - ax, dy = b.top + b.height / 2 - ay;
      const along = dx * dir[0] + dy * dir[1];
      if (along <= 4) continue;
      const across = Math.abs(dx * dir[1] + dy * dir[0]);
      const score = along + across * 2.5;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) { e.preventDefault(); best.focus(); best.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  });

  // ---- Background updates: on start and every 4 hours, only apps that aren't open ----
  async function autoUpdate() {
    if (!settings.autoUpdate || !T || window.HubAndroid || updating || busy.size) return;
    await load(); await scan();
    const list = [];
    for (const p of updates()) {
      const f = FIND.find((x) => x.id === p.id) || { id: p.id };
      let open = true; try { open = await invoke('running', { hint: { id: f.id, path: '', names: f.names || [], dirs: f.dirs || [], procs: f.procs || [] } }); } catch {}
      if (!open) list.push(p);
    }
    const done = await updateAll(list, true);
    if (done?.length) { toast(`Updated ${done.join(', ')} in the background.`); go(route, false); } else badge();
  }
  setInterval(autoUpdate, 4 * 3600e3);

  // ---- Start ----
  (async () => {
    applyFx();
    try { window.__HUB_VERSION = await T?.app?.getVersion(); } catch {}
    await detect();
    avatar();
    await Promise.all([load(), syncLibrary(), scan()]);
    go('home', false);
    history.replaceState({ r: 'home' }, '');
    setTimeout(autoUpdate, 20000);
    if (!acct.token && !settings.gateSeen) gate(true);
    else if (!settings.firstRunDone) firstRun();
    try { window.__HUB_VERSION = await T?.app.getVersion(); } catch {}
  })();
})();
