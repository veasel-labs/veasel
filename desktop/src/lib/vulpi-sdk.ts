/**
 * Runtime wrapper over the native Vulpi `window.__vulpi__` host bridge
 * (`vulpi/webview/webview.v`), matching the `@vulpi-apps/api` v0.14.0 contract.
 */

export type VulpiHandler<TPayload = unknown> = (payload: TPayload) => void;
export type Unsubscribe = () => void;

export interface InvokeOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  requestId?: string;
}

export interface VulpiHostBridge {
  invoke(command: string, args?: unknown, options?: InvokeOptions): Promise<unknown>;
  cancel?(id: string): boolean | Promise<boolean>;
  listen?(event: string, handler: VulpiHandler): Unsubscribe | Promise<Unsubscribe>;
  on?(event: string, handler: VulpiHandler): Unsubscribe | Promise<Unsubscribe>;
}

function resolveBridge(): VulpiHostBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  const candidate = (window as unknown as { __vulpi__?: VulpiHostBridge }).__vulpi__;
  if (!candidate || typeof candidate.invoke !== 'function') return undefined;
  return candidate;
}

export function isBridgeAvailable(): boolean {
  return resolveBridge() !== undefined;
}

export async function invoke<T = unknown>(command: string, args?: unknown, options?: InvokeOptions): Promise<T> {
  const bridge = resolveBridge();
  if (!bridge) {
    throw new Error('Vulpi bridge unavailable: window.__vulpi__ is not present.');
  }
  return (await bridge.invoke(command, args, options)) as T;
}

export function listen<TPayload = unknown>(event: string, handler: VulpiHandler<TPayload>): Unsubscribe {
  const bridge = resolveBridge();
  const subscribe = bridge?.listen ?? bridge?.on;
  if (!bridge || typeof subscribe !== 'function') {
    throw new Error('Vulpi bridge unavailable: window.__vulpi__.listen is not present.');
  }
  let cleanup: Unsubscribe | undefined;
  let cancelled = false;
  const guarded = (payload: unknown) => {
    if (cancelled) return;
    handler(payload as TPayload);
  };
  const result = subscribe.call(bridge, event, guarded);
  if (result instanceof Promise) {
    void result.then(
      (fn) => {
        if (cancelled) fn();
        else cleanup = fn;
      },
      () => undefined,
    );
  } else {
    cleanup = result;
  }
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    cancelled = true;
    cleanup?.();
  };
}
