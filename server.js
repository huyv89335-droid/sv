'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { BotManager } = require('./lib/botManager');

const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

// Mật khẩu bảo vệ panel khi treo trên cloud (đặt biến môi trường PANEL_PASSWORD trên Render/Railway).
// Không đặt thì panel mở tự do (chỉ nên dùng khi chạy ở máy nhà).
const PANEL_PASSWORD = process.env.PANEL_PASSWORD || '';
function panelAuthorized(req) {
  if (!PANEL_PASSWORD) return true;
  const h = (req && req.headers && req.headers.authorization) || '';
  if (!h.startsWith('Basic ')) return false;
  try {
    const decoded = Buffer.from(h.slice(6), 'base64').toString('utf8');
    return decoded.slice(decoded.indexOf(':') + 1) === PANEL_PASSWORD;
  } catch (_) {
    return false;
  }
}
io.use((socket, next) => {
  if (panelAuthorized(socket.request)) next();
  else next(new Error('unauthorized'));
});

const manager = new BotManager();

// --- Cầu nối BotManager -> Socket.IO ---
manager.on('state', (s) => io.emit('state', s));
manager.on('stats', (s) => io.emit('stats', s));
manager.on('chat', (m) => io.emit('chat', m));
manager.on('log', (l) => io.emit('log', l));
manager.on('config', (c) => io.emit('config', c));

app.use(express.json());
app.use((req, res, next) => {
  if (req.path === '/healthz') return next();
  if (panelAuthorized(req)) return next();
  res.set('WWW-Authenticate', 'Basic realm="KingMC Bot Panel"');
  return res.status(401).send('Cần nhập mật khẩu panel (PANEL_PASSWORD).');
});
app.use(express.static(path.join(__dirname, 'public')));

app.get('/healthz', (req, res) => res.json({ ok: true, status: manager.status }));

// API REST (tiện cho cron / kiểm tra nhanh)
app.get('/api/state', (req, res) => {
  if (!panelAuthorized(req)) return res.status(401).json({ ok: false, error: 'unauthorized' });
  res.json({ status: manager.status, config: manager.publicConfig() });
});
app.post('/api/chat', (req, res) => {
  const text = (req.body && req.body.text) || '';
  if (!text.trim()) return res.status(400).json({ ok: false, error: 'Thiếu text' });
  manager.sendChat(text, 'api');
  res.json({ ok: true });
});

io.on('connection', (socket) => {
  // Gửi trạng thái hiện tại cho client vừa vào
  socket.emit('config', manager.publicConfig());
  socket.emit('state', {
    status: manager.status,
    username: manager.config.username,
    host: manager.config.host,
    port: manager.config.port,
    uptimeSec: manager.startedAt && manager.status === 'online' ? Math.floor((Date.now() - manager.startedAt) / 1000) : 0
  });
  socket.emit('chat:history', manager.chatHistory.slice(-150));
  if (manager.bot && manager.status === 'online') {
    // Gửi stats ngay (emitStats chỉ chạy khi online)
    setTimeout(() => manager.emitStats(), 50);
  }

  socket.on('config:save', (patch) => {
    if (!patch || typeof patch !== 'object') return;
    manager.updateConfig(patch);
    socket.emit('config', manager.publicConfig());
  });

  socket.on('bot:connect', () => manager.start());
  socket.on('bot:disconnect', () => manager.stop());
  socket.on('bot:respawn', () => manager.respawn());
  socket.on('bot:swing', () => manager.swing());
  socket.on('bot:jump', () => manager.jumpOnce());
  socket.on('bot:move', ({ control, state } = {}) => manager.setMove(control, state));

  socket.on('chat:send', (text) => {
    const msg = typeof text === 'string' ? text : (text && text.text) || '';
    if (!msg.trim()) return;
    manager.sendChat(msg, 'web');
    // Hiện ngay tin của chính mình trong khung chat web
    manager.pushChat(manager.config.username || 'Bot', msg.replace(/^\//, ''), 'self');
  });

  socket.on('sell:now', () => {
    manager.log('Bán đồ ngay từ web...', 'cmd');
    manager.doSell('thủ công');
  });

  socket.on('bot:eat', () => { manager.doEat(true); });
});

server.listen(PORT, HOST, () => {
  console.log(`\n==============================================`);
  console.log(`  KingMC Bot Panel đang chạy!`);
  console.log(`  Mở trình duyệt tại: http://localhost:${PORT}`);
  console.log(`  Server Minecraft:   ${manager.config.host}:${manager.config.port}`);
  console.log(`==============================================\n`);
});
