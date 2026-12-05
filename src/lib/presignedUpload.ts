import { apiRequest, getAuthToken } from './api.ts';
import type { KbDocument } from '../types.ts';

export interface PresignedUploadProgress {
  stage: 'presigning' | 'uploading' | 'indexing';
  currentChunk: number;
  totalChunks: number;
  percent: number;
  transport: 'direct-rustfs' | 'presigned-chunk-relay';
}

interface PresignKbResponse {
  docId: string;
  storageKey: string;
  mode: 'single' | 'multipart';
  uploadId?: string;
  partSize: number;
  totalParts: number;
  presignedUrl?: string;
  parts?: Array<{ partNumber: number; presignedUrl: string }>;
}

async function uploadToPresignedUrl(params: {
  presignedUrl: string;
  body: Blob;
  contentType?: string;
}): Promise<{ etag?: string; transport: 'direct-rustfs' | 'presigned-chunk-relay' }> {
  const { presignedUrl, body, contentType } = params;
  const isMixedContentBlocked =
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    presignedUrl.toLowerCase().startsWith('http://');

  if (!isMixedContentBlocked) {
    try {
      const headers: Record<string, string> = {};
      if (contentType) {
        headers['Content-Type'] = contentType;
      }
      const res = await fetch(presignedUrl, {
        method: 'PUT',
        headers,
        body,
      });
      if (res.ok) {
        return {
          etag: res.headers.get('etag') || undefined,
          transport: 'direct-rustfs',
        };
      }
      // If RustFS rejects direct browser preflight/header, fall through only for network/CORS errors;
      // HTTP 4xx/5xx from RustFS itself should surface cleanly.
      const errText = await res.text().catch(() => '');
      throw new Error(`RustFS presigned upload failed (${res.status}): ${errText.slice(0, 140)}`);
    } catch (err) {
      // TypeError indicates browser CORS / network block — fallback to presigned single-chunk relay
      if (!(err instanceof TypeError)) {
        throw err;
      }
    }
  }

  const token = getAuthToken();
  const relayHeaders = new Headers();
  if (token) {
    relayHeaders.set('Authorization', `Bearer ${token}`);
  }
  relayHeaders.set('Content-Type', 'application/octet-stream');
  relayHeaders.set('x-presigned-url', presignedUrl);
  if (contentType) {
    relayHeaders.set('x-chunk-content-type', contentType);
  }

  const relayRes = await fetch('/api/storage/relay-presigned', {
    method: 'PUT',
    headers: relayHeaders,
    body,
  });

  if (!relayRes.ok) {
    let errMsg = `Presigned chunk upload failed (${relayRes.status})`;
    try {
      const parsed = await relayRes.json();
      if (parsed?.error) errMsg = String(parsed.error);
    } catch {
      // ignore non-json
    }
    throw new Error(errMsg);
  }

  const data = (await relayRes.json()) as { ok: boolean; etag?: string };
  return {
    etag: data.etag,
    transport: 'presigned-chunk-relay',
  };
}

