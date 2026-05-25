const http = require('http');
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('./middleware/authMiddleware');
const { query } = require('./db');
const adminAccessStore = require('./services/adminAccessStore');

let io = null;
let httpServer = null;

// userId -> socket (ключ всегда Number)
const userSockets = new Map();

function socketUserId(raw) {
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function getUserSocket(userId) {
  const id = socketUserId(userId);
  if (id == null) return null;
  return userSockets.get(id) || null;
}

function initWebSocket(app) {
  httpServer = http.createServer(app);

  const devOrigins =
    process.env.CORS_ORIGINS?.split(',').map((s) => s.trim()).filter(Boolean) ||
    true;

  io = new Server(httpServer, {
    cors: {
      origin: devOrigins,
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  io.use((socket, next) => {
    const { token } = socket.handshake.auth || {};
    if (!token) return next(new Error('No token provided'));

    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      socket.user = {
        id: decoded.userId,
        role: decoded.role,
      };
      return next();
    } catch (err) {
      return next(new Error('Invalid token'));
    }
  });

  io.on('connection', (socket) => {
    const userId = socketUserId(socket.user.id);
    if (userId == null) return;
    userSockets.set(userId, socket);

    socket.on('disconnect', () => {
      if (userSockets.get(userId) === socket) {
        userSockets.delete(userId);
      }
    });

    // Админ просит войти в компанию
    socket.on('admin_enter_request', async ({ companyId, managerUserId }) => {
      try {
        const cid = Number(companyId);
        const mid = socketUserId(managerUserId);
        if (!Number.isFinite(cid) || mid == null) return;

        adminAccessStore.setPending(userId, cid);

        const managerSocket = getUserSocket(mid);
        if (!managerSocket) {
          console.warn('admin_enter_request: менеджер не в сети (userId=%s)', mid);
          return;
        }

        managerSocket.emit('access_request', {
          companyId: cid,
          adminId: userId,
        });
      } catch (err) {
        console.error('admin_enter_request error:', err);
      }
    });

    // Менеджер отвечает
    socket.on('manager_decision', ({ adminId, companyId, approved }) => {
      const aid = socketUserId(adminId);
      const cid = Number(companyId);
      if (aid == null || !Number.isFinite(cid)) return;

      if (approved) {
        adminAccessStore.setApproved(aid, cid);
      } else {
        adminAccessStore.setDenied(aid);
      }

      const adminSocket = getUserSocket(aid);
      if (!adminSocket) {
        console.warn('manager_decision: админ не в сети (userId=%s), статус сохранён для polling', aid);
        return;
      }

      adminSocket.emit('access_response', {
        companyId: cid,
        approved: Boolean(approved),
      });
    });
  });
}

function getHttpServer() {
  if (!httpServer) {
    throw new Error('HTTP server is not initialized. Call initWebSocket first.');
  }
  return httpServer;
}

function emitAccessResponseToAdmin(adminId, companyId, approved) {
  const aid = socketUserId(adminId);
  const cid = Number(companyId);
  if (aid == null || !Number.isFinite(cid)) return false;
  const adminSocket = getUserSocket(aid);
  if (!adminSocket) return false;
  adminSocket.emit('access_response', {
    companyId: cid,
    approved: Boolean(approved),
  });
  return true;
}

module.exports = {
  initWebSocket,
  getHttpServer,
  emitAccessResponseToAdmin,
};


