#!/usr/bin/env node
// Veasel VS Code Extension Host Sidecar Bootstrap (Node.js & Bun compatible).
// Speaks VS Code's exact 13-byte Big-Endian PersistentProtocol + rpcProtocol.ts
// binary wire format over Unix domain socket or authenticated loopback TCP.

import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const Module = require('node:module');

// PersistentProtocol frame types (matching extension_protocol.v)
const FrameType = {
  Regular: 1,
  Control: 2,
  Ack: 3,
  Disconnect: 4,
  ReplayRequest: 5,
  ReplayResponse: 6,
  KeepAlive: 7,
};

// rpcProtocol.ts message types (matching extension_protocol.v)
const RpcType = {
  RequestJSONArgs: 1,
  RequestJSONArgsWithCancellation: 2,
  RequestMixedArgs: 3,
  RequestMixedArgsWithCancellation: 4,
  Acknowledged: 5,
  Cancel: 6,
  ReplyOKEmpty: 7,
  ReplyOKVSBuffer: 8,
  ReplyOKJSON: 9,
  ReplyOKJSONWithBuffers: 10,
  ReplyErrError: 11,
  ReplyErrEmpty: 12,
};

// MainThread proxy IDs (host -> Veasel)
const MainThreadId = {
  Commands: 1,
  Documents: 2,
  Diagnostics: 3,
  MessageService: 4,
  OutputService: 5,
  ExtensionService: 6,
};

// ExtHost actor IDs (Veasel -> sidecar)
const ExtHostId = {
  ExtensionService: 10,
  Commands: 11,
  DocumentsAndEditors: 12,
  Documents: 13,
  Configuration: 14,
  Workspace: 15,
};

const HEADER_SIZE = 13;
const MAX_FRAME_SIZE = 16 * 1024 * 1024;

function encodeFrame(msgType, id, ack, payload) {
  const buf = payload ? Buffer.from(payload) : Buffer.alloc(0);
  const out = Buffer.allocUnsafe(HEADER_SIZE + buf.length);
  out.writeUInt8(msgType, 0);
  out.writeUInt32BE(id >>> 0, 1);
  out.writeUInt32BE(ack >>> 0, 5);
  out.writeUInt32BE(buf.length >>> 0, 9);
  if (buf.length > 0) {
    buf.copy(out, HEADER_SIZE);
  }
  return out;
}

class FrameDecoder {
  constructor() {
    this.buf = Buffer.alloc(0);
  }

  feed(chunk) {
    if (chunk.length > 0) {
      this.buf = this.buf.length === 0 ? Buffer.from(chunk) : Buffer.concat([this.buf, chunk]);
    }
    const frames = [];
    let offset = 0;
    while (this.buf.length - offset >= HEADER_SIZE) {
      const msgType = this.buf.readUInt8(offset);
      const id = this.buf.readUInt32BE(offset + 1);
      const ack = this.buf.readUInt32BE(offset + 5);
      const length = this.buf.readUInt32BE(offset + 9);
      if (length > MAX_FRAME_SIZE) {
        throw new Error(`Frame size ${length} exceeds max ${MAX_FRAME_SIZE}`);
      }
      if (this.buf.length - offset < HEADER_SIZE + length) {
        break;
      }
      const payload =
        length === 0
          ? Buffer.alloc(0)
          : Buffer.from(this.buf.subarray(offset + HEADER_SIZE, offset + HEADER_SIZE + length));
      frames.push({ msgType, id, ack, payload });
      offset += HEADER_SIZE + length;
    }
    if (offset > 0) {
      this.buf = offset >= this.buf.length ? Buffer.alloc(0) : Buffer.from(this.buf.subarray(offset));
    }
    return frames;
  }
}

function encodeShortString(str) {
  const b = Buffer.from(String(str), 'utf8');
  if (b.length > 255) {
    throw new Error(`RPC method name exceeds 255 bytes: ${str}`);
  }
  return Buffer.concat([Buffer.from([b.length]), b]);
}

function encodeLongString(str) {
  const b = Buffer.from(String(str ?? ''), 'utf8');
  const len = Buffer.allocUnsafe(4);
  len.writeUInt32BE(b.length >>> 0, 0);
  return Buffer.concat([len, b]);
}

function encodeRpcRequest(req, rpcId, method, args, cancellable) {
  const msgType = cancellable ? RpcType.RequestJSONArgsWithCancellation : RpcType.RequestJSONArgs;
  const header = Buffer.allocUnsafe(6);
  header.writeUInt8(msgType, 0);
  header.writeUInt32BE(req >>> 0, 1);
  header.writeUInt8(rpcId & 0xff, 5);
  return Buffer.concat([header, encodeShortString(method), encodeLongString(JSON.stringify(args ?? []))]);
}

function encodeRpcReplyHeaderOnly(msgType, req) {
  const out = Buffer.allocUnsafe(5);
  out.writeUInt8(msgType, 0);
  out.writeUInt32BE(req >>> 0, 1);
  return out;
}

function encodeRpcReplyJSON(msgType, req, value) {
  const header = Buffer.allocUnsafe(5);
  header.writeUInt8(msgType, 0);
  header.writeUInt32BE(req >>> 0, 1);
  return Buffer.concat([header, encodeLongString(JSON.stringify(value))]);
}

