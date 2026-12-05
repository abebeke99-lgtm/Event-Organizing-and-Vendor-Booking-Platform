import { createHash, randomUUID } from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const REQUIRED_SETTINGS = [
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_NAME',
];
const EXTENSIONS_BY_TYPE = Object.freeze({
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/octet-stream': 'dump',
});

export function getR2Configuration(environment = process.env) {
  const configured = REQUIRED_SETTINGS.map((name) => [name, String(environment[name] || '').trim()]);
  if (configured.every(([, value]) => !value)) return null;
  const missing = configured.filter(([, value]) => !value).map(([name]) => name);
  if (missing.length) {
    throw new Error(`Cloudflare R2 configuration is incomplete: ${missing.join(', ')}.`);
  }
  const values = Object.fromEntries(configured);
  if (!/^[a-f\d]{32}$/i.test(values.R2_ACCOUNT_ID)
    || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(values.R2_BUCKET_NAME)) {
    throw new Error('Cloudflare R2 account ID or bucket name is invalid.');
  }
  return values;
}

export function createR2ObjectKey(area, ownerId, contentType, id = randomUUID()) {
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(String(area))
    || !/^[1-9]\d{0,19}$/.test(String(ownerId))
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(id))
    || !EXTENSIONS_BY_TYPE[contentType]) {
    throw new TypeError('A valid storage area, owner, ID, and content type are required.');
  }
  return `${area}/${ownerId}/${id}.${EXTENSIONS_BY_TYPE[contentType]}`;
}

function assertSafeObjectKey(key) {
  if (typeof key !== 'string' || key.length > 512 || key.startsWith('/')
    || key.split('/').some((part) => !part || part === '.' || part === '..')
    || !/^[a-z0-9/_-]+\.(?:pdf|jpg|png|webp|dump|enc)$/i.test(key)) {
    throw new TypeError('The storage object key is invalid.');
  }
}

export function sha256Hex(content) {
  if (!Buffer.isBuffer(content)) throw new TypeError('File contents must be a Buffer.');
  return createHash('sha256').update(content).digest('hex');
}

export function createR2Storage({
  environment = process.env,
  client,
  signUrl = getSignedUrl,
} = {}) {
  const configuration = getR2Configuration(environment);
  if (!configuration) return null;
  const s3Client = client || new S3Client({
    region: 'auto',
    endpoint: `https://${configuration.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: configuration.R2_ACCESS_KEY_ID,
      secretAccessKey: configuration.R2_SECRET_ACCESS_KEY,
    },
  });
  const bucket = configuration.R2_BUCKET_NAME;

  return {
    async checkBucket() {
      await s3Client.send(
        new HeadBucketCommand({ Bucket: bucket }),
        { abortSignal: AbortSignal.timeout(10_000) },
      );
    },
    async putObject({ key, body, contentType }) {
      assertSafeObjectKey(key);
      if (!Buffer.isBuffer(body) || body.length === 0 || !EXTENSIONS_BY_TYPE[contentType]) {
        throw new TypeError('A non-empty file and supported content type are required.');
      }
      await s3Client.send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        Metadata: { sha256: sha256Hex(body) },
      }));
    },
    async getReadUrl({ key, expiresIn = 300, contentDisposition = 'attachment' }) {
      assertSafeObjectKey(key);
      if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > 3600) {
        throw new RangeError('Signed file URLs must expire within one hour.');
      }
      if (!['inline', 'attachment'].includes(contentDisposition)) {
        throw new TypeError('The signed file disposition is invalid.');
      }
      return signUrl(
        s3Client,
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          ResponseContentDisposition: contentDisposition,
        }),
        { expiresIn },
      );
    },
    async getObject({ key }) {
      assertSafeObjectKey(key);
      const response = await s3Client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if (!response.Body || typeof response.Body.transformToByteArray !== 'function') {
        throw new Error('Cloudflare R2 returned an unreadable object body.');
      }
      return {
        body: Buffer.from(await response.Body.transformToByteArray()),
        contentType: response.ContentType || null,
      };
    },
    async deleteObject({ key }) {
      assertSafeObjectKey(key);
      await s3Client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
    close() {
      s3Client.destroy?.();
    },
  };
}
