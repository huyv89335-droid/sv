'use strict';

const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const mineflayer = require('mineflayer');

const DATA_DIR = path.join(__dirname, '..', 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

const DEFAULT_CONFIG = {
  // --- Kết nối tới KingMC ---
  host: 'sgp.kingmc.vn', // IP Java của KingMC (có thể đổi: kingmc.vn / hcm-1.kingmc.vn)
  port: 25565,
  username: 'KingBot',
  version: '1.21.11',
  auth: 'offline', // 'offline' (server crack) | 'microsoft' (premium)
  password: '', // mật khẩu đăng nhập (/dn) — lưu cục bộ trong data/config.json, không public
  loginCommand: '/dn {password}', // KingMC dùng /dn thay vì /login
  registerCommand: '/dk {password} {password}',
  autoReconnect: true,
  reconnectDelaySec: 5,
  antiAfk: true,
  antiAfkSec: 40,

  // --- Auto Sell: chỉ có lệnh /sell, hệ thống tự nhận diện túi đầy rồi tự bán ---
  autoSellEnabled: true,
  sellCommand: '/sell',
  sellOnFull: true,
  sellOnFullAt: 34, // túi đồ từ 34/36 ô trở lên thì tự bán

  // --- Tự động ăn khi đói ---
  autoEatEnabled: true,
  autoEatThreshold: 14, // đói còn ≤ 14 thì tự tìm đồ ăn trong túi

  // --- Lệnh lặp lại tự động (vd: /kit, /vote, /warps...) ---
  autoCommands: [] // { id, command, intervalSec, enabled }
};

// Đồ ăn ưu tiên ăn trước (từ phổ biến/rẻ tới đồ hiếm để dành sau cùng)
const FOOD_PRIORITY = [
  'cooked_beef', 'cooked_porkchop', 'cooked_chicken', 'cooked_mutton', 'cooked_rabbit',
  'cooked_cod', 'cooked_salmon', 'bread', 'baked_potato', 'carrot', 'potato',
  'melon_slice', 'sweet_berries', 'glow_berries', 'cookie', 'pumpkin_pie',
  'mushroom_stew', 'rabbit_stew', 'beetroot_soup', 'suspicious_stew', 'dried_kelp',
  'apple', 'beetroot', 'chorus_fruit', 'honey_bottle', 'golden_carrot',
  'golden_apple', 'enchanted_golden_apple'
];

function migrateConfig(cfg) {
  // Dọn các tính năng cũ / mặc định cũ khi nâng cấp
  delete cfg.orderRules; // đã bỏ Auto Order
  delete cfg.sellIntervalSec; // Auto Sell không còn bán theo hẹn giờ nữa
  if (!cfg.version) cfg.version = '1.21.11';
  if (!cfg.loginCommand) cfg.loginCommand = '/dn {password}';
  if (!cfg.registerCommand) cfg.registerCommand = '/dk {password} {password}';
  if (cfg.sellCommand === '/sell all' || cfg.sellCommand === '/sellall') cfg.sellCommand = '/sell';
  if (!cfg.sellCommand) cfg.sellCommand = '/sell';
  if (cfg.autoSellEnabled === undefined) cfg.autoSellEnabled = true;
  if (cfg.sellOnFullAt === undefined) cfg.sellOnFullAt = 34;
  if (cfg.autoEatEnabled === undefined) cfg.autoEatEnabled = true;
  if (cfg.autoEatThreshold === undefined) cfg.autoEatThreshold = 14;
  return cfg;
}

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
      return migrateConfig({ ...structuredClone(DEFAULT_CONFIG), ...raw });
    }
  } catch (e) {
    console.error('[config] Lỗi đọc config, dùng mặc định:', e.message);
  }
  return structuredClone(DEFAULT_CONFIG);
}

function saveConfig(cfg) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
}

const MOVE_CONTROLS = ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak'];

class BotManager extends EventEmitter {
  constructor() {
    super();
    this.config = loadConfig();
    this.bot = null;
    this.status = 'offline'; // offline | connecting | online | error
    this.intentionalStop = false;
    this.loggedInSent = false;
    this.registerSent = false;
    this.reconnectTimer = null;
    this.timers = [];
    this.chatQueue = [];
    this.queueBusy = false;
    this.lastSellAt = 0;
    this.eating = false;
    this.lastEatAt = 0;
    this.lastEatWarnAt = 0;
    this.loginWarned = false;
    this.chatHistory = []; // giữ lại để web tải lại trang vẫn thấy chat cũ
    this.startedAt = null;
  }

