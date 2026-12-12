// 事業場マップ：受け持つ事業場を地図に登録して、点検に回る順番を考え、Google マップで経路を開く。
// データはこの端末のブラウザ（localStorage）にだけ保存する。サーバーには送らない。
// 地図：地理院タイル。住所 → 位置：国土地理院の住所検索（msearch.gsi.go.jp）。
// 移動の見積もり：直線距離 × 道のり係数 ÷ 平均の速さ（目安）。順番：近い順に並べてから 2-opt で組み替え。
'use strict';
const KEY = 'jigyoba-map/v1';
const $ = (s) => document.querySelector(s);
const esc = (t = '') => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DEF = { office: { addr: '', lat: 34.5851, lng: 133.7720 }, speed: 35, road: 1.3, reach: 120, flimit: 33, wp: matchMedia('(pointer:coarse)').matches ? 3 : 9, sites: [] };
let D = load();
let selected = new Set(D.selected ?? []);
let route = null;        // { order:[site], legs:[{km,min}], ... }
let editing = null;      // 編集中の事業場（新規は {}）
let picking = null;      // 地図をタップして位置を決めるとき（'site' | 'office'）
let formPos = null;

function load() {
  try { const d = JSON.parse(localStorage.getItem(KEY)); if (d && Array.isArray(d.sites)) return { ...DEF, ...d, office: { ...DEF.office, ...d.office } }; } catch { /* はじめて */ }
  return structuredClone(DEF);
}
function save() { D.selected = [...selected]; localStorage.setItem(KEY, JSON.stringify(D)); }
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3000); }
const uid = () => Math.random().toString(36).slice(2, 10);

// ---- 距離と時間 ----
function km(a, b) {
  const R = 6371, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h)) * D.road;   // 道のりの目安
}
const minutes = (k) => (k / D.speed) * 60;
const fmtMin = (m) => (m >= 60 ? `${Math.floor(m / 60)}時間${Math.round(m % 60)}分` : `${Math.round(m)}分`);
const hasPos = (s) => Number.isFinite(s.lat) && Number.isFinite(s.lng);

// ---- 点検月 ----
const month = () => +$('#month').value;
function dueMonths(s) {
  const f = s.freq ?? '1';
  if (f === '1') return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  if (f === '2odd') return [1, 3, 5, 7, 9, 11];
  if (f === '2even') return [2, 4, 6, 8, 10, 12];
  if (f === '3') { const b = +s.annual || 1; return [0, 3, 6, 9].map((k) => ((b - 1 + k) % 12) + 1); }
  return s.months ?? [];
}
const isDue = (s, m = month()) => dueMonths(s).includes(m) || +s.annual === m;
const freqText = (s) => ({ 1: '毎月', '2odd': '隔月（奇数月）', '2even': '隔月（偶数月）', 3: '3か月ごと' }[s.freq] ?? `${(s.months ?? []).join('・')}月`);

// ---- 地図 ----
const map = L.map('map', { zoomControl: true }).setView([D.office.lat, D.office.lng], 11);
L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png', {
  maxZoom: 18, attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">地理院タイル</a>',
}).addTo(map);
const layer = L.layerGroup().addTo(map);
const icon = (txt, cls = '') => L.divIcon({ className: '', html: `<span class="num ${cls}">${txt}</span>`, iconSize: [24, 24], iconAnchor: [12, 12] });
map.on('click', (e) => {
  if (!picking) return;
  const p = { lat: +e.latlng.lat.toFixed(6), lng: +e.latlng.lng.toFixed(6) };
  if (picking === 'office') { Object.assign(D.office, p); save(); paintSettings(); }
  else { formPos = p; paintFormPos(); }
  picking = null; $('.pickbar')?.remove();
  draw();
});
function startPick(kind) {
  picking = kind;
  $('.pickbar')?.remove();
  const b = document.createElement('div'); b.className = 'pickbar'; b.textContent = '地図をタップして位置を決める';
  $('#mapwrap').append(b);
  if (innerWidth <= 760) $('#mapwrap').scrollIntoView({ behavior: 'smooth' });
}

