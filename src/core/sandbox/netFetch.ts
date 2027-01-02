import { Channel, invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../platform/capabilities';

/**
 * Subset of standard `RequestInit` options supported by {@link hostFetch}.
 */
export interface HostFetchInit {
  method?: string;
  headers?: Record<string, string> | Array<[string, string]> | Headers;
  body?: string | Uint8Array | ArrayBuffer | Blob | URLSearchParams | null;
  signal?: AbortSignal | null;
  /** Optional total request timeout in milliseconds (omit for long-lived SSE streams). */
  timeoutMs?: number;
}

type NetEvent =
  | {
      type: 'head';
      status: number;
      statusText: string;
      url: string;
      headers: Array<[string, string]>;
    }
  | { type: 'end' }
  | { type: 'error'; message: string };

const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);

function normalizeHeaders(headers: HostFetchInit['headers']): Array<[string, string]> {
  if (!headers) return [];
  if (headers instanceof Headers) return Array.from(headers.entries());
  if (Array.isArray(headers)) return headers.map(([k, v]) => [String(k), String(v)]);
  return Object.entries(headers).map(([k, v]) => [k, String(v)]);
}

async function bodyToBytes(body: HostFetchInit['body']): Promise<Uint8Array | null> {
  if (body === null || body === undefined) return null;
  if (typeof body === 'string') return new TextEncoder().encode(body);
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (body instanceof Blob) return new Uint8Array(await body.arrayBuffer());
  if (body instanceof URLSearchParams) return new TextEncoder().encode(body.toString());
  throw new TypeError('Unsupported request body type for hostFetch.');
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

/**
 * CORS-free `fetch()` implementation backed by Tauri's Rust `plugin_net_fetch` and
 * `plugin_net_abort` IPC commands, streaming response chunks into a standard `Response`.
 * Falls back to browser `window.fetch` outside Tauri.
 *
 * @param  input
 *         Absolute `http(s)` URL.
 * @param  init
 *         Request method, headers, body, abort signal, and optional timeout.
 * @returns Standard `Response` with streaming `body`.
 */
export async function hostFetch(input: string | URL, init: HostFetchInit = {}): Promise<Response> {
  const url = String(input);

  if (!isTauriRuntime()) {
    const { timeoutMs, ...rest } = init;
    const signals: AbortSignal[] = [];
    if (rest.signal) signals.push(rest.signal);
    if (timeoutMs) signals.push(AbortSignal.timeout(timeoutMs));
    return window.fetch(url, {
      ...rest,
      body: rest.body as BodyInit | null | undefined,
      signal: signals.length > 1 ? AbortSignal.any(signals) : signals[0],
    });
  }

  const signal = init.signal ?? null;
  if (signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');

  const bodyBytes = await bodyToBytes(init.body);

  return new Promise<Response>((resolve, reject) => {
    let requestId: number | null = null;
    let settled = false;
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
    let closed = false;

    const abortError = () => new DOMException('The operation was aborted.', 'AbortError');

    const onAbort = () => {
      if (requestId !== null) void invoke('plugin_net_abort', { id: requestId });
      if (!settled) {
        settled = true;
        reject(abortError());
      }
      if (streamController && !closed) {
        closed = true;
        streamController.error(abortError());
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const channel = new Channel<unknown>();
    channel.onmessage = (message) => {
      if (message instanceof ArrayBuffer) {
        if (streamController && !closed) streamController.enqueue(new Uint8Array(message));
        return;
      }

      const event = message as NetEvent;
      if (event.type === 'head') {
        const stream = NULL_BODY_STATUS.has(event.status)
          ? null
          : new ReadableStream<Uint8Array>({
              start(controller) {
                streamController = controller;
              },
              cancel() {
                closed = true;
                if (requestId !== null) void invoke('plugin_net_abort', { id: requestId });
              },
            });
        const headers = new Headers();
        for (const [k, v] of event.headers) {
          try {
            headers.append(k, v);
          } catch {
            // Ignore malformed headers
          }
        }
        settled = true;
        resolve(
          new Response(stream, {
            status: event.status,
            statusText: event.statusText,
            headers,
          })
        );
        if (!stream) signal?.removeEventListener('abort', onAbort);
      } else if (event.type === 'end') {
        signal?.removeEventListener('abort', onAbort);
        if (streamController && !closed) {
          closed = true;
          streamController.close();
        }
      } else if (event.type === 'error') {
        signal?.removeEventListener('abort', onAbort);
        const err = new TypeError(event.message || 'Network request failed');
        if (!settled) {
          settled = true;
          reject(err);
        } else if (streamController && !closed) {
          closed = true;
          streamController.error(err);
        }
      }
    };

    invoke<number>('plugin_net_fetch', {
      request: {
        url,
        method: (init.method || 'GET').toUpperCase(),
        headers: normalizeHeaders(init.headers),
        bodyBase64: bodyBytes && bodyBytes.length > 0 ? bytesToBase64(bodyBytes) : null,
        timeoutMs: init.timeoutMs ?? null,
      },
      onEvent: channel,
    })
      .then((id) => {
        requestId = id;
        if (signal?.aborted) onAbort();
      })
      .catch((err) => {
        signal?.removeEventListener('abort', onAbort);
        if (!settled) {
          settled = true;
          reject(new TypeError(typeof err === 'string' ? err : String(err?.message ?? err)));
        }
      });
  });
}
