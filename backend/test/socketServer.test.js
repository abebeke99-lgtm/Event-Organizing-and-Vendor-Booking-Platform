import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { io as createClient } from 'socket.io-client';
import { hashToken } from '../src/lib/authFlow.js';
import { createSocketServer } from '../src/lib/socketServer.js';

async function createTestServer() {
  const sessions = new Map([
    [hashToken('organizer-one'), { id: '1', role: 'organizer' }],
    [hashToken('organizer-two'), { id: '2', role: 'organizer' }],
  ]);
  const database = {
    async query(sql, values = []) {
      if (sql.includes('FROM user_sessions') || sql.includes('FROM admin_sessions')) {
        return { rows: sessions.has(values[0]) ? [sessions.get(values[0])] : [], rowCount: 1 };
      }
      if (sql.includes('SELECT e.id FROM events')) {
        return {
          rows: String(values[0]) === '10' && String(values[2]) === '1' ? [{ id: 10 }] : [],
          rowCount: 1,
        };
      }
      throw new Error('Unexpected socket test query.');
    },
  };
  const server = createServer();
  const io = createSocketServer(server, {
    database,
    environment: { NODE_ENV: 'test', WEB_ORIGIN: 'http://127.0.0.1:5173' },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, io, url: `http://127.0.0.1:${server.address().port}` };
}

function connect(url, token) {
  return createClient(url, {
    transports: ['websocket'],
    reconnection: false,
    ...(token ? { extraHeaders: { Cookie: `platform_session=${token}` } } : {}),
  });
}

test('Socket.IO rejects connections without a valid authenticated session', async (t) => {
  const { io, url } = await createTestServer();
  t.after(() => new Promise((resolve) => io.close(resolve)));
  const client = connect(url);
  t.after(() => client.disconnect());

  const [error] = await once(client, 'connect_error');
  assert.equal(error.message, 'Authentication required.');
});

test('Socket.IO isolates user notifications and authorizes event rooms', async (t) => {
  const { io, url } = await createTestServer();
  t.after(() => new Promise((resolve) => io.close(resolve)));
  const organizerOne = connect(url, 'organizer-one');
  const organizerTwo = connect(url, 'organizer-two');
  t.after(() => {
    organizerOne.disconnect();
    organizerTwo.disconnect();
  });
  await Promise.all([once(organizerOne, 'connect'), once(organizerTwo, 'connect')]);

  const notification = once(organizerOne, 'notification:new');
  let secondUserReceivedNotification = false;
  organizerTwo.once('notification:new', () => { secondUserReceivedNotification = true; });
  io.to('user:1').emit('notification:new', { notificationId: '44' });
  assert.deepEqual((await notification)[0], { notificationId: '44' });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(secondUserReceivedNotification, false);

  const authorized = await new Promise((resolve) => {
    organizerOne.emit('event:join', { eventId: '10' }, resolve);
  });
  assert.deepEqual(authorized, { ok: true, eventId: '10' });
  const unauthorized = await new Promise((resolve) => {
    organizerTwo.emit('event:join', { eventId: '10' }, resolve);
  });
  assert.deepEqual(unauthorized, { ok: false, error: 'You are not authorized to join this event.' });
});
