const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// The token arrives in the link's # part, which browsers never send to a server
if (location.hash.length > 1) { sessionStorage.setItem('token', location.hash.slice(1)); history.replaceState(null, '', location.pathname); }
async function api(path, body) {
  const response = await fetch(path, {method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: {'X-Token': sessionStorage.getItem('token') || ''}});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || response.statusText);
  return data;
}
let toastTimer;
function toast(text) {
  $('toast').textContent = text; $('toast').style.display = 'block';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').style.display = 'none', 5000);
}

const NAMES = {watch: 'Marketplace watch', poster: 'Poster', wizard: 'Guided menu', group: 'Group harvest', comments: 'Comments', single: 'Single post', rehearsal: 'Practice'};
// which place each script lives in, and what each place needs from the station check
const HOME_OF = {watch: 'watch', group: 'group', comments: 'comments', single: 'single', wizard: 'ground', poster: 'ground', rehearsal: 'ground'};
const NEEDS = {watch: [0, 1, 2], group: [3, 4], comments: [3, 4], single: [3, 4], ground: [3]};
const BADGE = {live: ['Live', '#b4233b'], account: ['Account', '#9a5b00'], read: ['Read only', '#157f57']};
const PROJECTS = {market: 'Marketplace scraper', group: 'Group scraper'};

let state = null, place = 'home', opened = null;
const options = {group_url: '', post_url: '', download: true, visible: true, pause: 3};
const tabs = new Map();
let current = null, shownTabs = '';

