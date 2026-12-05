import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

let s3Client: S3Client | null = null;
let bucketEnsured = false;
let corsEnsured = false;

export function isStorageConfigured(): boolean {
  return Boolean(
    process.env.RUSTFS_ENDPOINT?.trim() &&
      process.env.RUSTFS_ACCESS_KEY?.trim() &&
      process.env.RUSTFS_SECRET_KEY?.trim() &&
      process.env.RUSTFS_BUCKET?.trim()
  );
}

export function getBucketName(): string {
  return process.env.RUSTFS_BUCKET?.trim() || 'dialogmachine';
}

export function getRustFsEndpoint(): string {
  return (process.env.RUSTFS_ENDPOINT?.trim() || '').replace(/\/$/, '');
}

function getS3Client(): S3Client {
  if (s3Client) return s3Client;
  const endpoint = getRustFsEndpoint();
  const accessKeyId = process.env.RUSTFS_ACCESS_KEY?.trim();
  const secretAccessKey = process.env.RUSTFS_SECRET_KEY?.trim();
  const region = process.env.RUSTFS_REGION?.trim() || 'us-east-1';

  if (!endpoint || !accessKeyId || !secretAccessKey) {
    throw new Error(
      'RustFS storage is not configured. Please set RUSTFS_ENDPOINT, RUSTFS_BUCKET, RUSTFS_REGION, RUSTFS_ACCESS_KEY, and RUSTFS_SECRET_KEY in Settings > Secrets.'
    );
  }

  s3Client = new S3Client({
    region,
    endpoint,
    forcePathStyle: true,
    // Disable automatic SDK v3 CRC32 checksum headers so browser fetch() PUTs to presigned URLs work cleanly.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });

  return s3Client;
}

export async function ensureRustFsBucket(): Promise<void> {
  if (bucketEnsured) return;
  const client = getS3Client();
  const bucket = getBucketName();
  try {
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
    bucketEnsured = true;
  } catch {
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
    bucketEnsured = true;
  }
}

export async function ensureRustFsBucketCors(): Promise<void> {
  await ensureRustFsBucket();
  if (corsEnsured) return;
  const client = getS3Client();
  const bucket = getBucketName();
  try {
    await client.send(
      new PutBucketCorsCommand({
        Bucket: bucket,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedHeaders: ['*'],
              AllowedMethods: ['GET', 'PUT', 'POST', 'HEAD', 'DELETE'],
              AllowedOrigins: ['*'],
              ExposeHeaders: ['ETag', 'Content-Length', 'x-amz-request-id'],
              MaxAgeSeconds: 3600,
            },
          ],
        },
      })
    );
    corsEnsured = true;
  } catch (err) {
    // Some S3-compatible servers manage CORS globally; log cleanly without failing upload setup.
    corsEnsured = true;
    console.warn('[RustFS CORS Notice]', err instanceof Error ? err.message : err);
  }
}

export async function createPresignedPutUrl(params: {
  key: string;
  contentType?: string;
  expiresInSeconds?: number;
}): Promise<string> {
  await ensureRustFsBucketCors();
  const client = getS3Client();
  const cmd = new PutObjectCommand({
    Bucket: getBucketName(),
    Key: params.key,
    ContentType: params.contentType || 'application/octet-stream',
  });
  return getSignedUrl(client, cmd, { expiresIn: params.expiresInSeconds || 900 });
}

export async function createPresignedGetUrl(params: {
  key: string;
  expiresInSeconds?: number;
}): Promise<string> {
  await ensureRustFsBucket();
  const client = getS3Client();
  const cmd = new GetObjectCommand({
    Bucket: getBucketName(),
    Key: params.key,
  });
  return getSignedUrl(client, cmd, { expiresIn: params.expiresInSeconds || 300 });
}

export async function initiateMultipartUpload(params: {
  key: string;
  contentType?: string;
}): Promise<string> {
  await ensureRustFsBucketCors();
  const client = getS3Client();
  const res = await client.send(
    new CreateMultipartUploadCommand({
      Bucket: getBucketName(),
      Key: params.key,
      ContentType: params.contentType || 'application/octet-stream',
    })
  );
  if (!res.UploadId) {
    throw new Error('RustFS failed to initiate multipart upload.');
  }
  return res.UploadId;
}