  // ---------- Config ----------
  publicConfig() {
    const { password, ...rest } = this.config;
    return { ...rest, hasPassword: !!password };
  }

  updateConfig(patch) {
    const old = this.config;
    const next = migrateConfig({ ...old, ...patch });
    // Mật khẩu: trống = giữ nguyên, marker đặc biệt = xoá
    if (patch && patch.password === '__CLEAR__') next.password = '';
    else if (!patch || !patch.password) next.password = old.password || '';
    this.config = next;
    saveConfig(this.config);
    this.emit('config', this.publicConfig());
    // Nếu bot đang online thì áp dụng lại lịch auto sell/anti-afk/order ngay
    if (this.bot && this.status === 'online') this.startTickers();
    this.emitState();
    return this.publicConfig();
  }

  // ---------- Logging / Chat ----------
  log(text, type = 'info') {
    const entry = { time: Date.now(), text: String(text), type };
    console.log(`[bot] ${text}`);
    this.emit('log', entry);
  }

  pushChat(username, text, kind = 'chat') {
    const msg = { time: Date.now(), username, text, kind };
    this.chatHistory.push(msg);
    if (this.chatHistory.length > 300) this.chatHistory.shift();
    this.emit('chat', msg);
  }

  // Hàng đợi chat: cách nhau 400ms để tránh bị server kick vì spam lệnh
  sendChat(text, label) {
    if (!text || !String(text).trim()) return;
    this.chatQueue.push({ text: String(text).trim(), label: label || 'chat' });
    this.pumpQueue();
  }

  async pumpQueue() {
    if (this.queueBusy || !this.bot) return;
    const job = this.chatQueue.shift();
    if (!job) return;
    this.queueBusy = true;
    try {
      this.bot.chat(job.text);
      this.log(`Gửi (${job.label}): ${this.mask(job.text)}`, 'cmd');
    } catch (e) {
      this.log(`Lỗi gửi lệnh/chat: ${e.message}`, 'error');
    }
    setTimeout(() => {
      this.queueBusy = false;
      this.pumpQueue();
    }, 400);
  }

  mask(text) {
    // Che mật khẩu trong log web/terminal
    const pw = this.config.password;
    if (pw && text.includes(pw)) return text.split(pw).join('******');
    return text;
  }

  fillTemplate(tpl, extra = {}) {
    return String(tpl || '')
      .replaceAll('{item}', extra.item ?? '')
      .replaceAll('{amount}', String(extra.amount ?? ''))
      .replaceAll('{price}', String(extra.price ?? ''))
      .replaceAll('{username}', this.config.username || '')
      .replaceAll('{password}', this.config.password || '');
  }

  // ---------- Kết nối ----------
  start() {
    if (this.bot) {
      this.log('Bot đang kết nối/đang online, bỏ qua lệnh kết nối trùng.', 'warn');
      return;
    }
    const cfg = this.config;
    this.intentionalStop = false;
    this.loggedInSent = false;
    this.registerSent = false;
    this.loginWarned = false;
    this.status = 'connecting';
    this.emitState();

    this.log(`Đang kết nối tới ${cfg.host}:${cfg.port} với tên "${cfg.username}"...`, 'info');
    let bot;
    try {
      bot = mineflayer.createBot({
        host: cfg.host,
        port: Number(cfg.port) || 25565,
        username: cfg.username,
        version: cfg.version ? cfg.version : false, // false = tự dò phiên bản
        auth: cfg.auth === 'microsoft' ? 'microsoft' : 'offline'
      });
    } catch (e) {
      this.status = 'error';
      this.log(`Không tạo được bot: ${e.message}`, 'error');
      this.emitState();
      this.scheduleReconnect();
      return;
    }
    this.bot = bot;
    bot._intentionalStop = false;

    bot.once('spawn', () => {
      this.status = 'online';
      this.startedAt = Date.now();
      this.log(`✅ Bot đã vào server KingMC tại ${bot.entity.position}`, 'ok');
      this.startTickers();
      this.emitState();
      this.emitStats();
    });

    bot.on('message', (jsonMsg) => this.handleMessage(jsonMsg));

    bot.on('health', () => this.emitStats());
    bot.on('death', () => {
      this.log('Bot đã chết, đang hồi sinh...', 'warn');
      setTimeout(() => { try { bot.respawn(); } catch (_) {} }, 1500);
    });
    bot.on('respawn', () => {
      this.log('Bot đã hồi sinh.', 'ok');
      this.emitStats();
    });

    bot.on('kicked', (reason) => {
      let text = reason;
      try { text = typeof reason === 'string' ? reason : JSON.stringify(reason); } catch (_) {}
      this.log(`Bị server đá: ${this.stripColors(String(text))}`, 'error');
    });

    bot.on('error', (err) => {
      this.log(`Lỗi bot: ${err.message}`, 'error');
      if (cfg.auth === 'microsoft') {
        this.log('Nếu dùng tài khoản Microsoft, hãy mở terminal server để lấy mã đăng nhập (device code).', 'warn');
      }
    });

    bot.on('end', () => {
      const wasIntentional = this.intentionalStop || bot._intentionalStop;
      this.clearTickers();
      this.bot = null;
      this.chatQueue = [];
      this.status = 'offline';
      this.emitState();
      if (!wasIntentional) {
        this.log('Mất kết nối tới server.', 'error');
        this.scheduleReconnect();
      } else {
        this.log('Đã ngắt kết nối theo yêu cầu.', 'info');
      }
    });
  }

