import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';

// ---------------------------------------------------------------------------
// Bucket name constant
// ---------------------------------------------------------------------------

export const INGESTION_BUCKET = 'cash-onboarding-ingestion';

// ---------------------------------------------------------------------------
// Client factory
// ---------------------------------------------------------------------------

export interface S3ClientConfig {
  region?: string;
  endpoint?: string;
}

/**
 * Creates an S3Client with configurable region and endpoint.
 * The endpoint option is useful for local testing (e.g. LocalStack).
 */
export function createS3Client(config: S3ClientConfig = {}): S3Client {
  return new S3Client({
    region: config.region ?? 'us-east-1',
    ...(config.endpoint ? { endpoint: config.endpoint, forcePathStyle: true } : {}),
  });
}

// ---------------------------------------------------------------------------
// Default client instance
// ---------------------------------------------------------------------------

let defaultClient: S3Client | undefined;

function getClient(): S3Client {
  if (!defaultClient) {
    defaultClient = createS3Client();
  }
  return defaultClient;
}

/**
 * Replace the default client (useful for testing).
 */
export function setDefaultS3Client(client: S3Client): void {
  defaultClient = client;
}

// ---------------------------------------------------------------------------
// Helper functions
// ---------------------------------------------------------------------------

/**
 * Generates an S3 URI for the given key in the ingestion bucket.
 */
export function generateS3Uri(key: string): string {
  return `s3://${INGESTION_BUCKET}/${key}`;
}

/**
 * Uploads a file to the ingestion bucket and returns the S3 URI.
 */
export async function uploadFile(
  key: string,
  body: Buffer | Uint8Array,
  contentType?: string,
): Promise<string> {
  await getClient().send(
    new PutObjectCommand({
      Bucket: INGESTION_BUCKET,
      Key: key,
      Body: body,
      ...(contentType ? { ContentType: contentType } : {}),
    }),
  );
  return generateS3Uri(key);
}

/**
 * Downloads a file from the ingestion bucket and returns its content as a Buffer.
 */
export async function downloadFile(key: string): Promise<Buffer> {
  const result = await getClient().send(
    new GetObjectCommand({
      Bucket: INGESTION_BUCKET,
      Key: key,
    }),
  );

  if (!result.Body) {
    throw new Error(`Empty response body for key: ${key}`);
  }

  // Body is a Readable stream in Node.js — collect into a Buffer.
  const chunks: Uint8Array[] = [];
  for await (const chunk of result.Body as AsyncIterable<Uint8Array>) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * Checks whether a file exists in the ingestion bucket.
 */
export async function fileExists(key: string): Promise<boolean> {
  try {
    await getClient().send(
      new HeadObjectCommand({
        Bucket: INGESTION_BUCKET,
        Key: key,
      }),
    );
    return true;
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      (err.name === 'NotFound' || err.name === 'NoSuchKey')
    ) {
      return false;
    }
    throw err;
  }
}
