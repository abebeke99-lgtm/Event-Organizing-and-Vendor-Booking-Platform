import { Server } from 'socket.io';
import { hashToken } from './authFlow.js';

const SOCKET_NOTIFICATION_CHANNEL = 'eventhub_notification';

function parseCookies(header = '') {
  const cookies = new Map();
  for (const part of String(header).split(';')) {
    const separator = part.indexOf('=');
    if (separator <= 0) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    try {
      cookies.set(name, decodeURIComponent(value));
    } catch {
      continue;
    }
  }
  return cookies;
}

function isValidEventId(value) {
  return /^[1-9]\d{0,19}$/.test(String(value ?? ''));
}

function buildAllowedOrigins(environment) {
  const configured = String(environment.WEB_ORIGIN || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  const production = environment.NODE_ENV === 'production'
    ? ['https://infobekele.netlify.app']
    : [];
  const development = environment.NODE_ENV === 'production'
    ? []
    : ['http://127.0.0.1:5173', 'http://localhost:5173'];
  return new Set([...configured, ...production, ...development]);
}

async function authenticateSocket(database, socket) {
  const cookies = parseCookies(socket.handshake.headers.cookie);
  const credentials = [
    { token: cookies.get('platform_session'), table: 'user_sessions', adminOnly: false },
    { token: cookies.get('admin_session'), table: 'admin_sessions', adminOnly: true },
  ].filter(({ token }) => token);

  for (const credential of credentials) {
    const result = await database.query(
      `SELECT u.id,
              CASE WHEN BOOL_OR(r.is_admin OR LOWER(r.name) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin')) THEN 'admin'
                   WHEN BOOL_OR(LOWER(r.name) IN (
                     'provider', 'organizer', 'event organizer', 'event_organizer',
                     'event-organizer', 'vendor'
                   )) THEN 'provider'
                   ELSE 'customer' END AS role
       FROM ${credential.table} s
       JOIN users u ON u.id = s.user_id
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
       WHERE s.token_hash = $1 AND s.expires_at > NOW()
         AND u.status = 'active'
         AND (u.email_verified = TRUE OR r.is_admin = TRUE
           OR LOWER(r.name) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin'))
         AND r.is_active = TRUE
         AND ($2::boolean = FALSE OR r.is_admin = TRUE
           OR LOWER(r.name) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin'))
       GROUP BY u.id
       LIMIT 1`,
      [hashToken(credential.token), credential.adminOnly],
    );
    if (result.rows[0]) return result.rows[0];
  }
  return null;
}

export function createSocketServer(httpServer, {
  database,
  environment = process.env,
  ServerClass = Server,
} = {}) {
  if (!database || typeof database.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required for Socket.IO authentication.');
  }
  const allowedOrigins = buildAllowedOrigins(environment);
  const io = new ServerClass(httpServer, {
    cors: { origin: [...allowedOrigins], credentials: true, methods: ['GET', 'POST'] },
    allowRequest(request, callback) {
      const origin = request.headers.origin;
      callback(null, !origin || allowedOrigins.has(origin));
    },
  });

  io.use(async (socket, next) => {
    try {
      const user = await authenticateSocket(database, socket);
      if (!user) return next(new Error('Authentication required.'));
      socket.data.user = { id: String(user.id), role: user.role };
      return next();
    } catch (error) {
      console.error('Socket authentication failed due to a database error.');
      return next(new Error('Authentication service unavailable.'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;
    socket.join(`user:${user.id}`);

    socket.on('event:join', async (payload, acknowledge) => {
      const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
      const eventId = payload?.eventId;
      if (!isValidEventId(eventId)) {
        respond({ ok: false, error: 'A valid event ID is required.' });
        return;
      }
      try {
        const access = await database.query(
          `SELECT e.id FROM events e
           WHERE e.id = $1 AND (
             $2 = 'admin'
             OR ($2 = 'organizer' AND e.organizer_id = $3)
             OR ($2 = 'vendor' AND EXISTS (
               SELECT 1 FROM bookings b
               JOIN vendor_profiles vp ON vp.id = b.vendor_id
               WHERE b.event_id = e.id AND vp.user_id = $3
                 AND vp.verification_status = 'verified'
                 AND b.status NOT IN ('rejected', 'cancelled')
             ))
           )
           LIMIT 1`,
          [String(eventId), user.role, user.id],
        );
        if (!access.rows.length) {
          respond({ ok: false, error: 'You are not authorized to join this event.' });
          return;
        }
        await socket.join(`event:${eventId}`);
        respond({ ok: true, eventId: String(eventId) });
      } catch {
        respond({ ok: false, error: 'Event access could not be verified.' });
      }
    });

    socket.on('event:leave', (payload, acknowledge) => {
      const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
      const eventId = payload?.eventId;
      if (!isValidEventId(eventId)) {
        respond({ ok: false, error: 'A valid event ID is required.' });
        return;
      }
      void socket.leave(`event:${eventId}`);
      respond({ ok: true, eventId: String(eventId) });
    });
  });

  return io;
}

export async function listenForPostgresNotifications(pool, io) {
  if (!pool || typeof pool.connect !== 'function' || typeof io?.to !== 'function') {
    throw new TypeError('A PostgreSQL pool and Socket.IO server are required.');
  }
  const client = await pool.connect();
  const onNotification = (notification) => {
    if (notification.channel !== SOCKET_NOTIFICATION_CHANNEL) return;
    try {
      const payload = JSON.parse(notification.payload);
      if (!/^[1-9]\d{0,19}$/.test(String(payload.userId))
        || !/^[1-9]\d{0,19}$/.test(String(payload.notificationId))) return;
      io.to(`user:${payload.userId}`).emit('notification:new', {
        notificationId: String(payload.notificationId),
      });
    } catch {
      console.error('A PostgreSQL notification event could not be decoded.');
    }
  };
  try {
    await client.query(`LISTEN ${SOCKET_NOTIFICATION_CHANNEL}`);
    client.on('notification', onNotification);
  } catch (error) {
    client.release();
    throw error;
  }

  return async () => {
    client.removeListener('notification', onNotification);
    try {
      await client.query(`UNLISTEN ${SOCKET_NOTIFICATION_CHANNEL}`);
    } finally {
      client.release();
    }
  };
}
