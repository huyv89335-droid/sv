'use strict';

const socket = io();

const $ = (id) => document.getElementById(id);
const chatBox = $('chatBox');
const logBox = $('logBox');

let currentConfig = null;
let chatStarted = false;

// ---------- Helpers ----------
function fmtTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString('vi-VN', { hour12: false });
}
function fmtDuration(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  if (h) return `${h}h ${m}p ${s}s`;
  if (m) return `${m}p ${s}s`;
  return `${s}s`;
}
function escapeHtml(s) {
  const div = document.createElement('div');
  div.textContent = s == null ? '' : String(s);
  return div.innerHTML;
}
function colorForUser(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return `hsl(${h} 85% 72%)`;
}
function nearBottom(el) {
  return el.scrollHeight - el.scrollTop - el.clientHeight < 90;
}
function scrollToBottom(el) { el.scrollTop = el.scrollHeight; }

// ---------- Emoji / tên tiếng Việt cho vật phẩm ----------
const ITEM_ICONS = [
  [/netherite/, '🖤'], [/diamond/, '💎'], [/emerald/, '🟢'], [/gold/, '🟡'],
  [/iron/, '⬜'], [/copper/, '🟠'], [/redstone/, '🔴'], [/lapis/, '🔵'],
  [/coal/, '⚫'], [/amethyst/, '🟣'], [/quartz/, '⬜'],
  [/sword/, '⚔️'], [/pickaxe/, '⛏️'], [/axe/, '🪓'], [/shovel/, '🥄'], [/hoe/, '🌾'],
  [/helmet/, '⛑️'], [/chestplate/, '🦺'], [/leggings/, '👖'], [/boots?$/, '🥾'], [/shield/, '🛡️'],
  [/bow|crossbow/, '🏹'], [/arrow/, '➹'], [/trident/, '🔱'], [/mace/, '🔨'],
  [/golden_apple|apple/, '🍎'], [/golden_carrot|carrot/, '🥕'], [/potato/, '🥔'],
  [/bread/, '🍞'], [/wheat/, '🌾'], [/melon/, '🍈'], [/pumpkin/, '🎃'], [/berry/, '🫐'],
  [/cooked_beef|steak|beef/, '🥩'], [/cooked_pork|porkchop/, '🍖'], [/cooked_chicken|chicken/, '🍗'],
  [/cooked_mutton|mutton/, '🍖'], [/cooked_rabbit|rabbit/, '🍗'], [/cod|salmon|fish/, '🐟'],
  [/egg/, '🥚'], [/milk/, '🥛'], [/honey/, '🍯'], [/sugar|cake|cookie|pie/, '🍰'],
  [/oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|bamboo.*plank|_wood|_log|planks/, '🪵'],
  [/sapling|leaves/, '🌿'], [/dirt|grass_block|sand|gravel|clay/, '🟫'],
  [/cobblestone|stone|deepslate|blackstone|netherrack|obsidian|bedrock/, '🪨'],
  [/sandstone|brick/, '🧱'], [/glass/, '🪟'], [/lava_bucket/, '🌋'], [/water_bucket/, '🪣'],
  [/bucket/, '🪣'], [/torch|lantern|candle|glowstone/, '🏮'], [/fire/, '🔥'],
  [/tnt/, '🧨'], [/gunpowder/, '💣'], [/creeper/, '💚'],
  [/ender_pearl/, '🟢'], [/ender_eye|eye_of/, '👁️'], [/blaze/, '🔥'], [/ghast/, '👻'],
  [/slime/, '🟩'], [/bone/, '🦴'], [/string|web/, '🕸️'], [/spider/, '🕷️'],
  [/totem/, '🪙'], [/enchanted_book|book/, '📖'], [/paper|map/, '🗺️'],
  [/experience|xp/, '✨'], [/potion/, '🧪'], [/bottle/, '🍾'],
  [/flower|tulip|daisy|orchid/, '🌸'], [/seeds?/, '🌱'],
  [/saddle|horse/, '🐴'], [/lead/, '🪢'], [/fishing|rod/, '🎣'],
  [/compass|clock/, '🧭'], [/beacon/, '🗼'], [/anvil/, '🔨'],
  [/chest|barrel|shulker/, '📦'], [/furnace|smoker|blast/, '🔥'],
  [/bed/, '🛏️'], [/banner|flag/, '🚩'], [/skull|head/, '💀'],
  [/elytra/, '🪽'], [/boat/, '🚣'], [/minecart/, '🛒'], [/rail/, '🛤️'],
  [/_block$/, '🧱']
];
function itemIcon(name) {
  const n = (name || '').toLowerCase();
  for (const [re, icon] of ITEM_ICONS) if (re.test(n)) return icon;
  return '📦';
}
const VN_NAMES = {
  diamond: 'Kim cương', emerald: 'Ngọc lục bảo', gold_ingot: 'Vàng (thỏi)',
  iron_ingot: 'Sắt (thỏi)', coal: 'Than', redstone: 'Đá đỏ', lapis_lazuli: 'Lưu ly',
  netherite_ingot: 'Netherite', cooked_beef: 'Thịt bò chín', bread: 'Bánh mì',
  golden_apple: 'Táo vàng', enchanted_golden_apple: 'Táo vàng thần thánh',
  totem_of_undying: 'Hồi sinh đồ đằng', ender_pearl: 'Ngọc ender',
  experience_bottle: 'Bình kinh nghiệm', creeper_head: 'Đầu creeper',
  dragon_head: 'Đầu rồng', shulker_box: 'Hộp shulker', beacon: 'Đài hiệu',
  ancient_debris: 'Mảnh cổ đại', wheat: 'Lúa mì', carrot: 'Cà rốt', potato: 'Khoai tây'
};
function itemTitle(item) {
  const vn = VN_NAMES[item.name];
  return vn ? `${item.displayName} — ${vn}` : item.displayName;
}