  stop() {
    this.intentionalStop = true;
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    if (this.bot) {
      this.bot._intentionalStop = true;
      try { this.bot.quit('Tắt bot từ web panel'); } catch (_) {}
      this.bot = null;
    }
    this.clearTickers();
    this.status = 'offline';
    this.emitState();
  }

  scheduleReconnect() {
    if (this.intentionalStop || !this.config.autoReconnect) return;
    if (this.reconnectTimer) return;
    const delay = Math.max(2, Number(this.config.reconnectDelaySec) || 5);
    this.log(`Sẽ tự kết nối lại sau ${delay}s...`, 'warn');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.intentionalStop) this.start();
    }, delay * 1000);
  }

  stripColors(text) {
    // mineflayer message.toString() thường đã sạch màu, nhưng phòng hờ mã §
    return text.replace(/§[0-9a-fk-or]/gi, '');
  }

  handleMessage(jsonMsg) {
    let raw = '';
    try { raw = jsonMsg.toString(); } catch (_) { return; }
    raw = this.stripColors(raw).trim();
    if (!raw) return;

    for (const line of raw.split('\n')) {
      const text = line.trim();
      if (!text) continue;
      // Nhận diện người gửi: "<Tên> nội dung" hoặc "[Rank] Tên: nội dung"
      let username = 'Hệ thống';
      let body = text;
      let m = text.match(/^<([^>]{1,32})>\s*(.*)$/);
      if (m) { username = m[1]; body = m[2]; }
      else {
        m = text.match(/^\[[^\]]*\]\s*([A-Za-z0-9_]{2,16}):\s*(.*)$/);
        if (m) { username = m[1]; body = m[2]; }
      }
      // Tin của chính bot gửi từ web đã được hiện sẵn (kind 'self') — bỏ qua bản server phát lại để khỏi trùng
      if (username === this.config.username) continue;
      const kind = username === 'Hệ thống' ? 'system' : 'chat';
      this.pushChat(username, body, kind);
    }

    // --- Tự động đăng nhập KingMC bằng /dn (và /dk nếu chưa đăng ký) ---
    const lower = raw.toLowerCase();
    const pw = this.config.password;
    const needRegister = /(^|\s)\/dk(\s|$)/.test(lower) || lower.includes('/register') || lower.includes('chưa đăng ký') || lower.includes('chua dang ky') || lower.includes('please register');
    const needLogin = /(^|\s)\/dn(\s|$)/.test(lower) || lower.includes('/login') || lower.includes('please login') || lower.includes('đăng nhập') || lower.includes('dang nhap');
    if (needRegister || needLogin) {
      if (!pw) {
        if (!this.loginWarned) {
          this.loginWarned = true;
          this.log('Server yêu cầu đăng nhập nhưng bạn chưa nhập mật khẩu vào panel (ô "Mật khẩu /dn").', 'warn');
        }
      } else if (needRegister && !this.registerSent) {
        this.registerSent = true;
        const cmd = this.fillTemplate(this.config.registerCommand || '/dk {password} {password}');
        this.log(`Phát hiện yêu cầu đăng ký — đang gửi ${cmd.split(' ')[0]}...`, 'warn');
        setTimeout(() => this.sendChat(cmd, 'autologin'), 800);
      } else if (needLogin && !this.loggedInSent) {
        this.loggedInSent = true;
        const cmd = this.fillTemplate(this.config.loginCommand || '/dn {password}');
        this.log(`Phát hiện yêu cầu đăng nhập — đang gửi ${cmd.split(' ')[0]}...`, 'warn');
        setTimeout(() => this.sendChat(cmd, 'autologin'), 800);
      }
    }
    if (lower.includes('đăng nhập thành công') || lower.includes('login successful') || lower.includes('logged in')) {
      this.loggedInSent = true;
      this.registerSent = true;
    }
  }

  // ---------- Túi đồ / chỉ số ----------
  inventorySnapshot() {
    if (!this.bot) return { slots: [], occupied: 0, total: 36, heldItem: null };
    const slots = [];
    let occupied = 0;
    for (let i = 9; i < 45; i++) {
      const item = this.bot.inventory.slots[i];
      if (item) occupied++;
      slots.push(item ? {
        name: item.name,
        displayName: item.displayName || item.name,
        count: item.count
      } : null);
    }
    const held = this.bot.heldItem;
    return {
      slots,
      occupied,
      total: 36,
      heldItem: held ? { name: held.name, displayName: held.displayName || held.name, count: held.count } : null
    };
  }

  emitStats() {
    if (!this.bot || this.status !== 'online') return;
    const bot = this.bot;
    const pos = bot.entity ? bot.entity.position : { x: 0, y: 0, z: 0 };
    const now = Date.now();
    this.emit('stats', {
      health: Math.max(0, Math.round(bot.health || 0)),
      food: Math.max(0, Math.round(bot.food || 0)),
      xpLevel: bot.experience ? bot.experience.level : 0,
      pos: { x: +pos.x.toFixed(1), y: +pos.y.toFixed(1), z: +pos.z.toFixed(1) },
      onlineSec: this.startedAt ? Math.floor((now - this.startedAt) / 1000) : 0,
      inventory: this.inventorySnapshot(),
      eating: this.eating,
      lastEatAt: this.lastEatAt || null
    });
  }

  emitState() {
    this.emit('state', {
      status: this.status,
      username: this.config.username,
      host: this.config.host,
      port: this.config.port,
      uptimeSec: this.startedAt && this.status === 'online' ? Math.floor((Date.now() - this.startedAt) / 1000) : 0
    });
  }

  // ---------- Auto Sell / Tự động ăn / Anti-AFK ----------
  clearTickers() {
    for (const t of this.timers) { clearInterval(t); clearTimeout(t); }
    this.timers = [];
  }

  occupiedSlots() {
    if (!this.bot) return 0;
    let n = 0;
    for (let i = 9; i < 45; i++) if (this.bot.inventory.slots[i]) n++;
    return n;
  }

  doSell(reason) {
    if (!this.bot || this.status !== 'online') return;
    const now = Date.now();
    if (now - this.lastSellAt < 8000) return; // chống spam
    this.lastSellAt = now;
    const tpl = this.config.sellCommand || '/sell';
    if (tpl.includes('{item}')) {
      // Chế độ bán từng loại đồ: /sell diamond, /sell iron_ingot...
      const seen = new Set();
      for (let i = 9; i < 45; i++) {
        const item = this.bot.inventory.slots[i];
        if (item && !seen.has(item.name)) {
          seen.add(item.name);
          const cmd = this.fillTemplate(tpl, { item: item.name });
          this.log(`Auto Sell (${reason}): ${cmd}`, 'cmd');
          this.sendChat(cmd, 'auto-sell');
        }
      }
      if (!seen.size) this.log('Auto Sell: túi đồ trống, không có gì để bán.', 'warn');
    } else {
      // KingMC chỉ có /sell — lệnh này bán toàn bộ đồ đủ điều kiện trong túi
      const cmd = this.fillTemplate(tpl);
      this.log(`Auto Sell (${reason}): ${cmd}`, 'cmd');
      this.sendChat(cmd, 'auto-sell');
    }
  }

  // Tự động ăn: tìm đồ ăn theo độ ưu tiên, cầm lên tay rồi ăn
  async doEat(force = false) {
    if (this.eating || !this.bot || this.status !== 'online') return;
    const bot = this.bot;
    const threshold = Number(this.config.autoEatThreshold) || 14;
    if ((bot.food ?? 20) >= 20) return; // no bụng rồi thì thôi
    if (!force && (bot.food ?? 20) > threshold) return;

    let foodItem = null;
    for (const name of FOOD_PRIORITY) {
      for (let i = 9; i < 45; i++) {
        const item = bot.inventory.slots[i];
        if (item && item.name === name) { foodItem = item; break; }
      }
      if (foodItem) break;
    }
    if (!foodItem) {
      if (Date.now() - this.lastEatWarnAt > 60000) {
        this.lastEatWarnAt = Date.now();
        this.log(`Đói bụng (còn ${bot.food}) nhưng trong túi không có đồ ăn nào!`, 'warn');
      }
      return;
    }

    this.eating = true;
    this.emitStats();
    try {
      await bot.equip(foodItem, 'hand');
      await bot.consume();
      this.lastEatAt = Date.now();
      this.log(`🍗 Đã tự ăn ${foodItem.displayName || foodItem.name} (đói còn ${bot.food}/20)`, 'ok');
    } catch (e) {
      this.log(`Chưa ăn được ${foodItem.name}: ${e.message}`, 'warn');
    } finally {
      this.eating = false;
      this.emitStats();
    }
  }

  startTickers() {
    this.clearTickers();
    if (!this.bot || this.status !== 'online') return;
    const cfg = this.config;

    // Báo chỉ số về web mỗi giây
    this.timers.push(setInterval(() => this.emitStats(), 1000));
    this.emitStats();

    // Chống AFK: nhảy nhẹ + xoay người
    if (cfg.antiAfk) {
      const sec = Math.max(10, Number(cfg.antiAfkSec) || 40);
      this.timers.push(setInterval(() => {
        if (!this.bot) return;
        try {
          this.bot.setControlState('jump', true);
          setTimeout(() => { try { this.bot.setControlState('jump', false); } catch (_) {} }, 350);
          const yaw = (this.bot.entity.yaw || 0) + (Math.random() * 0.6 - 0.3);
          this.bot.look(yaw, 0, false);
        } catch (_) {}
      }, sec * 1000));
    }

    // Auto Sell: hệ thống tự nhận diện túi đầy rồi tự bán (KingMC chỉ có /sell)
    if (cfg.autoSellEnabled && cfg.sellOnFull && cfg.sellCommand) {
      const at = Math.min(36, Math.max(1, Number(cfg.sellOnFullAt) || 34));
      this.timers.push(setInterval(() => {
        if (this.occupiedSlots() >= at) {
          this.log(`🎒 Túi đồ đầy (${this.occupiedSlots()}/36) — tự động bán bằng ${cfg.sellCommand}`, 'warn');
          this.doSell('túi đầy');
        }
      }, 2000));
    }

    // Tự động ăn khi đói (kiểm tra mỗi 3 giây)
    if (cfg.autoEatEnabled) {
      this.timers.push(setInterval(() => { this.doEat(); }, 3000));
    }

    // Lệnh lặp tự động
    for (const ac of cfg.autoCommands || []) {
      if (!ac || !ac.enabled || !ac.command) continue;
      const sec = Math.max(5, Number(ac.intervalSec) || 300);
      this.timers.push(setInterval(() => {
        this.sendChat(ac.command, 'auto-command');
      }, sec * 1000));
    }
  }

  // ---------- Điều khiển từ web ----------
  setMove(control, state) {
    if (!this.bot || !MOVE_CONTROLS.includes(control)) return;
    try { this.bot.setControlState(control, !!state); } catch (_) {}
  }

  swing() {
    if (!this.bot) return;
    try { this.bot.swingArm(); } catch (_) {}
  }

  jumpOnce() {
    if (!this.bot) return;
    try {
      this.bot.setControlState('jump', true);
      setTimeout(() => { try { this.bot.setControlState('jump', false); } catch (_) {} }, 350);
    } catch (_) {}
  }

  respawn() {
    if (!this.bot) return;
    try { this.bot.respawn(); this.log('Đã gửi lệnh hồi sinh từ web.', 'info'); } catch (_) {}
  }
}

module.exports = { BotManager, DEFAULT_CONFIG };
