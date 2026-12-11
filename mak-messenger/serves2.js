const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] }
});

// ============================================================
//  🛡️ ADMIN — ТВОЙ НИК (никто другой не получит доступ)
// ============================================================
const ADMIN_NICK = 'danil_admin'; // ← поменяй, если хочешь

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// Хранилище
const onlineUsers = {};        // { nick: { nick, name, socketId, muted } }
const bannedUsers = new Set(); // Забаненные ники
const mutedUsers = new Set();  // Заглушённые ники
const messageLog = [];         // Последние 100 сообщений для админа

io.on('connection', (socket) => {
  console.log('🔌 Подключился:', socket.id);

  // ===== РЕГИСТРАЦИЯ =====
  socket.on('register', (data) => {
    const { nick, name } = data;

    // Проверка бана
    if (bannedUsers.has(nick)) {
      socket.emit('banned', {
        message: '🚫 Вы забанены администратором'
      });
      socket.disconnect();
      return;
    }

    onlineUsers[nick] = {
      nick,
      name,
      socketId: socket.id,
      muted: mutedUsers.has(nick),
      joinedAt: Date.now()
    };
    socket.nick = nick;

    io.emit('users_update', Object.values(onlineUsers));
    console.log('✅ Зарегистрирован:', nick);

    // Отправляем админу инфо
    if (nick === ADMIN_NICK) {
      socket.emit('admin_mode', { enabled: true });
      console.log('🛡️ Админ вошёл:', nick);
    }
  });

  // ===== СООБЩЕНИЯ =====
  socket.on('message', (data) => {
    const { to, text, from, name } = data;

    // Заглушённый не может писать
    if (mutedUsers.has(from)) {
      socket.emit('error_msg', { message: '🔇 Вы заглушены администратором' });
      return;
    }

    // Логируем для админа
    messageLog.push({ from, to, text, ts: Date.now() });
    if (messageLog.length > 100) messageLog.shift();

    const target = onlineUsers[to];
    if (target) {
      io.to(target.socketId).emit('message', { from, name, text, ts: Date.now() });
    } else {
      socket.emit('error_msg', { message: `@${to} не в сети` });
    }
  });

  // ============================================================
  //  🛡️ АДМИН-КОМАНДЫ
  // ============================================================
  socket.on('admin_action', (data) => {
    // Проверка: только админ
    if (socket.nick !== ADMIN_NICK) {
      socket.emit('error_msg', { message: '⛔ Нет доступа' });
      return;
    }

    const { action, target, payload } = data;

    // ===== СПИСОК ПОЛЬЗОВАТЕЛЕЙ =====
    if (action === 'list_users') {
      socket.emit('admin_users', {
        users: Object.values(onlineUsers),
        banned: Array.from(bannedUsers),
        muted: Array.from(mutedUsers),
        log: messageLog.slice(-30)
      });
    }

    // ===== КИК (без бана) =====
    if (action === 'kick') {
      const user = onlineUsers[target];
      if (user) {
        io.to(user.socketId).emit('kicked', {
          message: '👢 Вас исключил администратор'
        });
        const s = io.sockets.sockets.get(user.socketId);
        if (s) setTimeout(() => s.disconnect(), 500);
        delete onlineUsers[target];
        io.emit('users_update', Object.values(onlineUsers));
        console.log(`👢 Кик: ${target}`);
      }
    }

    // ===== БАН =====
    if (action === 'ban') {
      bannedUsers.add(target);
      const user = onlineUsers[target];
      if (user) {
        io.to(user.socketId).emit('banned', {
          message: '🚫 Вы забанены администратором'
        });
        const s = io.sockets.sockets.get(user.socketId);
        if (s) setTimeout(() => s.disconnect(), 500);
        delete onlineUsers[target];
        io.emit('users_update', Object.values(onlineUsers));
      }
      console.log(`🚫 Бан: ${target}`);
    }

    // ===== РАЗБАН =====
    if (action === 'unban') {
      bannedUsers.delete(target);
      console.log(`✅ Разбан: ${target}`);
    }

    // ===== ЗАГЛУШИТЬ =====
    if (action === 'mute') {
      mutedUsers.add(target);
      if (onlineUsers[target]) onlineUsers[target].muted = true;
      const user = onlineUsers[target];
      if (user) io.to(user.socketId).emit('muted', { message: '🔇 Вас заглушил админ' });
      io.emit('users_update', Object.values(onlineUsers));
      console.log(`🔇 Мут: ${target}`);
    }

    // ===== РАЗГЛУШИТЬ =====
    if (action === 'unmute') {
      mutedUsers.delete(target);
      if (onlineUsers[target]) onlineUsers[target].muted = false;
      const user = onlineUsers[target];
      if (user) io.to(user.socketId).emit('unmuted', { message: '🔊 Вас разглушили' });
      io.emit('users_update', Object.values(onlineUsers));
      console.log(`🔊 Анмут: ${target}`);
    }

    // ===== ОТПРАВИТЬ ВСЕМ =====
    if (action === 'broadcast') {
      io.emit('broadcast', { text: payload, from: 'Админ' });
      console.log(`📢 Рассылка: ${payload}`);
    }

    // Обновляем админа
    socket.emit('admin_users', {
      users: Object.values(onlineUsers),
      banned: Array.from(bannedUsers),
      muted: Array.from(mutedUsers),
      log: messageLog.slice(-30)
    });
  });

  // ===== ОТКЛЮЧЕНИЕ =====
  socket.on('disconnect', () => {
    if (socket.nick && onlineUsers[socket.nick]) {
      delete onlineUsers[socket.nick];
      io.emit('users_update', Object.values(onlineUsers));
      console.log('❌ Отключился:', socket.nick);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`🌺 Мак-сервер запущен на порту ${PORT}`);
  console.log(`🛡️ Админ: ${ADMIN_NICK}`);
});