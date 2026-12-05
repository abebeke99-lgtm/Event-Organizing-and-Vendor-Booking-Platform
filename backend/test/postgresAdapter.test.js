import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeDatabaseAdapter, pool } from '../src/db.js';
import { createPostgresAdapter } from '../src/lib/postgresAdapter.js';

function createPool() {
  const statements = [];
  let releaseCount = 0;
  const client = {
    async query(text, values) {
      statements.push({ text, values });
      return { command: text.split(' ')[0], rowCount: 1, rows: [{ id: '1' }] };
    },
    release() {
      releaseCount += 1;
    },
  };
  return {
    statements,
    client,
    get releaseCount() {
      return releaseCount;
    },
    async query(text, values) {
      statements.push({ text, values });
      return { command: 'SELECT', rowCount: 1, rows: [{ id: '1' }] };
    },
    async connect() {
      return client;
    },
  };
}

test('PostgreSQL adapter passes parameterized query results through without MySQL tuple coercion', async () => {
  const pool = createPool();
  const database = createPostgresAdapter(pool);
  const result = await database.query('SELECT $1::integer AS id', [1]);

  assert.deepEqual(result.rows, [{ id: '1' }]);
  assert.equal(result.rowCount, 1);
  assert.deepEqual(pool.statements[0], { text: 'SELECT $1::integer AS id', values: [1] });
  await assert.rejects(
    database.query('SELECT $1', 'not-an-array'),
    /parameters must be provided as an array/,
  );
});

test('PostgreSQL adapter preserves native JSON existence operators and positional parameters', async () => {
  const pool = createPool();
  const database = createPostgresAdapter(pool);
  const sql = 'SELECT payload ? $1::text AS has_key FROM documents';

  await database.query(sql, ['title']);

  assert.deepEqual(pool.statements[0], {
    text: sql,
    values: ['title'],
  });
});

test('database normalization wraps frozen PostgreSQL adapters without mutating them', async () => {
  const rawAdapter = Object.freeze(createPostgresAdapter(createPool()));
  const database = normalizeDatabaseAdapter(rawAdapter);
  const result = await database.query('SELECT $1::integer AS id', [1]);

  assert.notStrictEqual(database, rawAdapter);
  assert.strictEqual(normalizeDatabaseAdapter(rawAdapter), database);
  assert.equal(Object.isFrozen(rawAdapter), true);
  assert.deepEqual(result.rows, [{ id: '1' }]);
  assert.equal(result.rowCount, 1);
});

test('database normalization does not retry PostgreSQL errors with legacy placeholders', async () => {
  const sqlError = Object.assign(new Error('syntax error at or near "::"'), { code: '42601' });
  const statements = [];
  const database = normalizeDatabaseAdapter(Object.freeze(createPostgresAdapter({
    async connect() {
      return {
        async query(text, values) {
          statements.push({ text, values });
          throw sqlError;
        },
        release() {},
      };
    },
  })));
  const sql = 'SELECT $1::date AS selected_date';

  await assert.rejects(database.query(sql, ['2026-01-01']), (error) => error === sqlError);
  assert.deepEqual(statements, [{ text: sql, values: ['2026-01-01'] }]);
});

test('PostgreSQL adapter records failed SQL without recording bound parameter values', async () => {
  const failure = Object.assign(new Error('column does not exist'), { code: '42703' });
  const sql = 'SELECT secret_column FROM users WHERE id = $1';
  const database = createPostgresAdapter({
    async connect() {
      return {
        async query() {
          throw failure;
        },
        release() {},
      };
    },
  });

  await assert.rejects(database.query(sql, ['private-value']), (error) => error === failure);
  const { getFailedPostgresQuery } = await import('../src/lib/postgresAdapter.js');
  assert.equal(getFailedPostgresQuery(failure), sql);
  assert.equal(getFailedPostgresQuery(failure).includes('private-value'), false);
});

test('database normalization leaves the shared PostgreSQL pool proxy intact', () => {
  assert.strictEqual(normalizeDatabaseAdapter(pool), pool);
});