export async function uploadKbDocumentPresigned(params: {
  kbId: string;
  file: File;
  docName: string;
  chunkSize: number;
  chunkOverlap: number;
  onProgress?: (progress: PresignedUploadProgress) => void;
}): Promise<KbDocument> {
  const { kbId, file, docName, chunkSize, chunkOverlap, onProgress } = params;
  const mimeType = file.type || 'application/octet-stream';

  onProgress?.({
    stage: 'presigning',
    currentChunk: 0,
    totalChunks: 1,
    percent: 4,
    transport: 'direct-rustfs',
  });

  const presign = await apiRequest<PresignKbResponse>(`/api/kb/${kbId}/uploads/presign`, {
    method: 'POST',
    body: JSON.stringify({
      filename: docName || file.name,
      fileSize: file.size,
      mimeType,
    }),
  });

  let transportUsed: 'direct-rustfs' | 'presigned-chunk-relay' = 'direct-rustfs';
  const uploadedParts: Array<{ partNumber: number; etag: string }> = [];

  try {
    if (presign.mode === 'single') {
      if (!presign.presignedUrl) {
        throw new Error('Server did not return a presigned upload URL.');
      }
      onProgress?.({
        stage: 'uploading',
        currentChunk: 1,
        totalChunks: 1,
        percent: 25,
        transport: transportUsed,
      });
      const result = await uploadToPresignedUrl({
        presignedUrl: presign.presignedUrl,
        body: file,
        contentType: mimeType,
      });
      transportUsed = result.transport;
      onProgress?.({
        stage: 'uploading',
        currentChunk: 1,
        totalChunks: 1,
        percent: 82,
        transport: transportUsed,
      });
    } else {
      const partEntries = presign.parts || [];
      const totalParts = partEntries.length;

      for (let idx = 0; idx < totalParts; idx++) {
        const part = partEntries[idx];
        const start = idx * presign.partSize;
        const end = Math.min(start + presign.partSize, file.size);
        const sliceBlob = file.slice(start, end);

        onProgress?.({
          stage: 'uploading',
          currentChunk: idx + 1,
          totalChunks: totalParts,
          percent: Math.round(10 + ((idx / Math.max(1, totalParts)) * 75)),
          transport: transportUsed,
        });

        const result = await uploadToPresignedUrl({
          presignedUrl: part.presignedUrl,
          body: sliceBlob,
        });
        transportUsed = result.transport;

        if (!result.etag) {
          throw new Error(
            `RustFS did not expose an ETag header for uploaded chunk #${part.partNumber}.`
          );
        }

        uploadedParts.push({
          partNumber: part.partNumber,
          etag: result.etag,
        });

        onProgress?.({
          stage: 'uploading',
          currentChunk: idx + 1,
          totalChunks: totalParts,
          percent: Math.round(10 + (((idx + 1) / Math.max(1, totalParts)) * 75)),
          transport: transportUsed,
        });
      }
    }

    onProgress?.({
      stage: 'indexing',
      currentChunk: presign.totalParts,
      totalChunks: presign.totalParts,
      percent: 90,
      transport: transportUsed,
    });

    const completed = await apiRequest<{ document: KbDocument }>(
      `/api/kb/${kbId}/uploads/complete`,
      {
        method: 'POST',
        body: JSON.stringify({
          docId: presign.docId,
          storageKey: presign.storageKey,
          name: docName || file.name,
          mimeType,
          fileSize: file.size,
          mode: presign.mode,
          uploadId: presign.uploadId,
          parts: uploadedParts,
          chunkSize,
          chunkOverlap,
        }),
      }
    );

    onProgress?.({
      stage: 'indexing',
      currentChunk: presign.totalParts,
      totalChunks: presign.totalParts,
      percent: 100,
      transport: transportUsed,
    });

    return completed.document;
  } catch (err) {
    void apiRequest(`/api/kb/${kbId}/uploads/abort`, {
      method: 'POST',
      body: JSON.stringify({
        storageKey: presign.storageKey,
        uploadId: presign.uploadId,
      }),
    }).catch(() => {});
    throw err;
  }
}

export async function uploadVoiceSamplePresigned(params: {
  base64Data: string;
  mimeType: string;
}): Promise<{ voiceId: string; storageKey: string; mimeType: string }> {
  const cleanMime = params.mimeType.split(';')[0].trim() || 'audio/webm';
  const presign = await apiRequest<{
    voiceId: string;
    storageKey: string;
    presignedUrl: string;
    mimeType: string;
  }>('/api/voices/presign-sample', {
    method: 'POST',
    body: JSON.stringify({ mimeType: cleanMime }),
  });

  const binaryStr = atob(params.base64Data);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: cleanMime });

  await uploadToPresignedUrl({
    presignedUrl: presign.presignedUrl,
    body: blob,
    contentType: cleanMime,
  });

  return {
    voiceId: presign.voiceId,
    storageKey: presign.storageKey,
    mimeType: cleanMime,
  };
}
