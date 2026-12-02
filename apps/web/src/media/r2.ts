import "server-only";
import { addAbortSignal, Readable } from "node:stream";
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { HttpError } from "../http.ts";
import type { MediaStore } from "./storage.ts";

export function createR2MediaStore(
  env: NodeJS.ProcessEnv = process.env,
): MediaStore {
  const account = env.R2_ACCOUNT_ID?.trim();
  const bucket = env.R2_BUCKET_NAME?.trim();
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim();
  if (
    !account ||
    !/^[a-f0-9]{32}$/i.test(account) ||
    !bucket ||
    !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) ||
    !accessKeyId ||
    !secretAccessKey
  )
    throw new HttpError(
      503,
      "STORAGE_NOT_CONFIGURED",
      "Private object storage is not configured.",
    );
  const client = new S3Client({
    endpoint: `https://${account}.r2.cloudflarestorage.com`,
    region: "auto",
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
    maxAttempts: 1,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return {
    async putIfAbsent(asset, body) {
      try {
        await client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: asset.objectKey,
            Body: body,
            ContentLength: asset.bytes,
            ContentType: asset.contentType,
            IfNoneMatch: "*",
            CacheControl: "private, no-store",
            Metadata: { sha256: asset.sha256 },
          }),
          { abortSignal: AbortSignal.timeout(60_000) },
        );
      } catch (error) {
        if (httpStatus(error) !== 412) throw error;
      }
    },
    async read(key, signal) {
      try {
        const timeout = AbortSignal.timeout(15_000);
        const object = await client.send(
          new GetObjectCommand({ Bucket: bucket, Key: key }),
          {
            abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          },
        );
        if (!(object.Body instanceof Readable))
          throw new Error("The object response has no readable stream.");
        return {
          bytes: object.ContentLength ?? 0,
          contentType: object.ContentType ?? "",
          sha256: object.Metadata?.sha256 ?? "",
          body: timedStream(object.Body, signal),
        };
      } catch (error) {
        if (httpStatus(error) === 404) return null;
        throw error;
      }
    },
  };
}

function httpStatus(error: unknown) {
  return (error as { $metadata?: { httpStatusCode?: number } } | undefined)
    ?.$metadata?.httpStatusCode;
}

async function* timedStream(
  body: Readable,
  signal?: AbortSignal,
): AsyncIterable<Uint8Array> {
  if (signal) addAbortSignal(signal, body);
  const timeout = setTimeout(
    () => body.destroy(new Error("The object read timed out.")),
    60_000,
  );
  try {
    for await (const chunk of body) {
      if (!(chunk instanceof Uint8Array))
        throw new Error("The object stream contains invalid bytes.");
      yield chunk;
    }
  } finally {
    clearTimeout(timeout);
    body.destroy();
  }
}