// ---------- Chat ----------
function appendChat(msg) {
  const empty = chatBox.querySelector('.chat-empty');
  if (empty) empty.remove();
  const stick = nearBottom(chatBox);
  const line = document.createElement('div');
  line.className = 'chat-line' + (msg.kind === 'system' ? ' system' : '') + (msg.kind === 'self' ? ' self' : '');
  const time = `<span class="t">${fmtTime(msg.time)}</span>`;
  if (msg.kind === 'system') {
    line.innerHTML = `${time}<span>${escapeHtml(msg.text)}</span>`;
  } else {
    line.innerHTML = `${time}<span class="u" style="color:${colorForUser(msg.username)}">${escapeHtml(msg.username)}:</span><span>${escapeHtml(msg.text)}</span>`;
  }
  chatBox.appendChild(line);
  while (chatBox.children.length > 250) chatBox.firstChild.remove();
  if (stick) scrollToBottom(chatBox);
}

$('chatForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('chatInput');
  const text = input.value.trim();
  if (!text) return;
  socket.emit('chat:send', text);
  input.value = '';
  input.focus();
});

$('quickRow').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-cmd]');
  if (!btn) return;
  socket.emit('chat:send', btn.dataset.cmd);
});

$('btnClearChat').addEventListener('click', () => { chatBox.innerHTML = ''; chatStarted = false; });

// ---------- Log ----------
function appendLog(entry) {
  if (logBox.querySelector('.chat-empty')) logBox.innerHTML = '';
  const stick = nearBottom(logBox);
  const line = document.createElement('div');
  line.className = 'log-line ' + (entry.type || 'info');
  line.innerHTML = `<span class="t">${fmtTime(entry.time)}</span><span>${escapeHtml(entry.text)}</span>`;
  logBox.appendChild(line);
  while (logBox.children.length > 200) logBox.firstChild.remove();
  if (stick) scrollToBottom(logBox);
}
$('btnClearLog').addEventListener('click', () => { logBox.innerHTML = ''; });

// ---------- Trạng thái & chỉ số ----------
function setStatus(status) {
  const pill = $('statusPill');
  pill.className = 'pill ' + status;
  pill.textContent = status === 'online' ? '● Đang online'
    : status === 'connecting' ? '● Đang kết nối...'
    : status === 'error' ? '● Lỗi kết nối'
    : '● Offline';
  $('btnConnect').disabled = status === 'online' || status === 'connecting';
  $('btnDisconnect').disabled = status === 'offline';
}

