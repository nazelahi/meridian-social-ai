import { resolveApiUrl } from './apiBase.ts';

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface UploadedMediaResult {
  id: string;
  fileUrl: string;
  mimeType: string;
  mediaType: 'image' | 'video' | 'audio' | 'file';
  fileSizeBytes: number;
  originalFilename: string;
}

export function createApiClient(getToken: () => string | null, onUnauthorized: () => void) {
  async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const token = getToken();
    const headers = new Headers(options.headers || {});
    if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
      headers.set('Content-Type', 'application/json');
    }
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    const res = await fetch(resolveApiUrl(path), { ...options, headers });
    if (res.status === 401) {
      onUnauthorized();
    }

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await res.json();
      if (!res.ok) {
        throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data?.code);
      }
      return data as T;
    }

    if (!res.ok) {
      const text = await res.text();
      throw new ApiError(text || `Request failed (${res.status})`, res.status);
    }
    return (await res.text()) as unknown as T;
  }

  function uploadMediaFile(
    file: File,
    pageId?: string | null,
    onProgress?: (percent: number) => void,
    scope: 'post' | 'messenger' = 'post'
  ): Promise<UploadedMediaResult> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', resolveApiUrl('/api/media/upload-binary'), true);
      const token = getToken();
      if (token) {
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      }
      xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
      xhr.setRequestHeader('x-media-mime', file.type || 'application/octet-stream');
      xhr.setRequestHeader('x-media-filename', encodeURIComponent(file.name));
      xhr.setRequestHeader('x-upload-scope', scope);
      if (pageId) {
        xhr.setRequestHeader('x-page-id', pageId);
      }

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && onProgress) {
          onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
        }
      };

      xhr.onload = () => {
        if (xhr.status === 401) {
          onUnauthorized();
        }
        try {
          const parsed = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(parsed as UploadedMediaResult);
          } else {
            reject(new ApiError(parsed?.error || `Upload failed (${xhr.status})`, xhr.status, parsed?.code));
          }
        } catch {
          if (xhr.status >= 200 && xhr.status < 300) {
            reject(new ApiError('Invalid upload response from server', 500));
          } else {
            reject(new ApiError(xhr.responseText || `Upload failed (${xhr.status})`, xhr.status));
          }
        }
      };

      xhr.onerror = () => {
        reject(new ApiError('Network error while uploading media file.', 0));
      };

      xhr.send(file);
    });
  }

  return {
    get: <T>(path: string) => request<T>(path, { method: 'GET' }),
    post: <T>(path: string, body?: unknown) =>
      request<T>(path, { method: 'POST', body: body !== undefined ? JSON.stringify(body) : undefined }),
    put: <T>(path: string, body?: unknown) =>
      request<T>(path, { method: 'PUT', body: body !== undefined ? JSON.stringify(body) : undefined }),
    patch: <T>(path: string, body?: unknown) =>
      request<T>(path, { method: 'PATCH', body: body !== undefined ? JSON.stringify(body) : undefined }),
    del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
    uploadMediaFile,
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