const when = s => new Date(s * 1000).toLocaleString([], {month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'});
function age(s) {
  const m = Math.max(0, Math.round((Date.now() / 1000 - s) / 60));
  return m < 60 ? `${m} min old` : m < 2880 ? `${Math.round(m / 60)} hours old` : `${Math.round(m / 1440)} days old`;
}
const outcome = r => r.stopped ? 'stopped' : r.code === 0 ? 'finished' : `failed (${r.code})`;
const badge = kind => `<span class="badge" style="color:${BADGE[kind][1]}">${BADGE[kind][0]}</span>`;
const log = names => `<ul class="list">${state.history.filter(r => !names || names.includes(r.script)).slice(0, 5).map(r =>
  `<li><span>${esc(NAMES[r.script] || r.script)} · ${when(r.started)}</span><span class="${r.code === 0 ? 'ok' : 'no'}">${outcome(r)}</span></li>`).join('') || '<li><span>Nothing has run yet.</span></li>'}</ul>`;

const missing = list => (list || []).filter(i => !state.checks[i][1]).map(i => state.checks[i][0]);
function action(name, label) {
  const s = state.scripts[name];
  const lacking = missing({watch: [0, 1, 2], wizard: [3], group: [3, 4], comments: [3, 4], single: [3, 4]}[name]);
  return `<p>${badge(s.safety)}</p><p class="note">${esc(s.note)}</p>
    ${s.safety === 'live' ? `<p class="note warn">Type LIVE to unlock</p><input class="arm" data-arm="${name}" autocomplete="off" aria-label="Type LIVE to unlock ${esc(label)}">` : ''}
    <button class="go" data-run="${name}" ${s.safety === 'live' ? 'disabled' : ''}>${esc(label)}</button>
    ${lacking.length ? `<p class="note warn">Will fail until you add: ${esc(lacking.join(', '))}</p>` : ''}`;
}
const field = (name, label, type, hint) => `<div class="field"><label for="${name}">${label}</label><input id="${name}" type="${type}" data-option="${name}" placeholder="${hint}" value="${esc(options[name])}"></div>`;
const toggle = (name, label) => `<label class="switch"><input type="checkbox" data-option="${name}" ${options[name] ? 'checked' : ''}>${label}</label>`;
const setting = name => state.settings.market.find(s => s.name === name).value;

function overview() {
  const f = state.figures, days = Object.entries(f.days).sort().slice(-12), most = Math.max(1, ...days.map(d => d[1]));
  return `<h2>Posts saved by day</h2>${days.length ? `<div class="chart">${days.map(([d, n]) => `<div title="${esc(d)}: ${n}">${n}<i style="height:${n / most * 80}px"></i>${esc(d.slice(5))}</div>`).join('')}</div>`
      : '<div class="empty">Fills in after the first group harvest.</div>'}
    <h2>Station check</h2><ul class="list">${state.checks.map(([name, ok]) => `<li><span>${name}</span><span class="${ok ? 'ok' : 'no'}">${ok ? 'Ready' : 'Missing'}</span></li>`).join('')}</ul>
    <h2>Last runs</h2>${log()}
    <p class="note">${f.seen_at ? `Listing data is ${age(f.seen_at)}.` : 'No listing data.'} ${f.scraped_at ? `Post data is ${age(f.scraped_at)}.` : 'No posts saved yet.'}</p>`;
}
const PAGES = {
  home: ['Watchtower', 'Click any place in the town to fly there.', overview],
  watch: ['Car Lot', 'Watches your car search and sends new listings to Telegram.', () => `<h2>Search it watches</h2><p style="word-break:break-all">${esc(setting('MARKETPLACE_URL') || 'No link yet. Add it in the Vault.')}</p>
    <p class="note">The newest listings are checked every 5 to 15 minutes.</p><h2>Start the watch</h2>${action('watch', 'Start watching')}<h2>Last runs</h2>${log(['watch'])}`],
  group: ['Town Square', 'Collects every post, image and video from a group.', () => `<h2>Which group</h2>${field('group_url', 'Group link', 'url', 'https://www.facebook.com/groups/…')}
    ${toggle('download', 'Download images and videos')}${toggle('visible', 'Show the browser')}${field('pause', 'Seconds between scrolls', 'number', '3')}${action('group', 'Harvest the group')}<h2>Last runs</h2>${log(['group'])}`],
  comments: ['Chatter House', 'Pulls all comments and replies from one post.', () => `<h2>Which post</h2>${field('post_url', 'Post link', 'url', 'https://www.facebook.com/…')}${action('comments', 'Collect comments')}<h2>Last runs</h2>${log(['comments'])}`],
  single: ['Billboard', 'Saves one post with its media.', () => `<h2>Which post</h2>${field('post_url', 'Post link', 'url', 'https://www.facebook.com/…')}${action('single', 'Grab the post')}<h2>Last runs</h2>${log(['single'])}`],
  ground: ['Gatehouse', 'Log in once, draw the poster, or practise safely.', () => `<h2>Guided menu · log in here first</h2>${action('wizard', 'Open the menu')}
    <h2>Poster</h2>${action('poster', 'Draw the poster')}<h2>Practice run</h2>${action('rehearsal', 'Practise')}`],
  files: ['The Vault', 'Settings and data. Every save keeps a backup, and saved passwords are never shown again.', () => `<div class="cols">${Object.keys(PROJECTS).map(project =>
    `<form data-project="${project}"><h2>${PROJECTS[project]}</h2>${state.settings[project].map(s => s.type === 'bool'
      ? `<label class="switch"><input type="checkbox" name="${s.name}" ${s.value ? 'checked' : ''}>${s.name}</label>`
      : `<div class="field"><label for="${project}-${s.name}">${s.name}</label><input id="${project}-${s.name}" name="${s.name}" type="${s.secret ? 'password' : 'text'}" autocomplete="new-password" value="${esc(s.value)}" placeholder="${s.secret && s.set ? 'Saved. Leave blank to keep it.' : ''}"></div>`).join('')}
      <button class="go" style="font-size:15px;padding:10px">Save</button></form>`).join('')}</div>
    <h2>Data files</h2>${state.files.map(n => `<button class="plain" data-file="${esc(n)}">${esc(n)}</button>`).join('') || '<p class="note">No data files yet.</p>'}<div id="editor"></div>`]
};

function hud() {
  const f = state.figures, real = state.history.filter(r => r.script !== 'rehearsal');
  $('stats').innerHTML = [[f.seen, 'listings seen'], [f.posts, 'posts'], [f.comments, 'comments'], [f.media, 'media files'], [real.reduce((s, r) => s + (r.sent || 0), 0), 'alerts sent']]
    .map(([v, l]) => `<span class="stat"><b>${v}</b>${l}</span>`).join('');
  const news = [...f.recent.map(p => [p.author, p.text]), ...real.slice(0, 6).map(r => [when(r.started), `${NAMES[r.script]} ${outcome(r)}`])];
  const tape = news.map(([a, b]) => `<span><b>${esc(a)}</b>${esc(b)}</span>`).join('');
  $('news').innerHTML = news.length ? `<div>${tape}${tape}</div>` : '';
}
function town() {
  const ready = Object.fromEntries(Object.entries(NEEDS).map(([id, list]) => [id, !missing(list).length]));
  const running = {};
  tabs.forEach(t => { if (!t.done) running[HOME_OF[t.script]] = true; });
  World.state(ready, running);
}
const panelWidth = () => $('panel').classList.contains('off') ? 0 : $('panel').offsetWidth + 18;
function show(id, open = true) {
  const keep = id === place ? $('panel').scrollTop : 0;  // a finished run redraws the page you are on
  place = id;
  const [title, intro, body] = PAGES[id], panel = $('panel');
  panel.style.setProperty('--c', World.places[id][3]);
  panel.classList.toggle('wide', id === 'files');
  panel.classList.toggle('off', !open);
  panel.innerHTML = `<div class="head"><button class="close" aria-label="Close panel">×</button><h1>${title}</h1><p>${intro}</p></div><div class="body">${body()}</div>`;
  panel.scrollTop = keep;
  World.fly(id, id === 'files' ? 0 : panelWidth());
}

async function openFile(name) {
  opened = await api('/api/file?name=' + encodeURIComponent(name));
  $('editor').innerHTML = (opened.rows
    ? `<div class="tableWrap"><table>${opened.rows.map((row, i) => `<tr>${row.map(c => i ? `<td contenteditable="plaintext-only">${esc(c)}</td>` : `<th>${esc(c)}</th>`).join('')}</tr>`).join('')}</table></div>`
    : `<textarea id="text" rows="10" aria-label="${esc(name)}">${esc(opened.text)}</textarea>`) + `<button class="plain" data-save>Save ${esc(name)}</button>`;
  $('editor').scrollIntoView({block: 'nearest'});
}
const csvText = () => [...document.querySelectorAll('#editor tr')].map(tr => [...tr.children].map(c => /[",\r\n]/.test(c.textContent) ? `"${c.textContent.replace(/"/g, '""')}"` : c.textContent).join(',')).join('\r\n') + '\r\n';

/* Console drawer, one tab per run */
function drawer(open) {
  $('term').classList.toggle('open', open);
  $('termToggle').textContent = open ? '▼ Console' : '▲ Console';
}
function drawConsole() {
  const tab = tabs.get(current), out = $('output');
  const bar = [...tabs].map(([id, t]) => `<button data-tab="${id}" class="${id === current ? 'on' : ''}">${t.done ? (t.code === 0 ? '✓' : '✕') : '●'} ${esc(NAMES[t.script])}</button>`).join('');
  if (bar !== shownTabs) $('tabs').innerHTML = shownTabs = bar;  // rebuilding on every line of output would swallow clicks
  if (tab) {
    const atEnd = out.scrollHeight - out.scrollTop - out.clientHeight < 40;
    out.textContent = tab.text + (tab.done ? `\n— ${outcome(tab)} —` : '');
    if (atEnd) out.scrollTop = out.scrollHeight;
  }
  $('stop').disabled = !tab || tab.done;
  town();
}
const addTab = (id, script) => tabs.has(id) || tabs.set(id, {script, text: '', next: 0, code: null, stopped: false, done: false});
async function poll() {
  let finished = false;
  for (const [id, tab] of tabs) {
    if (tab.done) continue;
    try {
      const r = await api(`/api/run/${id}?from=${tab.next}`);
      tab.text += r.text; tab.next = r.next; tab.stopped = r.stopped;
      if (r.code !== null) { tab.code = r.code; tab.done = true; finished = true; }
      if (id === current && (r.text || tab.done)) drawConsole();
    } catch (error) { tab.done = true; tab.code = -1; drawConsole(); toast(error.message); }
  }
  if (finished) {
    state = await api('/api/status'); hud(); drawConsole();
    if (place !== 'files') show(place, !$('panel').classList.contains('off'));
  }
  setTimeout(() => poll().catch(e => (toast(e.message), setTimeout(poll, 3000))), 400);
}
async function launch(script) {
  const arm = document.querySelector(`[data-arm="${script}"]`);
  const {id} = await api('/api/run', {script, options, confirm: arm?.value || ''});
  if (arm) { arm.value = ''; document.querySelector(`[data-run="${script}"]`).disabled = true; }
  addTab(id, script); current = id; drawer(true); drawConsole();
  $('answer').focus();
}
const answer = text => current && api(`/api/run/${current}/input`, {text}).catch(e => toast(e.message));

document.addEventListener('click', e => {
  const hit = s => e.target.closest(s), report = p => p.catch(error => toast(error.message));
  if (hit('[data-go]')) { drawer(false); show(hit('[data-go]').dataset.go); }
  else if (hit('.close')) { $('panel').classList.add('off'); place = 'home'; World.fly('home', 0); }
  else if (hit('[data-run]')) report(launch(hit('[data-run]').dataset.run));
  else if (hit('[data-tab]')) { current = hit('[data-tab]').dataset.tab; drawer(true); drawConsole(); }
  else if (hit('[data-key]')) answer(hit('[data-key]').dataset.key);
  else if (hit('[data-file]')) report(openFile(hit('[data-file]').dataset.file));
  else if (hit('[data-save]')) report(api('/api/file', {name: opened.name, text: opened.rows ? csvText() : $('text').value}).then(() => toast('Saved. The old version is in the backups folder.')));
  else if (hit('#stop')) report(api(`/api/run/${current}/stop`, {}));
  else if (hit('#termToggle')) drawer(!$('term').classList.contains('open'));
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.arm) document.querySelector(`[data-run="${t.dataset.arm}"]`).disabled = t.value !== 'LIVE';
  if (t.dataset.option) options[t.dataset.option] = t.type === 'checkbox' ? t.checked : t.value;
});
document.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.id === 'send') { answer($('answer').value); $('answer').value = ''; return; }
  const values = Object.fromEntries([...e.target.elements].filter(x => x.name).map(x => [x.name, x.type === 'checkbox' ? x.checked : x.value]));
  api('/api/settings', {project: e.target.dataset.project, values}).then(async () => { state = await api('/api/status'); hud(); town(); show('files'); toast('Settings saved.'); }).catch(error => toast(error.message));
});
addEventListener('resize', () => state && World.fly(place, place === 'files' ? 0 : panelWidth()));

$('keys').innerHTML = [['1','1'],['2','2'],['3','3'],['y','y'],['n','n'],['','Enter ⏎']].map(([k, l]) => `<button type="button" data-key="${k}">${l}</button>`).join('');

// Title drop, once per browser session
const intro = !sessionStorage.getItem('seen') && !matchMedia('(prefers-reduced-motion: reduce)').matches;
if (intro) {
  sessionStorage.setItem('seen', '1');
  $('intro').hidden = false;
  const end = () => { $('intro').hidden = true; };
  $('intro').addEventListener('click', end);
  setTimeout(end, 3200);
}

(async () => {
  try {
    state = await api('/api/status');
    state.runs.forEach(r => { addTab(r.id, r.script); current = r.id; });
    hud();
    $('panel').classList.add('off');
    World.fly('home', 0);
    drawConsole(); poll();
  } catch (error) {
    $('intro').hidden = true;
    $('panel').innerHTML = `<div class="head"><h1>Locked</h1><p>${esc(error.message)}</p></div>`;
  }
})();