function draw(fit = false) {
  layer.clearLayers();
  const o = D.office;
  // 到達時間の上限の円（目安）
  const rKm = (D.speed * D.reach / 60) / D.road;
  L.circle([o.lat, o.lng], { radius: rKm * 1000, color: '#0f766e', weight: 1, fillOpacity: 0.04, dashArray: '6 6' }).addTo(layer)
    .bindTooltip(`到達 ${D.reach}分の目安（直線 約${rKm.toFixed(0)}km）`);
  L.marker([o.lat, o.lng], { icon: icon('事', 'home'), zIndexOffset: 1000 }).addTo(layer).bindTooltip('事務所');
  const order = route ? route.order : [];
  for (const s of D.sites.filter(hasPos)) {
    const k = order.indexOf(s);
    const cls = k >= 0 ? '' : selected.has(s.id) ? 'sel' : 'off';
    const mk = L.marker([s.lat, s.lng], { icon: icon(k >= 0 ? k + 1 : '・', cls) }).addTo(layer);
    mk.bindTooltip(`${esc(s.name)}${isDue(s) ? '（今月）' : ''}`);
    mk.on('click', () => { if (picking) return; toggle(s.id); });
  }
  if (route) {
    const pts = [o, ...route.order]; if (!route.oneway) pts.push(o);
    L.polyline(pts.map((p) => [p.lat, p.lng]), { color: '#0f766e', weight: 3, opacity: 0.8 }).addTo(layer);
  }
  if (fit) {
    const ll = [[o.lat, o.lng], ...D.sites.filter(hasPos).map((s) => [s.lat, s.lng])];
    if (ll.length > 1) map.fitBounds(ll, { padding: [30, 30], maxZoom: 13 });
  }
}

// ---- 事業場の一覧 ----
function toggle(id) { selected.has(id) ? selected.delete(id) : selected.add(id); route = null; save(); paintList(); draw(); }
function paintList() {
  const m = month();
  const sites = [...D.sites].sort((a, b) => (isDue(b, m) - isDue(a, m)) || a.name.localeCompare(b.name, 'ja'));
  const sumF = D.sites.reduce((t, s) => t + (+s.factor || 0), 0);
  $('#list').innerHTML = (sites.length ? '' : '<p class="hint">まだ登録がありません。「＋ 事業場を登録」か、設定の「サンプルを入れる」で試せます。</p>')
    + sites.map((s) => {
      const t = hasPos(s) ? minutes(km(D.office, s)) : null;
      const far = t !== null && t > D.reach;
      return `<div class="site ${isDue(s, m) ? 'due' : ''} ${far ? 'far' : ''}">
        <input type="checkbox" data-sel="${s.id}" ${selected.has(s.id) ? 'checked' : ''} ${hasPos(s) ? '' : 'disabled'} aria-label="${esc(s.name)}を選ぶ">
        <div class="tx"><b>${esc(s.name)}</b>
          <small>${esc(s.addr || '住所なし')}</small>
          <div class="chips">
            ${isDue(s, m) ? `<span class="chip y">${+s.annual === m ? '年次' : '月次'}（${m}月）</span>` : ''}
            <span class="chip">${esc(freqText(s))}</span>
            ${s.kva ? `<span class="chip">${esc(s.kva)}kVA</span>` : ''}
            ${s.factor ? `<span class="chip">係数 ${esc(s.factor)}</span>` : ''}
            ${t !== null ? `<span class="chip ${far ? 'r' : ''}">事務所から ${fmtMin(t)}</span>` : '<span class="chip r">位置が未指定</span>'}
          </div>
          ${far ? `<small class="warn">到達時間の上限（${D.reach}分）を超えるかもしれません</small>` : ''}
          ${s.memo ? `<small>📝 ${esc(s.memo)}</small>` : ''}
        </div>
        <button class="b ed" data-edit="${s.id}">編集</button></div>`;
    }).join('')
    + (sites.length ? `<p class="hint">登録 ${sites.length} か所・換算係数の合計 ${sumF.toFixed(2)}（上限の目安 ${D.flimit}）${sumF >= D.flimit ? ' <b class="warn">上限に達しています</b>' : ''}</p>` : '');
}
$('#list').addEventListener('click', (e) => {
  const c = e.target.closest('[data-sel]'); if (c) { toggle(c.dataset.sel); return; }
  const ed = e.target.closest('[data-edit]'); if (ed) openForm(D.sites.find((s) => s.id === ed.dataset.edit));
});
$('#selDue').addEventListener('click', () => { selected = new Set(D.sites.filter((s) => isDue(s) && hasPos(s)).map((s) => s.id)); route = null; save(); paintList(); draw(); toast(`${month()}月の点検 ${selected.size} か所を選びました`); });
$('#selNone').addEventListener('click', () => { selected.clear(); route = null; save(); paintList(); draw(); });