test('PostgreSQL adapter retries transient read failures but not writes or SQL errors', async () => {
  const connectionFailure = Object.assign(new Error('Connection terminated unexpectedly'), { code: 'ECONNRESET' });
  const brokenPool = createPool();
  const brokenReleases = [];
  let connectionCount = 0;
  const retryDelays = [];
  brokenPool.connect = async () => {
    connectionCount += 1;
    return {
      async query() {
        if (connectionCount < 3) throw connectionFailure;
        return { command: 'SELECT', rowCount: 1, rows: [{ id: '1' }] };
      },
      release(error) {
        brokenReleases.push(error);
      },
    };
  };
  const result = await createPostgresAdapter(brokenPool, {
    sleep: async (milliseconds) => retryDelays.push(milliseconds),
  }).query('SELECT 1');
  assert.deepEqual(result.rows, [{ id: '1' }]);
  assert.equal(connectionCount, 3);
  assert.deepEqual(retryDelays, [250, 500]);
  assert.deepEqual(brokenReleases, [connectionFailure, connectionFailure, undefined]);

  const writePool = createPool();
  const writeReleases = [];
  let writeAttempts = 0;
  writePool.connect = async () => ({
    async query() {
      writeAttempts += 1;
      throw connectionFailure;
    },
    release(error) {
      writeReleases.push(error);
    },
  });
  await assert.rejects(
    createPostgresAdapter(writePool).query('INSERT INTO documents (id) VALUES ($1)', [1]),
    (error) => error === connectionFailure,
  );
  assert.equal(writeAttempts, 1);
  assert.deepEqual(writeReleases, [connectionFailure]);

  const lockedReadPool = createPool();
  let lockedReadAttempts = 0;
  lockedReadPool.connect = async () => ({
    async query() {
      lockedReadAttempts += 1;
      throw connectionFailure;
    },
    release() {},
  });
  await assert.rejects(
    createPostgresAdapter(lockedReadPool).query('SELECT id FROM documents FOR UPDATE'),
    (error) => error === connectionFailure,
  );
  assert.equal(lockedReadAttempts, 1);

  const sqlFailure = Object.assign(new Error('syntax error'), { code: '42601' });
  const healthyPool = createPool();
  const healthyReleases = [];
  let sqlAttempts = 0;
  healthyPool.client.release = (error) => healthyReleases.push(error);
  healthyPool.client.query = async () => {
    sqlAttempts += 1;
    throw sqlFailure;
  };
  await assert.rejects(createPostgresAdapter(healthyPool).query('SELECT FROM'), (error) => error === sqlFailure);
  assert.equal(sqlAttempts, 1);
  assert.deepEqual(healthyReleases, [undefined]);
});

test('PostgreSQL adapter commits and releases a successful transaction', async () => {
  const pool = createPool();
  const database = createPostgresAdapter(pool);
  const value = await database.inTransaction(async (transaction) => {
    const result = await transaction.query('INSERT INTO users (full_name) VALUES ($1) RETURNING id', ['User']);
    return result.rows[0].id;
  });

  assert.equal(value, '1');
  assert.deepEqual(pool.statements.map(({ text }) => text), [
    'BEGIN',
    'INSERT INTO users (full_name) VALUES ($1) RETURNING id',
    'COMMIT',
  ]);
  assert.equal(pool.releaseCount, 1);
});

test('PostgreSQL adapter rolls back and releases when a transaction fails', async () => {
  const pool = createPool();
  const database = createPostgresAdapter(pool);
  const failure = new Error('transaction failed');

  await assert.rejects(database.inTransaction(async () => {
    throw failure;
  }), (error) => error === failure);
  assert.deepEqual(pool.statements.map(({ text }) => text), ['BEGIN', 'ROLLBACK']);
  assert.equal(pool.releaseCount, 1);
});

test('PostgreSQL adapter destroys transaction clients after connection failures', async () => {
  const pool = createPool();
  const connectionFailure = Object.assign(new Error('Connection terminated unexpectedly'), { code: 'ECONNRESET' });
  const releases = [];
  pool.client.release = (error) => releases.push(error);
  pool.client.query = async (text, values) => {
    pool.statements.push({ text, values });
    if (text === 'SELECT 1') throw connectionFailure;
    return { command: text.split(' ')[0], rowCount: 0, rows: [] };
  };
  const database = createPostgresAdapter(pool);

  await assert.rejects(database.inTransaction((transaction) => transaction.query('SELECT 1')), (error) => error === connectionFailure);
  assert.deepEqual(releases, [connectionFailure]);
});

test('PostgreSQL adapter destroys transaction clients when rollback itself fails', async () => {
  const pool = createPool();
  const rollbackFailure = Object.assign(new Error('rollback failed'), { code: 'XX000' });
  const releases = [];
  pool.client.release = (error) => releases.push(error);
  pool.client.query = async (text, values) => {
    pool.statements.push({ text, values });
    if (text === 'ROLLBACK') throw rollbackFailure;
    return { command: text.split(' ')[0], rowCount: 0, rows: [] };
  };
  const database = createPostgresAdapter(pool);

  await assert.rejects(database.inTransaction(() => {
    throw new Error('transaction body failed');
  }), AggregateError);
  assert.deepEqual(releases, [rollbackFailure]);
});

test('PostgreSQL adapter isolates nested transactions with savepoints', async () => {
  const pool = createPool();
  const database = createPostgresAdapter(pool);
  await database.inTransaction(async (transaction) => {
    await transaction.query('SELECT $1', [1]);
    await assert.rejects(transaction.inTransaction(async (nested) => {
      await nested.query('SELECT $1', [2]);
      throw new Error('rollback nested unit');
    }), /rollback nested unit/);
    await transaction.query('SELECT $1', [3]);
  });

  assert.deepEqual(pool.statements.map(({ text }) => text), [
    'BEGIN',
    'SELECT $1',
    'SAVEPOINT eventhub_sp_1',
    'SELECT $1',
    'ROLLBACK TO SAVEPOINT eventhub_sp_1',
    'RELEASE SAVEPOINT eventhub_sp_1',
    'SELECT $1',
    'COMMIT',
  ]);
  assert.equal(pool.releaseCount, 1);
});