export async function createPresignedPartUrls(params: {
  key: string;
  uploadId: string;
  totalParts: number;
  expiresInSeconds?: number;
}): Promise<Array<{ partNumber: number; presignedUrl: string }>> {
  const client = getS3Client();
  const bucket = getBucketName();
  const expiresIn = params.expiresInSeconds || 900;

  const partPromises = Array.from({ length: params.totalParts }, async (_, idx) => {
    const partNumber = idx + 1;
    const cmd = new UploadPartCommand({
      Bucket: bucket,
      Key: params.key,
      UploadId: params.uploadId,
      PartNumber: partNumber,
    });
    const presignedUrl = await getSignedUrl(client, cmd, { expiresIn });
    return { partNumber, presignedUrl };
  });

  return Promise.all(partPromises);
}

export async function completeMultipartUpload(params: {
  key: string;
  uploadId: string;
  parts: Array<{ partNumber: number; etag: string }>;
}): Promise<{ etag?: string }> {
  const client = getS3Client();
  const sortedParts = [...params.parts]
    .sort((a, b) => a.partNumber - b.partNumber)
    .map((p) => ({
      PartNumber: p.partNumber,
      ETag: p.etag.startsWith('"') ? p.etag : `"${p.etag.replace(/^"+|"+$/g, '')}"`,
    }));

  const res = await client.send(
    new CompleteMultipartUploadCommand({
      Bucket: getBucketName(),
      Key: params.key,
      UploadId: params.uploadId,
      MultipartUpload: {
        Parts: sortedParts,
      },
    })
  );
  return { etag: res.ETag };
}

export async function abortMultipartUpload(params: {
  key: string;
  uploadId: string;
}): Promise<void> {
  if (!params.uploadId || !isStorageConfigured()) return;
  try {
    const client = getS3Client();
    await client.send(
      new AbortMultipartUploadCommand({
        Bucket: getBucketName(),
        Key: params.key,
        UploadId: params.uploadId,
      })
    );
  } catch (err) {
    console.error('[RustFS Abort Multipart Error]', err instanceof Error ? err.message : err);
  }
}

export async function headObjectInRustFs(key: string): Promise<{
  contentLength: number;
  contentType: string;
  etag?: string;
}> {
  const client = getS3Client();
  const res = await client.send(
    new HeadObjectCommand({
      Bucket: getBucketName(),
      Key: key,
    })
  );
  return {
    contentLength: Number(res.ContentLength || 0),
    contentType: res.ContentType || 'application/octet-stream',
    etag: res.ETag,
  };
}

export async function putObjectToRustFs(params: {
  key: string;
  body: Buffer | string;
  contentType?: string;
}): Promise<string> {
  await ensureRustFsBucket();
  const client = getS3Client();
  const bucket = getBucketName();
  const buffer = typeof params.body === 'string' ? Buffer.from(params.body, 'utf8') : params.body;

  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: params.key,
      Body: buffer,
      ContentType: params.contentType || 'application/octet-stream',
    })
  );

  return params.key;
}

export async function getObjectFromRustFs(key: string): Promise<{
  buffer: Buffer;
  contentType: string;
}> {
  const client = getS3Client();
  const bucket = getBucketName();
  const resp = await client.send(
    new GetObjectCommand({
      Bucket: bucket,
      Key: key,
    })
  );

  const bytes = await resp.Body?.transformToByteArray();
  if (!bytes) {
    throw new Error(`Object not found in RustFS: ${key}`);
  }

  return {
    buffer: Buffer.from(bytes),
    contentType: resp.ContentType || 'application/octet-stream',
  };
}

export async function deleteObjectFromRustFs(key: string | null | undefined): Promise<void> {
  if (!key || !isStorageConfigured()) return;
  try {
    const client = getS3Client();
    await client.send(
      new DeleteObjectCommand({
        Bucket: getBucketName(),
        Key: key,
      })
    );
  } catch (err) {
    console.error('[RustFS Delete Error]', err instanceof Error ? err.message : err);
  }
}

export async function deletePrefixFromRustFs(prefix: string): Promise<void> {
  if (!prefix || !isStorageConfigured()) return;
  try {
    const client = getS3Client();
    const bucket = getBucketName();
    const listed = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
      })
    );
    const keys = (listed.Contents || [])
      .map((obj) => obj.Key)
      .filter((k): k is string => Boolean(k));
    if (keys.length === 0) return;

    await client.send(
      new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: {
          Objects: keys.map((Key) => ({ Key })),
        },
      })
    );
  } catch (err) {
    console.error('[RustFS Prefix Delete Error]', err instanceof Error ? err.message : err);
  }
}