// ---- 登録・編集 ----
const form = $('#form');
for (let m = 1; m <= 12; m++) {
  form.annual.insertAdjacentHTML('beforeend', `<option value="${m}">${m}月</option>`);
  $('#monthsBox').insertAdjacentHTML('beforeend', `<label><input type="checkbox" value="${m}">${m}月</label>`);
}
function paintFormPos() { $('#pos').textContent = formPos ? `位置：${formPos.lat.toFixed(5)}, ${formPos.lng.toFixed(5)}` : '位置：未指定（住所から出すか、地図をタップ）'; }
function openForm(s) {
  editing = s ?? {};
  $('#formTitle').textContent = s ? '事業場を編集' : '事業場を登録';
  form.reset();
  for (const k of ['name', 'addr', 'kva', 'factor', 'tel', 'memo']) form[k].value = editing[k] ?? '';
  form.freq.value = editing.freq ?? '1';
  form.annual.value = editing.annual ?? '';
  form.stay.value = editing.stay ?? 60;
  for (const c of $('#monthsBox').querySelectorAll('input')) c.checked = (editing.months ?? []).includes(+c.value);
  $('#monthsBox').hidden = form.freq.value !== 'custom';
  formPos = hasPos(editing) ? { lat: editing.lat, lng: editing.lng } : null;
  lastAddr = editing.addr ?? '';
  paintFormPos();
  $('#del').hidden = !s;
  form.hidden = false;
  form.scrollIntoView({ behavior: 'smooth' });
  form.name.focus();
}
form.freq.addEventListener('change', () => { $('#monthsBox').hidden = form.freq.value !== 'custom'; });
$('#add').addEventListener('click', () => openForm(null));
$('#cancel').addEventListener('click', () => { form.hidden = true; editing = null; picking = null; $('.pickbar')?.remove(); });
$('#pick').addEventListener('click', () => startPick('site'));
$('#geo').addEventListener('click', async () => { const p = await geocode(form.addr.value); if (p) { formPos = p; paintFormPos(); map.setView([p.lat, p.lng], 15); } });
// 住所を入れ終わったら（欄から出たら）、自動で位置を出す
let lastAddr = '';
form.addr.addEventListener('change', async () => {
  const a = form.addr.value.trim();
  if (!a || a === lastAddr) return;
  lastAddr = a;
  const p = await geocode(a, true);
  if (p && form.addr.value.trim() === a) { formPos = p; paintFormPos(); map.setView([p.lat, p.lng], 15); }
});
// 今いる場所（現地で登録するとき）。住所が空なら、位置から住所も入れる
$('#here').addEventListener('click', () => {
  if (!navigator.geolocation) { toast('この端末では現在地が使えません'); return; }
  toast('現在地を調べています…');
  navigator.geolocation.getCurrentPosition(async (g) => {
    formPos = { lat: +g.coords.latitude.toFixed(6), lng: +g.coords.longitude.toFixed(6) };
    paintFormPos(); map.setView([formPos.lat, formPos.lng], 16);
    if (!form.addr.value.trim()) { const a = await reverse(formPos); if (a) { form.addr.value = a; lastAddr = a; } }
    toast('今いる場所にしました');
  }, () => toast('現在地を取れませんでした（位置情報の許可を確かめてください）'), { enableHighAccuracy: true, timeout: 15000 });
});
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!formPos && form.addr.value.trim()) { const p = await geocode(form.addr.value, true); if (p) formPos = p; }
  const s = editing.id ? editing : { id: uid() };
  for (const k of ['name', 'addr', 'kva', 'factor', 'tel', 'memo']) s[k] = form[k].value.trim();
  s.freq = form.freq.value; s.annual = form.annual.value; s.stay = +form.stay.value || 0;
  s.months = [...$('#monthsBox').querySelectorAll('input:checked')].map((c) => +c.value);
  if (formPos) { s.lat = formPos.lat; s.lng = formPos.lng; } else { delete s.lat; delete s.lng; }
  if (!editing.id) D.sites.push(s);
  save(); form.hidden = true; editing = null; route = null;
  paintList(); draw();
  toast(hasPos(s) ? '保存しました' : '保存しました（位置が未指定なので、地図とルートには出ません）');
});
$('#del').addEventListener('click', () => {
  if (!editing?.id || !confirm(`「${editing.name}」を削除しますか？`)) return;
  D.sites = D.sites.filter((s) => s !== editing); selected.delete(editing.id);
  save(); form.hidden = true; editing = null; route = null; paintList(); draw();
});

