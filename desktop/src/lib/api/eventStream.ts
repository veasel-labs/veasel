import { API_EVENT_TYPES, type ApiEvent, type ApiEventType } from './contracts';

const EVENT_TYPE_SET = new Set<string>(API_EVENT_TYPES);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export function isApiEventType(value: string): value is ApiEventType {
  return EVENT_TYPE_SET.has(value);
}

/**
 * Normalized event parsed from either canonical Veasel `GET /v1/events`
 * (`{ id, type, session_id, created_at, data }`) or legacy `/api/v1/events`
 * (`{ seq, boot, type, at, subject, status, exit_code, ref, message }`).
 * Never drops valid JSON events outside the narrow legacy `API_EVENT_TYPES` enum.
 */
export interface RawLiveEvent {
  id: string;
  seq: number;
  type: string;
  sessionId: string;
  at: string;
  boot: string;
  subject: string;
  status: string;
  exitCode: number;
  ref: string;
  message: string;
  data: Record<string, unknown>;
}

export interface ParsedSseFrame {
  id: string;
  event: string;
  data: string;
  retryMs: number | null;
}

/** Parse one SSE block (separated by blank lines) into id/event/data/retry fields. */
export function parseSseBlock(block: string): ParsedSseFrame {
  let id = '';
  let event = '';
  const dataLines: string[] = [];
  let retryMs: number | null = null;

  for (const rawLine of block.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith(':')) continue;
    const colon = rawLine.indexOf(':');
    const field = colon === -1 ? rawLine : rawLine.slice(0, colon);
    let value = colon === -1 ? '' : rawLine.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'id') {
      if (!value.includes('\0')) id = value;
    } else if (field === 'event') {
      event = value.trim();
    } else if (field === 'data') {
      dataLines.push(value);
    } else if (field === 'retry') {
      if (/^\d+$/.test(value.trim())) {
        retryMs = Number(value.trim());
      }
    }
  }

  return {
    id,
    event,
    data: dataLines.join('\n'),
    retryMs,
  };
}

/**
 * Decode any `GET /v1/events` or `GET /api/v1/events` SSE payload without
 * dropping unknown event types. Heartbeat frames return null.
 */
export function parseLiveEvent(rawData: string, namedType?: string, sseId?: string): RawLiveEvent | null {
  const cleanNamed = namedType && namedType !== 'message' ? namedType.trim() : '';
  if (cleanNamed === 'heartbeat') return null;
  if (!rawData || !rawData.trim()) return null;

  try {
    const parsed: unknown = JSON.parse(rawData);
    if (!isRecord(parsed)) return null;
    const fromJson = asString(parsed['type']).trim();
    const type = cleanNamed || fromJson;
    if (!type || type === 'heartbeat') return null;

    const dataObj = isRecord(parsed['data']) ? parsed['data'] : {};
    const numericId = asInt(parsed['id']) || asInt(parsed['seq']);
    const id =
      (sseId && sseId.trim()) ||
      (typeof parsed['id'] === 'number' && Number.isFinite(parsed['id']) && parsed['id'] > 0
        ? String(parsed['id'])
        : typeof parsed['id'] === 'string' && parsed['id'].trim()
          ? parsed['id'].trim()
          : numericId > 0
            ? String(numericId)
            : '');

    const sessionId =
      asString(parsed['session_id']).trim() ||
      asString(dataObj['session_id']).trim() ||
      asString(dataObj['person_session_id']).trim();

    const at = asString(parsed['created_at']) || asString(parsed['at']);
    const status =
      asString(parsed['status']) ||
      asString(dataObj['status']) ||
      asString(dataObj['subagent_status']) ||
      asString(dataObj['teamwork_status']);
    const subject =
      asString(parsed['subject']) ||
      sessionId ||
      asString(dataObj['tool_name']) ||
      asString(dataObj['project_id']) ||
      asString(dataObj['loop_id']) ||
      asString(dataObj['campaign_id']) ||
      asString(dataObj['attention_id']) ||
      asString(dataObj['teamwork_id']);
    const message = asString(parsed['message']) || asString(dataObj['error']) || asString(dataObj['tool_title']);

    return {
      id,
      seq: numericId,
      type,
      sessionId,
      at,
      boot: asString(parsed['boot']),
      subject,
      status,
      exitCode: asInt(parsed['exit_code']),
      ref: asString(parsed['ref']) || asString(dataObj['operation_id']),
      message,
      data: dataObj,
    };
  } catch {
    return null;
  }
}

/** Convert a RawLiveEvent into the ApiEvent shape expected by applyBusEvent. */
export function liveEventToApiEvent(event: RawLiveEvent): ApiEvent {
  return {
    seq: event.seq,
    boot: event.boot,
    type: event.type,
    at: event.at,
    subject: event.subject,
    status: event.status,
    exit_code: event.exitCode,
    ref: event.ref,
    message: event.message,
  };
}

/** Decode one legacy GET /api/v1/events frame. Named SSE `event:` is preferred over JSON `type`. */
export function parseApiEvent(data: string, namedType?: string): ApiEvent | null {
  try {
    const parsed: unknown = JSON.parse(data);
    if (!isRecord(parsed)) return null;
    const fromJson = asString(parsed['type']);
    const type = namedType && isApiEventType(namedType) ? namedType : fromJson;
    if (!isApiEventType(type)) return null;
    return {
      seq: asInt(parsed['seq']),
      boot: asString(parsed['boot']),
      type,
      at: asString(parsed['at']),
      subject: asString(parsed['subject']),
      status: asString(parsed['status']),
      exit_code: asInt(parsed['exit_code']),
      ref: asString(parsed['ref']),
      message: asString(parsed['message']),
    };
  } catch {
    return null;
  }
}
