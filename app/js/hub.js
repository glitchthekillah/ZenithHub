// Zenith Hub: a store for every Zenith app. The catalog comes from accounts.glitchthekillah.com/v1/hub/catalog
// (built from the latest GitHub releases), so new apps and versions show up without updating Hub.
(() => {
  'use strict';
  const API = 'https://accounts.glitchthekillah.com/v1/hub';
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
  }

  // ---- Views ----
  const view = $('#view');
  // The app's real logo when the catalog has one, else its colour ball
  const ball = (p, cls = '') => p.icon ? `<img class="appicon ${cls}" src="${esc(p.icon)}" alt="" loading="lazy" draggable="false">`
    : `<span class="ball ${cls}" style="--a:${p.color[0]};--b:${p.color[1]};--c:${p.color[2]}"></span>`;
  const tint = (p) => `--a:${p.color[0]};--b:${p.color[1]};--c:${p.color[2]}`;

  function chip() {
    const p = platform();
    $('#devchip').innerHTML = `For <b>${PLATFORMS[p]}</b>${settings.platform === 'auto' ? '' : ' (set)'}`;
  }

  function card(p, slim) {
    const ok = available(p), d = pick(p);
    const sub = p.comingSoon ? 'In development' : ok ? `${p.category}${p.version ? ' · v' + esc(p.version) : ''}` : `Not on ${PLATFORMS[platform()]} yet`;
    const btn = p.comingSoon ? '' : ok ? `<span class="btn small" data-act="get" data-id="${p.id}">${d ? 'Get' : 'Open'}</span>` : `<span class="btn small quiet" data-act="request" data-id="${p.id}">Request</span>`;
    const pic = p.shots?.[0] ? `<img src="${esc(p.shots[0])}" alt="" loading="lazy" draggable="false">` : `<span class="nopic">${ball(p, 'big')}</span>`;
    return `<button class="card${ok ? '' : ' off'}${slim ? ' slim' : ''}" data-open="${p.id}" style="${tint(p)}">${slim ? '' : `<span class="pic">${pic}</span>`}<span class="row">${ball(p)}<span class="meta"><span class="name">${esc(p.name)}</span><span class="sub">${sub}</span></span>${btn}</span></button>`;
  }

  function home() {
    if (!catalog) { view.innerHTML = `<div class="empty">Couldn't load the Zenith apps. Check your connection and open Hub again.</div>`; return; }
    const q = query.trim().toLowerCase();
    const all = catalog.products.filter((p) => !q || `${p.name} ${p.tagline} ${p.category}`.toLowerCase().includes(q));
    const yes = all.filter(available), dev = all.filter((p) => p.comingSoon), no = all.filter((p) => !available(p) && !p.comingSoon);
    const hero = !q && (yes.find((p) => p.featured) || yes[0]);
    const word = DEVICE_WORD[platform()];
    view.innerHTML = `
      ${hero ? `<section class="hero" style="${tint(hero)}">${hero.shots?.[0] ? `<img class="heropic" src="${esc(hero.shots[0])}" alt="" draggable="false">` : ''}${ball(hero)}<div>
        <span class="tag">Featured</span><h1>${esc(hero.name)}</h1><p>${esc(hero.tagline)}</p>
        <div class="actions"><button class="btn" data-act="get" data-id="${hero.id}">${pick(hero) ? 'Install' : 'Open'}</button><button class="btn quiet" data-open="${hero.id}">Details</button></div></div></section>` : ''}
      ${yes.length ? `<h2>For your ${word} <small>${PLATFORMS[platform()]}</small></h2><div class="grid">${yes.map(card).join('')}</div>` : ''}
      ${no.length ? `<h2>Not on ${PLATFORMS[platform()]} yet <small>Ask for your ${word} and it goes straight to the developer</small></h2><div class="grid slimgrid">${no.map((p) => card(p, true)).join('')}</div>` : ''}
      ${dev.length ? `<h2>In development <small>Not out yet</small></h2><div class="grid slimgrid">${dev.map((p) => card(p, true)).join('')}</div>` : ''}
      ${!all.length ? `<div class="empty">No Zenith app matches "${esc(query)}".</div>` : ''}`;
  }

  function detail(id) {
    const p = catalog?.products.find((x) => x.id === id);
    if (!p) return home();
    const plat = platform(), d = pick(p), ok = available(p);
    const mine = (p.downloads || []).filter((x) => x.platform === plat);
    const plats = Object.keys(PLATFORMS).filter((k) => (p.downloads || []).some((x) => x.platform === k) || p.web);
    view.innerHTML = `
      <button class="back" data-act="home"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>All apps</button>
      <div class="head">${ball(p)}<div><h1>${esc(p.name)}</h1><div class="by">glitch</div><div class="actions">
        ${p.comingSoon ? '<button class="btn" disabled>In development</button>'
          : ok ? `<button class="btn" data-act="get" data-id="${p.id}">${d ? `Install${d.label ? ' ' + esc(d.label) : ''}` : 'Open website'}</button>${d && p.web ? `<button class="btn quiet" data-act="web" data-id="${p.id}">Open website</button>` : ''}`
          : `<button class="btn quiet" data-act="request" data-id="${p.id}">Request for my ${DEVICE_WORD[plat]}</button>`}
      </div></div></div>
      <div class="stats">${p.version ? `<div><b>v${esc(p.version)}</b>Version</div>` : ''}${d?.size ? `<div><b>${esc(d.size)}</b>Download</div>` : ''}${d ? `<div><b>${esc(KINDS[d.kind]?.[1] || d.kind)}</b>${esc(KINDS[d.kind]?.[0] || '')}</div>` : ''}<div><b>${esc(p.category)}</b>Category</div></div>
      ${p.shots?.length ? `<div class="shots">${p.shots.map((u, i) => `<button class="shot" data-act="shot" data-id="${p.id}" data-i="${i}"><img src="${esc(u)}" alt="${esc(p.name)} screenshot ${i + 1}" loading="lazy" draggable="false"></button>`).join('')}</div>` : ''}
      <div class="section"><h3>About</h3><p>${esc(p.about)}</p></div>
      ${p.notes ? `<div class="section"><h3>What's new${p.version ? ' in ' + esc(p.version) : ''}</h3><div class="notes">${esc(p.notes.replace(/^#.*\n+/, ''))}</div></div>` : ''}
      ${mine.length > 1 ? `<div class="section"><h3>Other downloads for ${PLATFORMS[plat]}</h3><div class="files">${mine.map((x, i) => `<div class="file"><span class="what">${esc(KINDS[x.kind]?.[0] || x.kind)}${x.label ? ' · ' + esc(x.label) : ''}<small>${esc(x.name)}${x.size ? ' · ' + esc(x.size) : ''}</small></span><button class="btn small quiet" data-act="file" data-id="${p.id}" data-i="${(p.downloads || []).indexOf(x)}">Download</button></div>`).join('')}</div></div>` : ''}
      ${plats.length ? `<div class="section"><h3>Available on</h3><div class="plats">${plats.map((k) => `<span class="plat${k === plat ? ' on' : ''}">${PLATFORMS[k]}</span>`).join('')}</div></div>` : ''}`;
  }

  let route = 'home';
  function go(r, push = true) {
    route = r;
    if (push) history.pushState({ r }, '');
    r === 'home' ? home() : detail(r.slice(4));
    chip();
    view.scrollTop = 0; window.scrollTo(0, 0);
    if (document.body.classList.contains('tv')) setTimeout(() => $('#view .btn, #view .card, #view .back')?.focus(), 0);
  }
  addEventListener('popstate', (e) => go(e.state?.r || 'home', false));

  // ---- Getting an app ----
  const busy = new Set();
  async function get(p, d) {
    if (!d) { if (p.web) open(p.web); return; }
    if (busy.has(p.id)) return;
    if (!T) { open(d.url); return; }
    const android = !!window.HubAndroid;
    // Hub on Android can only install an APK (a different device type's file goes to the browser)
    if (android && d.kind !== 'apk') { open(d.url); return; }
    busy.add(p.id);
    const buttons = () => document.querySelectorAll(`[data-act="get"][data-id="${p.id}"], [data-act="file"][data-id="${p.id}"]`);
    buttons().forEach((b) => { b.disabled = true; b.dataset.label = b.textContent; b.innerHTML = 'Downloading<i class="bar" style="width:0"></i>'; });
    const off = await T.event.listen('dl', (e) => {
      if (e.payload.id !== p.id || !e.payload.total) return;
      const pct = Math.round(e.payload.got / e.payload.total * 100);
      buttons().forEach((b) => { b.firstChild.textContent = `Downloading ${pct}%`; const bar = b.querySelector('.bar'); if (bar) bar.style.width = pct + '%'; });
    });
    try {
      const path = await invoke('download', { id: p.id, url: d.url, name: d.name });
      if (android) {
        // Android asks the user to confirm the install
        const r = window.HubAndroid.install(path);
        if (r === 'permission') toast(`Allow Zenith Hub to install apps (Android just opened that setting), then press Get again.`);
        else if (r !== 'ok') toast(`Couldn't open the installer for ${p.name}.`);
      } else {
        toast(`${p.name} downloaded. Opening the installer.`);
        try { await T.opener.openPath(path); } catch { await T.opener.revealItemInDir(path).catch(() => {}); toast(`${p.name} is in your Downloads folder.`); }
      }
    } catch (err) {
      toast(String(err?.message || err || 'The download failed.'));
    } finally {
      off(); busy.delete(p.id);
      buttons().forEach((b) => { b.disabled = false; b.textContent = b.dataset.label || 'Get'; });
    }
  }
  const open = (url) => T ? T.opener.openUrl(url).catch(() => toast("Couldn't open the link.")) : window.open(url, '_blank');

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
    $('#send').onclick = async () => {
      $('#send').disabled = true;
      try {
        const r = await fetch(API + '/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ app: p.id, platform: platform(), specs: s, note: $('#note').value }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'The request didn\'t go through. Try again later.');
        closeSheet(); toast(`Request sent. Thanks, the developer will see you want ${p.name} on ${PLATFORMS[platform()]}.`);
      } catch (err) { $('#send').disabled = false; toast(err.message); }
    };
    setTimeout(() => $('#note')?.focus(), 0);
  }

  // ---- Screenshot viewer: full size, left/right through them ----
  function viewer(p, i) {
    const n = p.shots.length; i = (i + n) % n;
    sheet(`<div class="viewer"><img src="${esc(p.shots[i])}" alt=""><div class="end">${n > 1 ? `<button class="btn quiet" id="v-prev">Previous</button><span class="count">${i + 1} / ${n}</span><button class="btn quiet" id="v-next">Next</button>` : ''}<button class="btn" data-act="close">Close</button></div></div>`);
    $('#sheet .box').classList.add('wide');
    if (n > 1) { $('#v-prev').onclick = () => viewer(p, i - 1); $('#v-next').onclick = () => viewer(p, i + 1); }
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
      <div class="row"><label>Zenith Hub<small>Version ${esc(window.__HUB_VERSION || '0.1.0')}</small></label></div>
      <div class="end"><button class="btn" data-act="close">Done</button></div>`);
    $('#s-plat').onchange = (e) => { settings.platform = e.target.value; save(); settingsSheet(); go(route, false); };
    $('#s-fx').onchange = (e) => { settings.fx = e.target.value; if (settings.fx !== 'auto') settings.autoLight = false; save(); applyFx(); settingsSheet(); };
    $('#s-fmt').onchange = (e) => { settings.formats[platform()] = e.target.value; save(); go(route, false); };
  }

  function firstRun() {
    const plat = platform(), fmt = formatFor(plat);
    sheet(`<h2>Set up for your ${DEVICE_WORD[plat]}</h2>
      <p>Hub checked this device: it's <b>${PLATFORMS[plat]}</b>${device?.os_name ? ' (' + esc(device.os_name) + ')' : ''}, so downloads will be <b>${KINDS[fmt][0]} (${KINDS[fmt][1]})</b>.</p>
      <p>If that's not right, or you'd rather get a different type, change it any time in Settings (the gear at the top right).</p>
      <div class="end"><button class="btn quiet" id="fr-set">Open Settings</button><button class="btn" data-act="close">Looks right</button></div>`);
    $('#fr-set').onclick = () => settingsSheet();
    settings.firstRunDone = true; save();
  }

  // ---- Sheets and toasts ----
  let lastFocus = null;
  function sheet(html) {
    const el = $('#sheet');
    if (el.hidden) lastFocus = document.activeElement;
    el.innerHTML = `<div class="box" role="dialog" aria-modal="true">${html}</div>`; el.hidden = false;
    setTimeout(() => el.querySelector('select, textarea, .btn:not([disabled])')?.focus(), 0);
  }
  function closeSheet() { $('#sheet').hidden = true; $('#sheet').innerHTML = ''; lastFocus?.focus?.(); }
  $('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSheet(); });
  let tt;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => (t.hidden = true), 4200); }

  // ---- Clicks ----
  document.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]');
    if (act) {
      e.stopPropagation();
      const p = catalog?.products.find((x) => x.id === act.dataset.id);
      switch (act.dataset.act) {
        case 'home': return go('home');
        case 'close': return closeSheet();
        case 'get': return p && get(p, pick(p));
        case 'file': return p && get(p, p.downloads[+act.dataset.i]);
        case 'web': return p?.web && open(p.web);
        case 'request': return p && requestSheet(p);
        case 'shot': return p && viewer(p, +act.dataset.i);
      }
    }
    const card = e.target.closest('[data-open]');
    if (card) go('app:' + card.dataset.open);
  });
  $('#home').onclick = () => { query = ''; $('#q').value = ''; go('home'); };
  $('#gear').onclick = settingsSheet;
  $('#devchip').onclick = settingsSheet;
  $('#q').addEventListener('input', (e) => { query = e.target.value; if (route !== 'home') go('home'); else home(); });

  // ---- Remote / arrow-key navigation (TVs, keyboards): move focus to the nearest item in that direction ----
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack') {
      if (!$('#sheet').hidden) { e.preventDefault(); return closeSheet(); }
      if (route !== 'home') { e.preventDefault(); return history.back(); }
    }
    const dir = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
    if (!dir || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) && dir[0]) return;
    const scope = $('#sheet').hidden ? document : $('#sheet');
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

  // ---- Start ----
  (async () => {
    applyFx();
    await detect();
    chip();
    await load();
    go('home', false);
    history.replaceState({ r: 'home' }, '');
    if (!settings.firstRunDone) firstRun();
    try { window.__HUB_VERSION = await T?.app.getVersion(); } catch {}
  })();
})();