// 住所 → 位置（国土地理院の住所検索）
async function geocode(q, quiet = false) {
  q = (q || '').trim();
  if (!q) { if (!quiet) toast('住所を入れてください'); return null; }
  try {
    const r = await fetch('https://msearch.gsi.go.jp/address-search/AddressSearch?q=' + encodeURIComponent(q));
    const j = await r.json();
    if (!j.length) { toast('住所が見つかりませんでした。番地を省くか、地図をタップして指定してください'); return null; }
    const [lng, lat] = j[0].geometry.coordinates;
    toast(`「${j[0].properties.title}」の位置にしました`);
    return { lat: +lat.toFixed(6), lng: +lng.toFixed(6) };
  } catch { toast('住所の検索に失敗しました（電波を確かめるか、地図をタップして指定）'); return null; }
}
// 位置 → 住所（国土地理院の逆ジオコーダ。市区町村名は地理院地図の市区町村コード表 muni.js から）
let muniLoad = null;
function loadMuni() {
  muniLoad = muniLoad || new Promise((ok) => {
    window.GSI = window.GSI || {};
    const sc = document.createElement('script');
    sc.src = 'https://maps.gsi.go.jp/js/muni.js';
    sc.onload = () => ok(window.GSI.MUNI_ARRAY || {}); sc.onerror = () => ok({});
    document.head.append(sc);
  });
  return muniLoad;
}
async function reverse(p) {
  try {
    const [r, muni] = await Promise.all([fetch(`https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${p.lat}&lon=${p.lng}`).then((x) => x.json()), loadMuni()]);
    const res = r.results; if (!res) return '';
    const m = (muni[String(+res.muniCd)] || '').split(',');   // 「県コード,県名,市区町村コード,市区町村名」
    return `${m[1] || ''}${(m[3] || '').replace(/\s/g, '')}${res.lv01Nm && res.lv01Nm !== '－' ? res.lv01Nm : ''}`;
  } catch { return ''; }
}

// ---- まとめて登録（Excel の2列をそのまま貼る） ----
$('#bulkOpen').addEventListener('click', () => { $('#bulk').hidden = false; form.hidden = true; $('#bulkText').focus(); });
$('#bulkClose').addEventListener('click', () => { $('#bulk').hidden = true; });
$('#bulkGo').addEventListener('click', async () => {
  const rows = $('#bulkText').value.split(/\r?\n/).map((l) => l.split(/\t|,|，/).map((x) => x.trim())).filter((c) => c[0]);
  if (!rows.length) { toast('名前と住所を貼ってください'); return; }
  const btn = $('#bulkGo'); btn.disabled = true;
  let ok = 0, ng = [];
  for (const [k, [name, ...rest]] of rows.entries()) {
    const addr = rest.join(' ').trim();
    $('#bulkMsg').textContent = `${k + 1} / ${rows.length}：${name}`;
    const s = { id: uid(), name, addr, freq: '1', annual: '', stay: 60, months: [] };
    if (addr) { const p = await geocode(addr, true); if (p) { s.lat = p.lat; s.lng = p.lng; ok++; } else ng.push(name); } else ng.push(name);
    D.sites.push(s); save();
    await new Promise((r) => setTimeout(r, 250));   // 検索の相手に負担をかけないよう、少し間をあける
  }
  btn.disabled = false;
  $('#bulkMsg').textContent = `${rows.length} か所を登録（位置が出た ${ok}）。${ng.length ? `位置が出なかった：${ng.join('、')}（編集で住所を直すか、地図で指定）` : ''}点検の間隔は「毎月」にしてあるので、編集で直してください。`;
  $('#bulkText').value = '';
  route = null; paintList(); draw(true);
});