function decodeRpcMessage(data) {
  if (data.length < 5) {
    throw new Error(`Truncated RPC message: ${data.length} bytes`);
  }
  const msgType = data.readUInt8(0);
  const req = data.readUInt32BE(1);
  switch (msgType) {
    case RpcType.RequestJSONArgs:
    case RpcType.RequestJSONArgsWithCancellation: {
      if (data.length < 6) throw new Error('Truncated RPC request');
      const rpcId = data.readUInt8(5);
      const methodLen = data.readUInt8(6);
      const methodStart = 7;
      const methodEnd = methodStart + methodLen;
      if (methodEnd + 4 > data.length) throw new Error('Truncated RPC method/args');
      const method = data.subarray(methodStart, methodEnd).toString('utf8');
      const argsLen = data.readUInt32BE(methodEnd);
      const argsStart = methodEnd + 4;
      const argsStr = data.subarray(argsStart, argsStart + argsLen).toString('utf8');
      return { msgType, req, rpcId, method, args: argsStr ? JSON.parse(argsStr) : [] };
    }
    case RpcType.Acknowledged:
    case RpcType.Cancel:
    case RpcType.ReplyOKEmpty:
    case RpcType.ReplyErrEmpty:
      return { msgType, req };
    case RpcType.ReplyOKJSON:
    case RpcType.ReplyErrError: {
      const len = data.readUInt32BE(5);
      const jsonStr = data.subarray(9, 9 + len).toString('utf8');
      return { msgType, req, value: jsonStr ? JSON.parse(jsonStr) : undefined };
    }
    case RpcType.ReplyOKVSBuffer: {
      const len = data.readUInt32BE(5);
      return { msgType, req, buffer: Buffer.from(data.subarray(9, 9 + len)) };
    }
    default:
      throw new Error(`Unsupported RPC message type: ${msgType}`);
  }
}

// ---------------- VS Code API Types & Shim ----------------

class Disposable {
  constructor(callOnDispose) {
    this._callOnDispose = typeof callOnDispose === 'function' ? callOnDispose : () => {};
    this._disposed = false;
  }
  static from(...disposables) {
    return new Disposable(() => {
      for (const d of disposables) {
        try {
          d?.dispose?.();
        } catch {
          // ignore
        }
      }
    });
  }
  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._callOnDispose();
  }
}

class EventEmitter {
  constructor() {
    this._listeners = new Set();
    this.event = (listener, thisArgs, disposables) => {
      const entry = thisArgs ? listener.bind(thisArgs) : listener;
      this._listeners.add(entry);
      const sub = new Disposable(() => this._listeners.delete(entry));
      if (Array.isArray(disposables)) disposables.push(sub);
      return sub;
    };
  }
  fire(data) {
    for (const listener of [...this._listeners]) {
      try {
        listener(data);
      } catch (err) {
        console.error('[veasel-exthost] event listener error:', err);
      }
    }
  }
  dispose() {
    this._listeners.clear();
  }
}

class CancellationError extends Error {
  constructor() {
    super('Canceled');
    this.name = 'CancellationError';
  }
}

class CancellationTokenSource {
  constructor() {
    this._isCancelled = false;
    this._emitter = new EventEmitter();
    this.token = {
      get isCancellationRequested() {
        return this._source._isCancelled;
      },
      onCancellationRequested: this._emitter.event,
      _source: this,
    };
  }
  cancel() {
    if (this._isCancelled) return;
    this._isCancelled = true;
    this._emitter.fire(undefined);
  }
  dispose() {
    this._emitter.dispose();
  }
}

