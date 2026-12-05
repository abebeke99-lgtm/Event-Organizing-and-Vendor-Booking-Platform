import assert from 'node:assert/strict';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { test } from 'node:test';
import {
  createR2ObjectKey,
  createR2Storage,
  getR2Configuration,
  sha256Hex,
} from '../src/lib/r2Storage.js';

const environment = {
  R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  R2_ACCESS_KEY_ID: 'access-key',
  R2_SECRET_ACCESS_KEY: 'secret-key',
  R2_BUCKET_NAME: 'eventhub-private',
};

test('R2 configuration is optional but rejects partial credentials', () => {
  assert.equal(getR2Configuration({}), null);
  assert.throws(() => getR2Configuration({ R2_ACCOUNT_ID: environment.R2_ACCOUNT_ID }), /incomplete/);
  assert.deepEqual(getR2Configuration(environment), environment);
});

test('R2 object keys constrain owner, area, and extension', () => {
  assert.equal(
    createR2ObjectKey('vendor-media', 12, 'image/png', '123e4567-e89b-42d3-a456-426614174000'),
    'vendor-media/12/123e4567-e89b-42d3-a456-426614174000.png',
  );
  assert.throws(() => createR2ObjectKey('../private', 12, 'image/png'), /valid storage area/);
  assert.throws(() => createR2ObjectKey('vendor-media', 12, 'text/html'), /valid storage area/);
});

test('R2 connection check only sends a bucket metadata request', async () => {
  const commands = [];
  const storage = createR2Storage({
    environment,
    client: {
      async send(command) {
        commands.push(command);
        return {};
      },
    },
  });

  await storage.checkBucket();
  assert.equal(commands.length, 1);
  assert.ok(commands[0] instanceof HeadBucketCommand);
  assert.equal(commands[0].input.Bucket, environment.R2_BUCKET_NAME);
  storage.close();
});

test('R2 storage uploads, reads, signs, and deletes without contacting a live account', async () => {
  const commands = [];
  const body = Buffer.from('fake image bytes');
  const client = {
    async send(command) {
      commands.push(command);
      if (command instanceof GetObjectCommand) {
        return {
          Body: { transformToByteArray: async () => body },
          ContentType: 'image/png',
        };
      }
      return {};
    },
  };
  const storage = createR2Storage({
    environment,
    client,
    signUrl: async (_client, command, options) => {
      assert.ok(command instanceof GetObjectCommand);
      assert.equal(command.input.ResponseContentDisposition, 'attachment');
      assert.deepEqual(options, { expiresIn: 300 });
      return 'https://storage.example.test/signed';
    },
  });
  const key = createR2ObjectKey('profile-photos', 17, 'image/png');

  await storage.putObject({ key, body, contentType: 'image/png' });
  assert.equal(commands[0] instanceof PutObjectCommand, true);
  assert.equal(commands[0].input.Metadata.sha256, sha256Hex(body));
  assert.equal(
    await storage.getReadUrl({ key, expiresIn: 300, contentDisposition: 'attachment' }),
    'https://storage.example.test/signed',
  );
  const object = await storage.getObject({ key });
  assert.deepEqual(object.body, body);
  assert.equal(object.contentType, 'image/png');
  await storage.deleteObject({ key });
  assert.equal(commands.at(-1) instanceof DeleteObjectCommand, true);
  await assert.rejects(storage.getReadUrl({ key, expiresIn: 3601 }), /expire within one hour/);
  await assert.rejects(storage.getReadUrl({ key, contentDisposition: 'script' }), /disposition is invalid/);
  storage.close();
});