function renderStats(st) {
  $('stHealth').textContent = st.health + '/20';
  $('stFood').textContent = st.food + '/20';
  $('stXp').textContent = st.xpLevel;
  $('stInv').textContent = `${st.inventory.occupied}/${st.inventory.total}`;
  $('hpBar').style.width = Math.min(100, st.health / 20 * 100) + '%';
  $('foodBar').style.width = Math.min(100, st.food / 20 * 100) + '%';
  $('stPos').textContent = `${st.pos.x}, ${st.pos.y}, ${st.pos.z}`;
  $('stHeld').textContent = st.inventory.heldItem
    ? `${itemIcon(st.inventory.heldItem.name)} ${itemTitle(st.inventory.heldItem)} x${st.inventory.heldItem.count}`
    : '— (tay trống)';
  $('invSummary').textContent = `${st.inventory.occupied}/${st.inventory.total} ô đã dùng`;

  // Trạng thái Auto Sell (tự bán khi đầy túi)
  const sellAt = (currentConfig && currentConfig.sellOnFullAt) || 34;
  if (!$('sellEnabled').checked) {
    $('sellStatus').textContent = 'Đang tắt';
  } else if (!$('sellOnFull').checked) {
    $('sellStatus').textContent = 'Chỉ bán bằng nút Bán ngay';
  } else {
    $('sellStatus').textContent = st.inventory.occupied >= sellAt
      ? `Túi đầy ${st.inventory.occupied}/36 — đang bán!`
      : `${st.inventory.occupied}/${sellAt} ô — chờ đầy túi`;
  }

  // Trạng thái tự động ăn
  if (!$('eatEnabled').checked) {
    $('eatStatus').textContent = 'Đang tắt';
  } else if (st.eating) {
    $('eatStatus').textContent = '🍗 Đang ăn...';
  } else {
    const th = Number($('eatThreshold').value) || 14;
    $('eatStatus').textContent = st.food <= th ? 'Đang tìm đồ ăn...' : `Đói ${st.food}/20 (ăn khi ≤ ${th})`;
  }

  // Túi đồ
  const grid = $('inventoryGrid');
  grid.innerHTML = '';
  st.inventory.slots.forEach((item) => {
    const cell = document.createElement('div');
    cell.className = 'inv-slot' + (item ? ' filled' : '');
    if (item) {
      cell.title = `${itemTitle(item)} x${item.count}`;
      cell.innerHTML = `<span>${itemIcon(item.name)}</span>${item.count > 1 ? `<span class="cnt">${item.count}</span>` : ''}`;
    }
    grid.appendChild(cell);
  });
}

// ---------- Config ----------
function setIfNotFocused(id, value) {
  const el = $(id);
  if (document.activeElement === el) return;
  el.value = value == null ? '' : value;
}

function applyConfig(cfg) {
  currentConfig = cfg;
  setIfNotFocused('cfgHost', cfg.host);
  setIfNotFocused('cfgPort', cfg.port);
  setIfNotFocused('cfgUsername', cfg.username);
  setIfNotFocused('cfgVersion', cfg.version || '1.21.11');
  setIfNotFocused('cfgAuth', cfg.auth || 'offline');
  $('cfgAutoReconnect').checked = !!cfg.autoReconnect;
  setIfNotFocused('cfgReconnectDelay', cfg.reconnectDelaySec);
  setIfNotFocused('cfgAntiAfkSec', cfg.antiAfkSec);
  $('cfgAntiAfk').checked = cfg.antiAfk !== false;
  setIfNotFocused('cfgLoginCommand', cfg.loginCommand || '/dn {password}');
  setIfNotFocused('cfgRegisterCommand', cfg.registerCommand || '/dk {password} {password}');

  const pw = $('cfgPassword');
  if (cfg.hasPassword && pw.placeholder !== '•••••• (đã có mật khẩu)') {
    pw.placeholder = '•••••• (đã có mật khẩu — nhập mới để đổi)';
    pw.value = '';
  }

  // Auto Sell
  $('sellEnabled').checked = cfg.autoSellEnabled !== false;
  $('sellOnFull').checked = cfg.sellOnFull !== false;
  setIfNotFocused('sellCommand', cfg.sellCommand || '/sell');
  setIfNotFocused('sellOnFullAt', cfg.sellOnFullAt || 34);

  // Tự động ăn
  $('eatEnabled').checked = cfg.autoEatEnabled !== false;
  setIfNotFocused('eatThreshold', cfg.autoEatThreshold || 14);

  renderAutoCommands();
}