// ---- ルート ----
function optimize(pts, oneway) {
  const n = pts.length, all = [D.office, ...pts];
  const c = all.map((a) => all.map((b) => km(a, b)));
  // 近い順
  let ord = [], left = new Set(pts.map((_, i) => i + 1)), cur = 0;
  while (left.size) { let best = null, bd = Infinity; for (const j of left) if (c[cur][j] < bd) { bd = c[cur][j]; best = j; } ord.push(best); left.delete(best); cur = best; }
  // 2-opt（道のりが短くなる区間を逆にする）
  const len = (o) => { let t = c[0][o[0]]; for (let i = 1; i < o.length; i++) t += c[o[i - 1]][o[i]]; return t + (oneway ? 0 : c[o[o.length - 1]][0]); };
  let improved = n > 2;
  while (improved) {
    improved = false;
    for (let i = 0; i < n - 1; i++) for (let k = i + 1; k < n; k++) {
      const o2 = [...ord.slice(0, i), ...ord.slice(i, k + 1).reverse(), ...ord.slice(k + 1)];
      if (len(o2) < len(ord) - 1e-9) { ord = o2; improved = true; }
    }
  }
  return ord.map((j) => all[j]);
}
$('#opt').addEventListener('click', () => {
  const pts = D.sites.filter((s) => selected.has(s.id) && hasPos(s));
  if (!pts.length) { toast('「事業場」でチェックを入れてください'); return; }
  const oneway = $('#oneway').checked;
  const order = optimize(pts, oneway);
  const seq = [D.office, ...order]; if (!oneway) seq.push(D.office);
  const legs = []; for (let i = 1; i < seq.length; i++) { const k = km(seq[i - 1], seq[i]); legs.push({ km: k, min: minutes(k) }); }
  route = { order, legs, oneway };
  paintRoute(); draw(); map.fitBounds(seq.map((p) => [p.lat, p.lng]), { padding: [30, 30] });
});
function gmapsLinks(seq) {
  const ll = (p) => `${p.lat},${p.lng}`;
  const out = [];
  for (let i = 0; i < seq.length - 1;) {
    const j = Math.min(i + D.wp + 1, seq.length - 1);
    const u = new URL('https://www.google.com/maps/dir/');
    u.searchParams.set('api', '1');
    u.searchParams.set('origin', ll(seq[i]));
    u.searchParams.set('destination', ll(seq[j]));
    if (j - i > 1) u.searchParams.set('waypoints', seq.slice(i + 1, j).map(ll).join('|'));
    u.searchParams.set('travelmode', 'driving');
    out.push({ url: u.toString(), from: i, to: j });
    i = j;
  }
  return out;
}
function paintRoute() {
  if (!route) { $('#route').innerHTML = ''; return; }
  const { order, legs, oneway } = route;
  const drive = legs.reduce((t, l) => t + l.min, 0), dist = legs.reduce((t, l) => t + l.km, 0);
  const stay = order.reduce((t, s) => t + (+s.stay || 0), 0);
  const far = order.filter((s) => minutes(km(D.office, s)) > D.reach);
  const seq = [D.office, ...order]; if (!oneway) seq.push(D.office);
  const name = (i) => (i === 0 || i === seq.length - 1 && !oneway ? '事務所' : esc(seq[i].name));
  $('#route').innerHTML = `
    <div class="sum ${far.length ? 'bad' : ''}">
      <b>${order.length} か所</b>・道のり 約${dist.toFixed(1)}km<br>
      移動 約${fmtMin(drive)} ＋ 作業 ${fmtMin(stay)} ＝ <b>約${fmtMin(drive + stay)}</b>
      ${far.length ? `<br><span style="color:#c2410c">到達の上限（${D.reach}分）を超えそう：${far.map((s) => esc(s.name)).join('、')}</span>` : ''}
    </div>
    <ol class="route">
      <li>事務所 を出発</li>
      ${order.map((s, i) => `<li><b>${esc(s.name)}</b> <small>（前から ${legs[i].km.toFixed(1)}km・${fmtMin(legs[i].min)}、作業 ${fmtMin(+s.stay || 0)}）${isDue(s) ? '' : '・今月は点検月ではない'}</small></li>`).join('')}
      ${oneway ? '' : `<li>事務所 に戻る <small>（${legs[legs.length - 1].km.toFixed(1)}km・${fmtMin(legs[legs.length - 1].min)}）</small></li>`}
    </ol>
    <h2>Google マップで開く</h2>
    <p class="hint">順番どおりの経路を Google マップで開きます。実際の道と時間は Google マップの表示で確かめてください。</p>
    <div class="gl">${gmapsLinks(seq).map((g, k, a) => `<a class="b g" style="background:#1a73e8;color:#fff;border-color:#1a73e8;font-weight:700" href="${esc(g.url)}" target="_blank" rel="noopener">${a.length > 1 ? `${k + 1}/${a.length}：` : ''}${name(g.from)} → ${name(g.to)}</a>`).join('')}</div>
    <p class="hint">移動時間は、直線距離 × ${D.road} ÷ ${D.speed}km/h の目安です（設定で変えられます）。</p>`;
}