class Uri {
  constructor(scheme, authority, fsPathValue, query = '', fragment = '') {
    this.scheme = scheme || 'file';
    this.authority = authority || '';
    this.path = fsPathValue || '';
    this.query = query || '';
    this.fragment = fragment || '';
  }
  get fsPath() {
    if (this.scheme !== 'file') return this.path;
    return process.platform === 'win32' ? this.path.replace(/^\/([a-zA-Z]:)/, '$1').replace(/\//g, '\\') : this.path;
  }
  toString() {
    if (this.scheme === 'file') {
      return pathToFileURL(this.fsPath).toString();
    }
    let out = `${this.scheme}://${this.authority}${this.path}`;
    if (this.query) out += `?${this.query}`;
    if (this.fragment) out += `#${this.fragment}`;
    return out;
  }
  toJSON() {
    return this.toString();
  }
  static file(p) {
    const resolved = path.resolve(p);
    const normalized = process.platform === 'win32' ? `/${resolved.replace(/\\/g, '/')}` : resolved;
    return new Uri('file', '', normalized);
  }
  static parse(raw) {
    const s = String(raw || '');
    if (s.startsWith('file://')) {
      return Uri.file(fileURLToPath(s));
    }
    try {
      const u = new URL(s);
      return new Uri(u.protocol.replace(/:$/, ''), u.host, u.pathname, u.search.replace(/^\?/, ''), u.hash.replace(/^#/, ''));
    } catch {
      return Uri.file(s);
    }
  }
  static joinPath(base, ...segments) {
    const joined = path.join(base.fsPath || base.path, ...segments);
    return base.scheme === 'file' ? Uri.file(joined) : new Uri(base.scheme, base.authority, joined);
  }
}

class Position {
  constructor(line, character) {
    this.line = Math.max(0, Number(line) || 0);
    this.character = Math.max(0, Number(character) || 0);
  }
  isBefore(other) {
    return this.line < other.line || (this.line === other.line && this.character < other.character);
  }
  isBeforeOrEqual(other) {
    return this.isBefore(other) || this.isEqual(other);
  }
  isAfter(other) {
    return !this.isBeforeOrEqual(other);
  }
  isEqual(other) {
    return this.line === other.line && this.character === other.character;
  }
  compareTo(other) {
    if (this.line !== other.line) return this.line < other.line ? -1 : 1;
    if (this.character !== other.character) return this.character < other.character ? -1 : 1;
    return 0;
  }
  translate(lineDelta = 0, characterDelta = 0) {
    return new Position(this.line + lineDelta, this.character + characterDelta);
  }
  with(line = this.line, character = this.character) {
    return new Position(line, character);
  }
}

class Range {
  constructor(startLineOrPos, startCharOrEndPos, endLine, endChar) {
    if (typeof startLineOrPos === 'number') {
      this.start = new Position(startLineOrPos, startCharOrEndPos);
      this.end = new Position(endLine, endChar);
    } else {
      this.start = startLineOrPos;
      this.end = startCharOrEndPos;
    }
    if (this.end.isBefore(this.start)) {
      const tmp = this.start;
      this.start = this.end;
      this.end = tmp;
    }
  }
  get isEmpty() {
    return this.start.isEqual(this.end);
  }
  get isSingleLine() {
    return this.start.line === this.end.line;
  }
  contains(posOrRange) {
    if ('start' in posOrRange) {
      return this.contains(posOrRange.start) && this.contains(posOrRange.end);
    }
    return this.start.isBeforeOrEqual(posOrRange) && posOrRange.isBeforeOrEqual(this.end);
  }
}

class Selection extends Range {
  constructor(anchorLineOrPos, anchorCharOrActivePos, activeLine, activeChar) {
    if (typeof anchorLineOrPos === 'number') {
      const anchor = new Position(anchorLineOrPos, anchorCharOrActivePos);
      const active = new Position(activeLine, activeChar);
      super(anchor, active);
      this.anchor = anchor;
      this.active = active;
    } else {
      super(anchorLineOrPos, anchorCharOrActivePos);
      this.anchor = anchorLineOrPos;
      this.active = anchorCharOrActivePos;
    }
  }
}

class Location {
  constructor(uri, rangeOrPosition) {
    this.uri = uri;
    this.range = 'start' in rangeOrPosition ? rangeOrPosition : new Range(rangeOrPosition, rangeOrPosition);
  }
}

const DiagnosticSeverity = {
  Error: 0,
  Warning: 1,
  Information: 2,
  Hint: 3,
};

class Diagnostic {
  constructor(range, message, severity = DiagnosticSeverity.Error) {
    this.range = range;
    this.message = String(message ?? '');
    this.severity = severity;
    this.source = undefined;
    this.code = undefined;
  }
}

class Memento {
  constructor() {
    this._store = new Map();
  }
  keys() {
    return [...this._store.keys()];
  }
  get(key, defaultValue) {
    return this._store.has(key) ? this._store.get(key) : defaultValue;
  }
  async update(key, value) {
    if (value === undefined) this._store.delete(key);
    else this._store.set(key, value);
  }
}

class ExtTextDocument {
  constructor({ uri, languageId = 'plaintext', version = 1, text = '', isDirty = false }) {
    this.uri = typeof uri === 'string' ? Uri.parse(uri) : uri;
    this.fileName = this.uri.fsPath;
    this.languageId = languageId;
    this.version = version;
    this.isDirty = Boolean(isDirty);
    this.isClosed = false;
    this.isUntitled = this.uri.scheme !== 'file';
    this.eol = 1; // LF
    this._text = String(text ?? '');
    this._lines = this._text.split(/\r?\n/);
  }
  get lineCount() {
    return this._lines.length;
  }
  getText(range) {
    if (!range) return this._text;
    const startOff = this.offsetAt(range.start);
    const endOff = this.offsetAt(range.end);
    return this._text.slice(startOff, endOff);
  }
  lineAt(lineOrPos) {
    const lineNum = typeof lineOrPos === 'number' ? lineOrPos : lineOrPos.line;
    const idx = Math.max(0, Math.min(this._lines.length - 1, lineNum));
    const text = this._lines[idx] ?? '';
    return {
      lineNumber: idx,
      text,
      range: new Range(idx, 0, idx, text.length),
      rangeIncludingLineBreak: new Range(idx, 0, idx + 1 < this._lines.length ? idx + 1 : idx, idx + 1 < this._lines.length ? 0 : text.length),
      firstNonWhitespaceCharacterIndex: text.search(/\S|$/),
      isEmptyOrWhitespace: text.trim().length === 0,
    };
  }
  offsetAt(position) {
    const line = Math.max(0, Math.min(this._lines.length - 1, position.line));
    let offset = 0;
    for (let i = 0; i < line; i++) {
      offset += this._lines[i].length + 1;
    }
    const lineText = this._lines[line] ?? '';
    return offset + Math.max(0, Math.min(lineText.length, position.character));
  }
  positionAt(offset) {
    let remaining = Math.max(0, Math.min(this._text.length, offset));
    for (let i = 0; i < this._lines.length; i++) {
      const len = this._lines[i].length;
      if (remaining <= len) {
        return new Position(i, remaining);
      }
      remaining -= len + 1;
    }
    const last = this._lines.length - 1;
    return new Position(last, this._lines[last].length);
  }
  _updateText(nextText, version, isDirty) {
    this._text = String(nextText ?? '');
    this._lines = this._text.split(/\r?\n/);
    if (typeof version === 'number') this.version = version;
    if (typeof isDirty === 'boolean') this.isDirty = isDirty;
  }
}

// ---------------- Sidecar Host Runtime ----------------

function parseHookTarget(rawHook) {
  if (!rawHook) {
    throw new Error('VSCODE_EXTHOST_IPC_HOOK is required');
  }
  if (rawHook.startsWith('tcp://')) {
    const u = new URL(rawHook);
    return { kind: 'tcp', host: u.hostname || '127.0.0.1', port: Number(u.port) };
  }
  return { kind: 'unix', path: rawHook };
}

class ExtensionHostRuntime {
  constructor() {
    this.hook = parseHookTarget(process.env.VSCODE_EXTHOST_IPC_HOOK || '');
    this.ipcAuth = process.env.VSCODE_EXTHOST_IPC_AUTH || '';
    delete process.env.VSCODE_EXTHOST_IPC_AUTH;

    this.socket = null;
    this.decoder = new FrameDecoder();
    this.nextFrameId = 1;
    this.lastReceivedFrameId = 0;
    this.nextRpcReq = 1;
    this.pendingRpc = new Map();
    this.activeCancellations = new Map();

    // Runtime state
    this.extensions = [];
    this.extensionById = new Map();
    this.activatedExtensions = new Map();
    this.activatingPromises = new Map();
    this.activatedEvents = new Set();
    this.commandHandlers = new Map();
    this.documents = new Map();
    this.activeTextEditor = undefined;
    this.workspaceFolders = [];
    this.configuration = {};
    this.outputChannels = new Map();
    this.diagnosticCollections = new Map();
    this.nextDiagCollectionId = 1;

    // Event emitters
    this.onDidOpenTextDocumentEmitter = new EventEmitter();
    this.onDidChangeTextDocumentEmitter = new EventEmitter();
    this.onDidCloseTextDocumentEmitter = new EventEmitter();
    this.onDidSaveTextDocumentEmitter = new EventEmitter();
    this.onDidChangeActiveTextEditorEmitter = new EventEmitter();
    this.onDidChangeConfigurationEmitter = new EventEmitter();
    this.onDidChangeWorkspaceFoldersEmitter = new EventEmitter();

    this.vscodeApi = this.buildVscodeApi();
    this.installModuleHook();
  }

  installModuleHook() {
    const origLoad = Module._load;
    const origRequire = Module.prototype.require;
    const self = this;
    Module._load = function veaselModuleLoad(request, parent, isMain) {
      if (request === 'vscode') {
        return self.vscodeApi;
      }
      return origLoad.apply(this, arguments);
    };
    Module.prototype.require = function veaselModuleRequire(request) {
      if (request === 'vscode') {
        return self.vscodeApi;
      }
      return origRequire.apply(this, arguments);
    };
    if (typeof Bun !== 'undefined' && typeof Bun.plugin === 'function') {
      Bun.plugin({
        name: 'veasel-vscode-api',
        setup(build) {
          build.onResolve({ filter: /^vscode$/ }, () => ({
            path: 'vscode',
            namespace: 'veasel-vscode',
          }));
          build.onLoad({ filter: /.*/, namespace: 'veasel-vscode' }, () => ({
            exports: self.vscodeApi,
            loader: 'object',
          }));
        },
      });
    }
    globalThis.__veasel_vscode = this.vscodeApi;
  }

  buildVscodeApi() {
    const runtime = this;
    return {
      version: '1.95.0',
      Disposable,
      EventEmitter,
      CancellationTokenSource,
      CancellationError,
      Uri,
      Position,
      Range,
      Selection,
      Location,
      Diagnostic,
      DiagnosticSeverity,
      StatusBarAlignment: { Left: 1, Right: 2 },
      EndOfLine: { LF: 1, CRLF: 2 },
      commands: {
        registerCommand(command, callback, thisArg) {
          const id = String(command);
          const fn = thisArg ? callback.bind(thisArg) : callback;
          runtime.commandHandlers.set(id, fn);
          void runtime.callMainThread(MainThreadId.Commands, '$registerCommand', [id]).catch(() => {});
          return new Disposable(() => {
            if (runtime.commandHandlers.get(id) === fn) {
              runtime.commandHandlers.delete(id);
            }
            void runtime.callMainThread(MainThreadId.Commands, '$unregisterCommand', [id]).catch(() => {});
          });
        },
        registerTextEditorCommand(command, callback, thisArg) {
          return this.registerCommand(command, (...args) => {
            const editor = runtime.activeTextEditor;
            if (!editor) return undefined;
            return callback.call(thisArg, editor, { replace() {}, insert() {}, delete() {} }, ...args);
          });
        },
        async executeCommand(command, ...args) {
          const id = String(command);
          const local = runtime.commandHandlers.get(id);
          if (local) {
            return await local(...args);
          }
          return await runtime.callMainThread(MainThreadId.Commands, '$executeCommand', [id, args]);
        },
        async getCommands(filterInternal = false) {
          const remote = await runtime
            .callMainThread(MainThreadId.Commands, '$getCommands', [Boolean(filterInternal)])
            .catch(() => []);
          const merged = new Set([...runtime.commandHandlers.keys(), ...(Array.isArray(remote) ? remote : [])]);
          return [...merged].sort();
        },
      },
      workspace: {
        get workspaceFolders() {
          return runtime.workspaceFolders.slice();
        },
        get textDocuments() {
          return [...runtime.documents.values()];
        },
        onDidOpenTextDocument: runtime.onDidOpenTextDocumentEmitter.event,
        onDidChangeTextDocument: runtime.onDidChangeTextDocumentEmitter.event,
        onDidCloseTextDocument: runtime.onDidCloseTextDocumentEmitter.event,
        onDidSaveTextDocument: runtime.onDidSaveTextDocumentEmitter.event,
        onDidChangeConfiguration: runtime.onDidChangeConfigurationEmitter.event,
        onDidChangeWorkspaceFolders: runtime.onDidChangeWorkspaceFoldersEmitter.event,
        getConfiguration(section) {
          const rootCfg = runtime.configuration || {};
          const prefix = section ? `${section}.` : '';
          return {
            get(key, defaultValue) {
              const full = prefix ? `${prefix}${key}` : key;
              if (Object.prototype.hasOwnProperty.call(rootCfg, full)) return rootCfg[full];
              if (section && rootCfg[section] && typeof rootCfg[section] === 'object' && key in rootCfg[section]) {
                return rootCfg[section][key];
              }
              return defaultValue;
            },
            has(key) {
              const full = prefix ? `${prefix}${key}` : key;
              return Object.prototype.hasOwnProperty.call(rootCfg, full);
            },
            async update() {},
          };
        },
        async openTextDocument(uriOrPath) {
          const key =
            typeof uriOrPath === 'string'
              ? Uri.file(uriOrPath).toString()
              : uriOrPath?.toString?.() || '';
          if (runtime.documents.has(key)) {
            return runtime.documents.get(key);
          }
          const opened = await runtime.callMainThread(MainThreadId.Documents, '$tryOpenDocument', [key]);
          if (opened && typeof opened === 'object') {
            const doc = new ExtTextDocument(opened);
            runtime.documents.set(doc.uri.toString(), doc);
            return doc;
          }
          throw new Error(`Unable to open document: ${key}`);
        },
        getWorkspaceFolder(uri) {
          const target = uri?.fsPath || '';
          for (const wf of runtime.workspaceFolders) {
            if (target.startsWith(wf.uri.fsPath)) return wf;
          }
          return undefined;
        },
      },
      window: {
        get activeTextEditor() {
          return runtime.activeTextEditor;
        },
        get visibleTextEditors() {
          return runtime.activeTextEditor ? [runtime.activeTextEditor] : [];
        },
        onDidChangeActiveTextEditor: runtime.onDidChangeActiveTextEditorEmitter.event,
        showInformationMessage(message, ...items) {
          return runtime.callMainThread(MainThreadId.MessageService, '$showMessage', [1, String(message), {}, items]);
        },
        showWarningMessage(message, ...items) {
          return runtime.callMainThread(MainThreadId.MessageService, '$showMessage', [2, String(message), {}, items]);
        },
        showErrorMessage(message, ...items) {
          return runtime.callMainThread(MainThreadId.MessageService, '$showMessage', [3, String(message), {}, items]);
        },
        createOutputChannel(name) {
          const channelId = `out-${runtime.outputChannels.size + 1}`;
          const label = String(name || channelId);
          runtime.outputChannels.set(channelId, label);
          void runtime.callMainThread(MainThreadId.OutputService, '$register', [channelId, label]).catch(() => {});
          return {
            name: label,
            append(value) {
              void runtime.callMainThread(MainThreadId.OutputService, '$append', [channelId, String(value)]).catch(() => {});
            },
            appendLine(value) {
              void runtime.callMainThread(MainThreadId.OutputService, '$append', [channelId, `${value}\n`]).catch(() => {});
            },
            clear() {
              void runtime.callMainThread(MainThreadId.OutputService, '$clear', [channelId]).catch(() => {});
            },
            show() {},
            hide() {},
            dispose() {
              runtime.outputChannels.delete(channelId);
              void runtime.callMainThread(MainThreadId.OutputService, '$dispose', [channelId]).catch(() => {});
            },
          };
        },
      },
      languages: {
        createDiagnosticCollection(name = 'default') {
          const owner = `${name}-${runtime.nextDiagCollectionId++}`;
          const entries = new Map();
          const flush = (clearedKeys = []) => {
            const serialized = [];
            for (const cleared of clearedKeys) {
              serialized.push([cleared, []]);
            }
            for (const [uriStr, diags] of entries.entries()) {
              serialized.push([
                uriStr,
                diags.map((d) => ({
                  message: d.message,
                  severity: d.severity ?? DiagnosticSeverity.Error,
                  source: d.source ?? name,
                  code: d.code !== undefined ? String(d.code) : '',
                  startLineNumber: (d.range?.start?.line ?? 0) + 1,
                  startColumn: (d.range?.start?.character ?? 0) + 1,
                  endLineNumber: (d.range?.end?.line ?? 0) + 1,
                  endColumn: (d.range?.end?.character ?? 0) + 1,
                })),
              ]);
            }
            void runtime.callMainThread(MainThreadId.Diagnostics, '$changeMany', [owner, serialized]).catch(() => {});
          };
          const col = {
            name,
            set(uriOrEntries, diagnostics) {
              const cleared = [];
              if (Array.isArray(uriOrEntries)) {
                for (const [u, d] of uriOrEntries) {
                  const key = typeof u === 'string' ? u : u.toString();
                  if (!d || d.length === 0) {
                    entries.delete(key);
                    cleared.push(key);
                  } else {
                    entries.set(key, [...d]);
                  }
                }
              } else {
                const key = typeof uriOrEntries === 'string' ? uriOrEntries : uriOrEntries.toString();
                if (!diagnostics || diagnostics.length === 0) {
                  entries.delete(key);
                  cleared.push(key);
                } else {
                  entries.set(key, [...diagnostics]);
                }
              }
              flush(cleared);
            },
            delete(uri) {
              const key = typeof uri === 'string' ? uri : uri.toString();
              entries.delete(key);
              flush([key]);
            },
            clear() {
              entries.clear();
              void runtime.callMainThread(MainThreadId.Diagnostics, '$clear', [owner]).catch(() => {});
            },
            forEach(cb) {
              for (const [k, v] of entries.entries()) cb(Uri.parse(k), v, col);
            },
            get(uri) {
              const key = typeof uri === 'string' ? uri : uri.toString();
              return entries.get(key);
            },
            has(uri) {
              const key = typeof uri === 'string' ? uri : uri.toString();
              return entries.has(key);
            },
            dispose() {
              entries.clear();
              void runtime.callMainThread(MainThreadId.Diagnostics, '$clear', [owner]).catch(() => {});
            },
          };
          runtime.diagnosticCollections.set(owner, col);
          return col;
        },
        registerHoverProvider() {
          return new Disposable();
        },
        registerCompletionItemProvider() {
          return new Disposable();
        },
      },
      extensions: {
        get all() {
          return runtime.extensions.map((ext) => ({
            id: ext.id,
            extensionUri: Uri.file(ext.path),
            extensionPath: ext.path,
            isActive: runtime.activatedExtensions.has(ext.id),
            packageJSON: ext.packageJSON || ext,
            exports: runtime.activatedExtensions.get(ext.id)?.exports,
            activate: () => runtime.activateExtensionById(ext.id, 'api'),
          }));
        },
        getExtension(extensionId) {
          const found = this.all.find((e) => e.id === extensionId);
          return found;
        },
      },
    };
  }

  sendFrame(msgType, id, ack, payload) {
    if (!this.socket || this.socket.destroyed) return;
    const wire = encodeFrame(msgType, id, ack, payload);
    this.socket.write(wire);
  }

  sendRpcPayload(payload) {
    const id = this.nextFrameId++;
    this.sendFrame(FrameType.Regular, id, this.lastReceivedFrameId, payload);
  }

  callMainThread(rpcId, method, args, cancellable = false) {
    return new Promise((resolve, reject) => {
      const req = this.nextRpcReq++;
      this.pendingRpc.set(req, { resolve, reject });
      const payload = encodeRpcRequest(req, rpcId, method, args, cancellable);
      this.sendRpcPayload(payload);
    });
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const opts =
        this.hook.kind === 'tcp'
          ? { host: this.hook.host, port: this.hook.port }
          : { path: this.hook.path };
      const sock = net.createConnection(opts);
      this.socket = sock;
      sock.once('connect', () => {
        const handshake = JSON.stringify({
          type: 'ready',
          auth: this.ipcAuth,
          pid: process.pid,
          runtime: typeof Bun !== 'undefined' ? 'bun' : 'node',
        });
        this.sendFrame(FrameType.Control, 0, 0, Buffer.from(handshake, 'utf8'));
        resolve();
      });
      sock.once('error', reject);
      sock.on('data', (chunk) => {
        try {
          const frames = this.decoder.feed(chunk);
          for (const frame of frames) {
            this.handleFrame(frame);
          }
        } catch (err) {
          console.error('[veasel-exthost] frame decode error:', err);
          sock.destroy();
        }
      });
      sock.on('close', () => {
        for (const pending of this.pendingRpc.values()) {
          pending.reject(new Error('Extension host IPC connection closed'));
        }
        this.pendingRpc.clear();
        process.exit(0);
      });
    });
  }

  handleFrame(frame) {
    switch (frame.msgType) {
      case FrameType.KeepAlive:
        this.sendFrame(FrameType.KeepAlive, 0, this.lastReceivedFrameId, null);
        return;
      case FrameType.Ack:
        return;
      case FrameType.Disconnect:
        this.socket?.end();
        process.exit(0);
        return;
      case FrameType.Control:
        return;
      case FrameType.Regular: {
        if (frame.id > this.lastReceivedFrameId) {
          this.lastReceivedFrameId = frame.id;
        }
        this.sendFrame(FrameType.Ack, 0, this.lastReceivedFrameId, null);
        const rpc = decodeRpcMessage(frame.payload);
        void this.handleRpcMessage(rpc);
        return;
      }
      default:
        return;
    }
  }

  async handleRpcMessage(rpc) {
    if (
      rpc.msgType === RpcType.ReplyOKEmpty ||
      rpc.msgType === RpcType.ReplyOKJSON ||
      rpc.msgType === RpcType.ReplyOKVSBuffer
    ) {
      const pending = this.pendingRpc.get(rpc.req);
      if (pending) {
        this.pendingRpc.delete(rpc.req);
        pending.resolve(rpc.msgType === RpcType.ReplyOKVSBuffer ? rpc.buffer : rpc.value);
      }
      return;
    }
    if (rpc.msgType === RpcType.ReplyErrError || rpc.msgType === RpcType.ReplyErrEmpty) {
      const pending = this.pendingRpc.get(rpc.req);
      if (pending) {
        this.pendingRpc.delete(rpc.req);
        const msg = rpc.value?.message || 'MainThread RPC error';
        pending.reject(new Error(msg));
      }
      return;
    }
    if (rpc.msgType === RpcType.Cancel) {
      const cts = this.activeCancellations.get(rpc.req);
      if (cts) {
        cts.cancel();
      }
      return;
    }
    if (
      rpc.msgType === RpcType.RequestJSONArgs ||
      rpc.msgType === RpcType.RequestJSONArgsWithCancellation
    ) {
      const cancellable = rpc.msgType === RpcType.RequestJSONArgsWithCancellation;
      const cts = cancellable ? new CancellationTokenSource() : null;
      if (cts) {
        this.activeCancellations.set(rpc.req, cts);
      }
      this.sendRpcPayload(encodeRpcReplyHeaderOnly(RpcType.Acknowledged, rpc.req));
      try {
        const result = await this.dispatchExtHostCall(rpc.rpcId, rpc.method, rpc.args || [], cts?.token);
        if (result === undefined) {
          this.sendRpcPayload(encodeRpcReplyHeaderOnly(RpcType.ReplyOKEmpty, rpc.req));
        } else {
          this.sendRpcPayload(encodeRpcReplyJSON(RpcType.ReplyOKJSON, rpc.req, result));
        }
      } catch (err) {
        const errPayload = {
          $isError: true,
          name: err?.name || 'Error',
          message: err?.message || String(err),
        };
        this.sendRpcPayload(encodeRpcReplyJSON(RpcType.ReplyErrError, rpc.req, errPayload));
      } finally {
        if (cts) {
          this.activeCancellations.delete(rpc.req);
          cts.dispose();
        }
      }
    }
  }

  async dispatchExtHostCall(rpcId, method, args, token) {
    switch (rpcId) {
      case ExtHostId.ExtensionService:
        return this.handleExtHostExtensionService(method, args);
      case ExtHostId.Commands:
        return this.handleExtHostCommands(method, args, token);
      case ExtHostId.DocumentsAndEditors:
        return this.handleExtHostDocumentsAndEditors(method, args);
      case ExtHostId.Documents:
        return this.handleExtHostDocuments(method, args);
      case ExtHostId.Configuration:
        return this.handleExtHostConfiguration(method, args);
      case ExtHostId.Workspace:
        return this.handleExtHostWorkspace(method, args);
      default:
        throw new Error(`Unknown ExtHost RPC actor ${rpcId} for method ${method}`);
    }
  }

  async handleExtHostExtensionService(method, args) {
    if (method === '$initialize') {
      const initData = args[0] || {};
      this.extensions = Array.isArray(initData.extensions) ? initData.extensions : [];
      this.extensionById.clear();
      for (const ext of this.extensions) {
        if (ext && ext.id) this.extensionById.set(ext.id, ext);
      }
      if (Array.isArray(initData.workspaceFolders)) {
        this.setWorkspaceFolders(initData.workspaceFolders);
      }
      if (initData.configuration && typeof initData.configuration === 'object') {
        this.configuration = { ...initData.configuration };
      }
      return { ok: true, extensionCount: this.extensions.length };
    }
    if (method === '$activateByEvent') {
      const activationEvent = String(args[0] || '');
      const activatedIds = await this.activateByEvent(activationEvent);
      return { event: activationEvent, activated: activatedIds };
    }
    if (method === '$activate') {
      const extensionId = String(args[0] || '');
      const reason = String(args[1] || 'manual');
      await this.activateExtensionById(extensionId, reason);
      return { activated: true, id: extensionId };
    }
    throw new Error(`Unsupported ExtHostExtensionService method: ${method}`);
  }

  async handleExtHostCommands(method, args, token) {
    if (method === '$executeContributedCommand') {
      const commandId = String(args[0] || '');
      const cmdArgs = args.slice(1);
      const handler = this.commandHandlers.get(commandId);
      if (!handler) {
        throw new Error(`Command '${commandId}' is not registered in extension host`);
      }
      if (token) {
        return await handler(...cmdArgs, token);
      }
      return await handler(...cmdArgs);
    }
    throw new Error(`Unsupported ExtHostCommands method: ${method}`);
  }

  handleExtHostDocumentsAndEditors(method, args) {
    if (method === '$acceptDocumentsAndEditorsDelta') {
      const delta = args[0] || {};
      if (Array.isArray(delta.removedDocuments)) {
        for (const uriStr of delta.removedDocuments) {
          const doc = this.documents.get(uriStr);
          if (doc) {
            doc.isClosed = true;
            this.documents.delete(uriStr);
            this.onDidCloseTextDocumentEmitter.fire(doc);
          }
        }
      }
      if (Array.isArray(delta.addedDocuments)) {
        for (const rawDoc of delta.addedDocuments) {
          const doc = new ExtTextDocument(rawDoc);
          this.documents.set(doc.uri.toString(), doc);
          this.onDidOpenTextDocumentEmitter.fire(doc);
        }
      }
      if (typeof delta.newActiveEditor === 'string') {
        const doc = this.documents.get(delta.newActiveEditor);
        this.activeTextEditor = doc
          ? {
              document: doc,
              selection: new Selection(0, 0, 0, 0),
              selections: [new Selection(0, 0, 0, 0)],
            }
          : undefined;
        this.onDidChangeActiveTextEditorEmitter.fire(this.activeTextEditor);
      }
      return undefined;
    }
    throw new Error(`Unsupported ExtHostDocumentsAndEditors method: ${method}`);
  }

  handleExtHostDocuments(method, args) {
    if (method === '$acceptModelChanged') {
      const uriStr = String(args[0] || '');
      const event = args[1] || {};
      const isDirty = Boolean(args[2]);
      const doc = this.documents.get(uriStr);
      if (doc) {
        const nextText = typeof event.text === 'string' ? event.text : doc.getText();
        doc._updateText(nextText, event.versionId, isDirty);
        this.onDidChangeTextDocumentEmitter.fire({
          document: doc,
          contentChanges: Array.isArray(event.changes) ? event.changes : [],
          reason: undefined,
        });
      }
      return undefined;
    }
    if (method === '$acceptModelSaved') {
      const uriStr = String(args[0] || '');
      const doc = this.documents.get(uriStr);
      if (doc) {
        doc.isDirty = false;
        this.onDidSaveTextDocumentEmitter.fire(doc);
      }
      return undefined;
    }
    throw new Error(`Unsupported ExtHostDocuments method: ${method}`);
  }

  handleExtHostConfiguration(method, args) {
    if (method === '$initializeConfiguration' || method === '$acceptConfigurationChanged') {
      this.configuration = { ...(args[0] || {}) };
      this.onDidChangeConfigurationEmitter.fire({
        affectsConfiguration: (section) => Object.keys(this.configuration).some((k) => k === section || k.startsWith(`${section}.`)),
      });
      return undefined;
    }
    throw new Error(`Unsupported ExtHostConfiguration method: ${method}`);
  }

  handleExtHostWorkspace(method, args) {
    if (method === '$initializeWorkspace' || method === '$acceptWorkspaceData') {
      const data = args[0] || {};
      if (Array.isArray(data.folders)) {
        this.setWorkspaceFolders(data.folders);
      }
      return undefined;
    }
    throw new Error(`Unsupported ExtHostWorkspace method: ${method}`);
  }

  setWorkspaceFolders(rawFolders) {
    const prev = this.workspaceFolders;
    this.workspaceFolders = rawFolders.map((f, index) => ({
      uri: typeof f.uri === 'string' ? Uri.parse(f.uri) : Uri.file(f.path || ''),
      name: f.name || path.basename(f.path || f.uri || 'workspace'),
      index: typeof f.index === 'number' ? f.index : index,
    }));
    if (prev.length > 0 || this.workspaceFolders.length > 0) {
      this.onDidChangeWorkspaceFoldersEmitter.fire({
        added: this.workspaceFolders,
        removed: prev,
      });
    }
  }

  extensionMatchesActivationEvent(ext, activationEvent) {
    if (!ext || !ext.main) return false;
    const events = Array.isArray(ext.activationEvents) ? ext.activationEvents : [];
    if (events.includes(activationEvent) || events.includes('*')) {
      return true;
    }
    if (activationEvent === 'onStartupFinished' && events.includes('onStartupFinished')) {
      return true;
    }
    if (activationEvent.startsWith('onLanguage:')) {
      return events.includes(activationEvent);
    }
    if (activationEvent.startsWith('onCommand:')) {
      if (events.includes(activationEvent)) return true;
      const cmdId = activationEvent.slice('onCommand:'.length);
      if (Array.isArray(ext.commands) && ext.commands.includes(cmdId)) return true;
    }
    return false;
  }

  async activateByEvent(activationEvent) {
    if (this.activatedEvents.has(activationEvent)) {
      return [];
    }
    this.activatedEvents.add(activationEvent);
    const matching = this.extensions.filter((ext) => this.extensionMatchesActivationEvent(ext, activationEvent));
    const newlyActivated = [];
    for (const ext of matching) {
      const didActivate = await this.activateExtensionById(ext.id, activationEvent);
      if (didActivate) newlyActivated.push(ext.id);
    }
    return newlyActivated;
  }

  async activateExtensionById(extensionId, reason) {
    if (this.activatedExtensions.has(extensionId)) {
      return false;
    }
    if (this.activatingPromises.has(extensionId)) {
      await this.activatingPromises.get(extensionId);
      return false;
    }
    const ext = this.extensionById.get(extensionId);
    if (!ext) {
      throw new Error(`Extension '${extensionId}' not found`);
    }
    if (!ext.main) {
      return false;
    }
    const promise = (async () => {
      const startLoad = Date.now();
      await this.callMainThread(MainThreadId.ExtensionService, '$onWillActivateExtension', [extensionId, reason]).catch(() => {});
      const rootDir = path.resolve(ext.path);
      const entryPath = path.resolve(rootDir, ext.main);
      if (!entryPath.startsWith(rootDir + path.sep) && entryPath !== rootDir) {
        throw new Error(`Extension '${extensionId}' main entry escapes root`);
      }
      if (!fs.existsSync(entryPath)) {
        throw new Error(`Extension '${extensionId}' main entry not found: ${entryPath}`);
      }
      let mod;
      try {
        mod = require(entryPath);
      } catch (err) {
        if (err?.code === 'ERR_REQUIRE_ESM' || String(err?.message || '').includes('import')) {
          mod = await import(pathToFileURL(entryPath).toString());
        } else {
          throw err;
        }
      }
      const codeLoadingTime = Date.now() - startLoad;
      const subscriptions = [];
      const context = {
        subscriptions,
        extensionPath: rootDir,
        extensionUri: Uri.file(rootDir),
        globalState: new Memento(),
        workspaceState: new Memento(),
        secrets: {
          async get() { return undefined; },
          async store() {},
          async delete() {},
        },
        asAbsolutePath: (rel) => path.resolve(rootDir, rel),
      };
      const startAct = Date.now();
      let exportsObj;
      if (typeof mod?.activate === 'function') {
        exportsObj = await mod.activate(context);
      }
      const activateCallTime = Date.now() - startAct;
      this.activatedExtensions.set(extensionId, {
        ext,
        exports: exportsObj,
        subscriptions,
        deactivate: typeof mod?.deactivate === 'function' ? mod.deactivate : null,
      });
      await this.callMainThread(MainThreadId.ExtensionService, '$onDidActivateExtension', [
        extensionId,
        codeLoadingTime,
        activateCallTime,
        false,
        '',
      ]).catch(() => {});
      return true;
    })();
    this.activatingPromises.set(extensionId, promise);
    try {
      return await promise;
    } catch (err) {
      await this.callMainThread(MainThreadId.ExtensionService, '$onDidActivateExtension', [
        extensionId,
        0,
        0,
        true,
        err?.message || String(err),
      ]).catch(() => {});
      throw err;
    } finally {
      this.activatingPromises.delete(extensionId);
    }
  }
}

const runtime = new ExtensionHostRuntime();
runtime.connect().catch((err) => {
  console.error('[veasel-exthost] fatal connection error:', err);
  process.exit(1);
});