function collectBaseConfig() {
  const patch = {
    host: $('cfgHost').value.trim() || 'sgp.kingmc.vn',
    port: Number($('cfgPort').value) || 25565,
    username: $('cfgUsername').value.trim() || 'KingBot',
    version: $('cfgVersion').value || '1.21.11',
    auth: $('cfgAuth').value,
    autoReconnect: $('cfgAutoReconnect').checked,
    reconnectDelaySec: Number($('cfgReconnectDelay').value) || 5,
    antiAfk: $('cfgAntiAfk').checked,
    antiAfkSec: Number($('cfgAntiAfkSec').value) || 40,
    loginCommand: $('cfgLoginCommand').value.trim() || '/dn {password}',
    registerCommand: $('cfgRegisterCommand').value.trim() || '/dk {password} {password}',
    autoSellEnabled: $('sellEnabled').checked,
    sellCommand: $('sellCommand').value.trim() || '/sell',
    sellOnFull: $('sellOnFull').checked,
    sellOnFullAt: Number($('sellOnFullAt').value) || 34,
    autoEatEnabled: $('eatEnabled').checked,
    autoEatThreshold: Number($('eatThreshold').value) || 14
  };
  const pw = $('cfgPassword').value;
  if (pw) patch.password = pw;
  return patch;
}

function saveAll(extra = {}) {
  const patch = { ...collectBaseConfig(), ...extra };
  if (currentConfig && currentConfig.autoCommands) patch.autoCommands = currentConfig.autoCommands;
  socket.emit('config:save', patch);
  appendLog({ time: Date.now(), type: 'ok', text: 'Đã lưu cấu hình.' });
}

$('btnSaveCfg').addEventListener('click', () => saveAll());
$('btnConnect').addEventListener('click', () => {
  saveAll();
  setTimeout(() => socket.emit('bot:connect'), 150);
});
$('btnDisconnect').addEventListener('click', () => socket.emit('bot:disconnect'));

// Auto Sell
$('btnSaveSell').addEventListener('click', () => saveAll());
$('sellEnabled').addEventListener('change', () => saveAll());
$('sellOnFull').addEventListener('change', () => saveAll());
$('btnSellNow').addEventListener('click', () => socket.emit('sell:now'));

// Tự động ăn
$('btnSaveEat').addEventListener('click', () => saveAll());
$('eatEnabled').addEventListener('change', () => saveAll());
$('btnEatNow').addEventListener('click', () => socket.emit('bot:eat'));

// ---------- Lệnh lặp tự động ----------
function renderAutoCommands() {
  const list = $('autoCmdList');
  const cmds = (currentConfig && currentConfig.autoCommands) || [];
  if (!cmds.length) {
    list.innerHTML = '<div class="empty-list">Chưa có lệnh lặp nào.</div>';
    return;
  }
  list.innerHTML = '';
  cmds.forEach((ac) => {
    const item = document.createElement('div');
    item.className = 'rule-item' + (ac.enabled ? '' : ' off');
    item.innerHTML = `
      <div class="rule-info">
        <div class="rule-cmd">${escapeHtml(ac.command)}</div>
        <div class="rule-meta">Mỗi ${escapeHtml(ac.intervalSec)}s</div>
      </div>
      <div class="rule-actions">
        <button class="mini-btn" data-act="toggle">${ac.enabled ? '⏸ Tắt' : '▶ Bật'}</button>
        <button class="mini-btn" data-act="del">🗑 Xoá</button>
      </div>`;
    item.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const arr = (currentConfig.autoCommands || []).map(c => ({ ...c }));
        const idx = arr.findIndex(c => c.id === ac.id);
        if (btn.dataset.act === 'toggle' && idx >= 0) arr[idx].enabled = !arr[idx].enabled;
        else if (btn.dataset.act === 'del' && idx >= 0) arr.splice(idx, 1);
        socket.emit('config:save', { ...collectBaseConfig(), autoCommands: arr });
      });
    });
    list.appendChild(item);
  });
}

