import { Server } from 'socket.io';
import pg from 'pg';
import { hashToken } from './authFlow.js';
import { createPostgresPoolConfig } from './postgresConfig.js';

const SOCKET_NOTIFICATION_CHANNEL = 'eventhub_notification';
const { Client } = pg;

function getNotificationFailureCode(error) {
  const code = error?.code;
  return typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code) ? code : 'UNKNOWN';
}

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

export async function listenForPostgresNotifications(io, {
  environment = process.env,
  clientFactory = () => {
    const config = createPostgresPoolConfig(environment, { purpose: 'migration' });
    return new Client({
      connectionString: config.connectionString,
      ...(config.ssl ? { ssl: config.ssl } : {}),
      connectionTimeoutMillis: config.connectionTimeoutMillis,
      keepAlive: config.keepAlive,
      keepAliveInitialDelayMillis: config.keepAliveInitialDelayMillis,
      application_name: 'eventhub-notification-listener',
    });
  },
  logger = console,
  retryDelayMs = 1000,
} = {}) {
  if (typeof io?.to !== 'function') {
    throw new TypeError('A Socket.IO server is required.');
  }
  if (typeof clientFactory !== 'function') {
    throw new TypeError('A PostgreSQL notification client factory is required.');
  }
  if (!Number.isFinite(retryDelayMs) || retryDelayMs <= 0 || retryDelayMs > 30_000) {
    throw new RangeError('PostgreSQL notification retry delay must be between 0 and 30000 milliseconds.');
  }

  let client = null;
  let clientErrorHandler = null;
  let reconnectTimer = null;
  let reconnectDelay = retryDelayMs;
  let stopping = false;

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

  const scheduleReconnect = () => {
    if (stopping || reconnectTimer) return;
    const delay = reconnectDelay;
    reconnectDelay = Math.min(reconnectDelay * 2, 30_000);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connect().catch((error) => {
        logger.error('PostgreSQL notification listener reconnect failed:', getNotificationFailureCode(error));
        scheduleReconnect();
      });
    }, delay);
    reconnectTimer.unref?.();
  };

  const connect = async () => {
    if (stopping) return;
    const nextClient = clientFactory();
    const onClientError = (error) => {
      if (client !== nextClient) return;
      client = null;
      clientErrorHandler = null;
      nextClient.removeListener('notification', onNotification);
      logger.error('PostgreSQL notification listener connection failed:', getNotificationFailureCode(error));
      scheduleReconnect();
      void nextClient.end().catch((endError) => {
        logger.error('PostgreSQL notification listener close failed:', getNotificationFailureCode(endError));
      });
    };
    nextClient.on('notification', onNotification);
    nextClient.on('error', onClientError);
    try {
      await nextClient.connect();
      await nextClient.query(`LISTEN ${SOCKET_NOTIFICATION_CHANNEL}`);
      if (stopping) {
        nextClient.removeListener('notification', onNotification);
        await nextClient.end();
        nextClient.removeListener('error', onClientError);
        return;
      }
      client = nextClient;
      clientErrorHandler = onClientError;
      reconnectDelay = retryDelayMs;
    } catch (error) {
      nextClient.removeListener('notification', onNotification);
      try {
        await nextClient.end();
      } catch (endError) {
        logger.error('PostgreSQL notification listener close failed:', getNotificationFailureCode(endError));
      } finally {
        nextClient.removeListener('error', onClientError);
      }
      throw error;
    }
  }

  await connect();

  return async () => {
    stopping = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    const activeClient = client;
    const activeErrorHandler = clientErrorHandler;
    client = null;
    clientErrorHandler = null;
    if (!activeClient) return;
    activeClient.removeListener('notification', onNotification);
    try {
      await activeClient.query(`UNLISTEN ${SOCKET_NOTIFICATION_CHANNEL}`);
    } finally {
      try {
        await activeClient.end();
      } finally {
        if (activeErrorHandler) activeClient.removeListener('error', activeErrorHandler);
      }
    }
  };
}
