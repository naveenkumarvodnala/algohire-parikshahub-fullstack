import {
  CreateBucketCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client, S3ServiceException,
} from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';

const store = new S3Client({
  endpoint: process.env.MINIO_ENDPOINT ?? 'http://localhost:9000',
  region: 'us-east-1',
  forcePathStyle: true,
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
  credentials: {
    accessKeyId: process.env.MINIO_ACCESS_KEY ?? 'demoaccess',
    secretAccessKey: process.env.MINIO_SECRET_KEY ?? 'demoaccess123',
  },
});
const Bucket = 'parikshahub';
const timeout = () => ({ abortSignal: AbortSignal.timeout(20000) });
let ready: Promise<void> | undefined;

function ensureBucket() {
  ready ??= (async () => {
    try {
      await store.send(new HeadBucketCommand({ Bucket }), timeout());
      return;
    } catch (error) {
      if (!(error instanceof S3ServiceException) || error.$metadata.httpStatusCode !== 404) throw error;
    }
    try {
      await store.send(new CreateBucketCommand({ Bucket }), timeout());
    } catch (error) {
      if (!(error instanceof S3ServiceException) || error.$metadata.httpStatusCode !== 409) throw error;
      await store.send(new HeadBucketCommand({ Bucket }), timeout());
    }
  })().catch(error => { ready = undefined; throw error; });
  return ready;
}

export async function putObject(Key: string, Body: Buffer, ContentType: string) {
  await ensureBucket();
  await store.send(new PutObjectCommand({ Bucket, Key, Body, ContentType }), timeout());
}

export async function getObject(Key: string) {
  const result = await store.send(new GetObjectCommand({ Bucket, Key }), timeout());
  if (!(result.Body instanceof Readable)) throw new Error('Object stream is missing');
  return result.Body;
}

export async function objectBytes(key: string) {
  const stream = await getObject(key);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}