$('btnAddAutoCmd').addEventListener('click', () => {
  const command = $('acCommand').value.trim();
  if (!command) { alert('Chưa nhập lệnh'); return; }
  const ac = {
    id: 'c' + Date.now().toString(36),
    command,
    intervalSec: Number($('acInterval').value) || 300,
    enabled: true
  };
  const arr = [...((currentConfig && currentConfig.autoCommands) || []), ac];
  socket.emit('config:save', { ...collectBaseConfig(), autoCommands: arr });
  $('acCommand').value = '';
});

// ---------- Điều khiển di chuyển ----------
document.querySelectorAll('.move-btn[data-control]').forEach((btn) => {
  const control = btn.dataset.control;
  const on = (e) => { e.preventDefault(); btn.classList.add('active'); socket.emit('bot:move', { control, state: true }); };
  const off = () => { btn.classList.remove('active'); socket.emit('bot:move', { control, state: false }); };
  btn.addEventListener('pointerdown', on);
  btn.addEventListener('pointerup', off);
  btn.addEventListener('pointerleave', off);
  btn.addEventListener('pointercancel', off);
});
$('btnJump').addEventListener('click', () => socket.emit('bot:jump'));
$('btnSwing').addEventListener('click', () => socket.emit('bot:swing'));
$('btnRespawn').addEventListener('click', () => socket.emit('bot:respawn'));

// Phím WASD / Space khi không gõ trong ô nhập liệu
const KEYMAP = { w: 'forward', s: 'back', a: 'left', d: 'right', ' ': 'jump' };
const heldKeys = new Set();
function isTyping() {
  const t = document.activeElement;
  return t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA');
}
window.addEventListener('keydown', (e) => {
  if (isTyping()) return;
  const c = KEYMAP[e.key.toLowerCase()];
  if (!c || heldKeys.has(c)) return;
  heldKeys.add(c);
  socket.emit('bot:move', { control: c, state: true });
  const btn = document.querySelector(`.move-btn[data-control="${c}"]`);
  if (btn) btn.classList.add('active');
  e.preventDefault();
});
window.addEventListener('keyup', (e) => {
  const c = KEYMAP[e.key.toLowerCase()];
  if (!c) return;
  heldKeys.delete(c);
  socket.emit('bot:move', { control: c, state: false });
  const btn = document.querySelector(`.move-btn[data-control="${c}"]`);
  if (btn) btn.classList.remove('active');
});

// ---------- Socket events ----------
chatBox.innerHTML = '<div class="chat-empty">Chưa có tin nhắn nào.<br>Kết nối bot rồi chat trong game sẽ hiện ở đây.</div>';
logBox.innerHTML = '<div class="log-line info">Đang chờ kết nối... Bấm "Kết nối bot" ở cột trái.</div>';

socket.on('config', applyConfig);
socket.on('state', (s) => {
  setStatus(s.status);
  $('uptimeText').textContent = s.status === 'online' && s.uptimeSec ? `Online ${fmtDuration(s.uptimeSec)}` : '';
});
socket.on('stats', (st) => {
  renderStats(st);
  if (st.onlineSec) $('uptimeText').textContent = `Online ${fmtDuration(st.onlineSec)}`;
});
socket.on('chat', (msg) => {
  chatStarted = true;
  appendChat(msg);
});
socket.on('chat:history', (msgs) => {
  if (chatStarted || !msgs.length) return;
  chatBox.innerHTML = '';
  msgs.forEach(appendChat);
  scrollToBottom(chatBox);
});
socket.on('log', appendLog);