// ---- 設定 ----
function paintSettings() {
  $('#officeAddr').value = D.office.addr ?? '';
  $('#officePos').textContent = `位置：${D.office.lat.toFixed(5)}, ${D.office.lng.toFixed(5)}`;
  for (const k of ['speed', 'road', 'reach', 'flimit', 'wp']) $('#' + k).value = D[k];
  const rKm = (D.speed * D.reach / 60) / D.road;
  $('#limits').textContent = `いまの設定だと、到達 ${D.reach} 分は直線でおよそ ${rKm.toFixed(0)}km（地図の点線の円）。`;
}
for (const k of ['speed', 'road', 'reach', 'flimit', 'wp']) $('#' + k).addEventListener('change', (e) => {
  const v = +e.target.value; if (!(v > 0)) return;
  D[k] = k === 'wp' ? Math.min(9, Math.max(1, Math.round(v))) : v;
  save(); paintSettings(); paintList(); if (route) $('#opt').click(); else draw();
});
$('#officeAddr').addEventListener('change', (e) => { D.office.addr = e.target.value.trim(); save(); });
$('#officeGeo').addEventListener('click', async () => { const p = await geocode($('#officeAddr').value); if (p) { Object.assign(D.office, p, { addr: $('#officeAddr').value.trim() }); save(); paintSettings(); paintList(); draw(); map.setView([p.lat, p.lng], 12); } });
$('#officePick').addEventListener('click', () => startPick('office'));
$('#export').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(D, null, 2)], { type: 'application/json' }));
  a.download = `jigyoba-map-${new Date().toISOString().slice(0, 10)}.json`; a.click();
});
$('#import').addEventListener('change', async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!Array.isArray(d.sites)) throw new Error('形式');
    if (!confirm(`${d.sites.length} か所を読み込みます。いまの登録は置き換わります。よろしいですか？`)) return;
    D = { ...DEF, ...d, office: { ...DEF.office, ...d.office } }; selected = new Set(D.selected ?? []); route = null;
    save(); paintAll(true); toast('読み込みました');
  } catch { toast('このファイルは読み込めませんでした'); }
  e.target.value = '';
});
$('#sample').addEventListener('click', () => {
  if (D.sites.length && !confirm('サンプル（架空の事業場）を追加しますか？')) return;
  const S = [
    ['サンプル工場A', 34.5960, 133.7980, '1', 4, 300, 1.0], ['サンプル倉庫B', 34.5560, 133.7420, '2odd', 7, 150, 0.6],
    ['サンプル病院C', 34.6330, 133.7710, '1', 10, 500, 1.2], ['サンプル商業施設D', 34.6600, 133.9180, '1', 5, 750, 1.5],
    ['サンプル学校E', 34.6720, 133.7180, '2even', 8, 200, 0.6], ['サンプル工場F', 34.5230, 133.6680, '3', 6, 400, 0.8],
    ['サンプル事務所G', 34.6170, 133.8460, '2odd', 9, 100, 0.5],
  ];
  for (const [name, lat, lng, freq, annual, kva, factor] of S) D.sites.push({ id: uid(), name, addr: '（架空のサンプル）', lat, lng, freq, annual: String(annual), kva: String(kva), factor: String(factor), stay: 60, memo: '' });
  save(); paintAll(true);
});
$('#wipe').addEventListener('click', () => {
  if (!confirm('登録した事業場をすべて消します。先に「書き出す」で保存しましたか？')) return;
  D.sites = []; selected.clear(); route = null; save(); paintAll();
});

// ---- タブと月 ----
for (const b of document.querySelectorAll('nav button')) b.addEventListener('click', () => {
  for (const x of document.querySelectorAll('nav button')) x.classList.toggle('on', x === b);
  for (const t of document.querySelectorAll('.tab')) t.hidden = t.id !== 'tab-' + b.dataset.tab;
});
for (let m = 1; m <= 12; m++) $('#month').insertAdjacentHTML('beforeend', `<option value="${m}">${m}月</option>`);
$('#month').value = new Date().getMonth() + 1;
$('#month').addEventListener('change', () => { paintList(); paintRoute(); draw(); });

function paintAll(fit) { paintSettings(); paintList(); paintRoute(); draw(fit); }
paintAll(true);
window.JMAP = { get D() { return D; }, selected, optimize, gmapsLinks };   // テスト用
