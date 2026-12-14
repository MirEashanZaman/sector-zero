import path from 'node:path';
import { open, readFile, stat } from 'node:fs/promises';
import {
  brotliCompress,
  constants as zlibConstants,
  gzip,
} from 'node:zlib';
import { Readable } from 'node:stream';

export const STATIC_CACHE_MAX_BYTES = 32 * 1024 * 1024;
export const STATIC_CACHE_MAX_FILE_BYTES = 4 * 1024 * 1024;
export const STATIC_CACHE_MAX_PENDING_COMPRESSIONS = 2;
export const STATIC_CACHE_MAX_PENDING_LOADS = 4;

const COMPRESSIBLE_EXTENSIONS = new Set([
  '.html', '.css', '.js', '.mjs', '.json', '.svg', '.hdr', '.glb',
]);

function getVersion(fileStat) {
  return [
    fileStat.dev,
    fileStat.ino,
    fileStat.size,
    fileStat.mtimeMs,
    fileStat.ctimeMs,
  ].join(':');
}

function getEtag(fileStat) {
  return `W/"${fileStat.size.toString(16)}-${Math.floor(fileStat.mtimeMs).toString(16)}"`;
}

function staticFileChangedError() {
  const error = new Error('Static file changed while it was being read');
  error.code = 'ERR_STATIC_FILE_CHANGED';
  return error;
}

function compressBuffer(compressor, input, options) {
  return new Promise((resolve, reject) => {
    try {
      compressor(input, options, (error, output) => {
        if (error) reject(error);
        else resolve(output);
      });
    } catch (error) {
      reject(error);
    }
  });
}

function validateLimit(value, name, allowZero = false) {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) {
    throw new RangeError(`${name} must be a ${allowZero ? 'non-negative' : 'positive'} safe integer`);
  }
}

export class StaticCache {
  constructor({
    maxBytes = STATIC_CACHE_MAX_BYTES,
    maxFileBytes = STATIC_CACHE_MAX_FILE_BYTES,
    maxPendingCompressions = STATIC_CACHE_MAX_PENDING_COMPRESSIONS,
    maxPendingLoads = STATIC_CACHE_MAX_PENDING_LOADS,
    statFile = stat,
    readFileContents = readFile,
    openFile = open,
    brotliCompressor = brotliCompress,
    gzipCompressor = gzip,
  } = {}) {
    validateLimit(maxBytes, 'maxBytes');
    validateLimit(maxFileBytes, 'maxFileBytes');
    validateLimit(maxPendingCompressions, 'maxPendingCompressions', true);
    validateLimit(maxPendingLoads, 'maxPendingLoads');

    this.maxBytes = maxBytes;
    this.maxFileBytes = maxFileBytes;
    this.maxPendingCompressions = maxPendingCompressions;
    this.maxPendingLoads = maxPendingLoads;
    this._statFile = statFile;
    this._readFileContents = readFileContents;
    this._openFile = openFile;
    this._compressors = {
      br: brotliCompressor,
      gzip: gzipCompressor,
    };
    this._entries = new Map();
    this._pendingLoads = new Map();
    this._pendingCompressions = new Map();
    this._pathStates = new Map();
    this._bytes = 0;
  }

  async getFile(filePath, extension = path.extname(filePath)) {
    const key = path.resolve(filePath);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const fileStat = await this._statFile(key);
      if (!fileStat.isFile()) {
        const error = new Error('Not a file');
        error.code = 'ENOENT';
        throw error;
      }

      const version = getVersion(fileStat);
      const generation = this._observeVersion(key, version);
      const cached = this._entries.get(key);
      if (cached && cached.version === version) {
        this._touch(cached);
        return cached;
      }

      if (cached) this._remove(cached);

      if (fileStat.size > this.maxFileBytes || fileStat.size > this.maxBytes) {
        this._prunePathState(key);
        return this._streamEntry(key, fileStat, version, generation);
      }

      const loadKey = `${key}\0${version}`;
      let pending = this._pendingLoads.get(loadKey);
      if (!pending) {
        if (this._pendingLoads.size >= this.maxPendingLoads) {
          this._prunePathState(key);
          return this._streamEntry(key, fileStat, version, generation);
        }
        pending = this._loadFile(key, extension, fileStat, version, generation);
        this._pendingLoads.set(loadKey, pending);
      }

      let entry;
      try {
        entry = await pending;
      } finally {
        if (this._pendingLoads.get(loadKey) === pending) {
          this._pendingLoads.delete(loadKey);
        }
        this._prunePathState(key);
      }
      if (entry) return entry;
    }

    throw staticFileChangedError();
  }

  async getCompressed(entry, encoding) {
    if (encoding !== 'br' && encoding !== 'gzip') {
      throw new TypeError(`Unsupported compression encoding: ${encoding}`);
    }
    if (!entry.raw || !entry.compressible) return null;

    const cached = entry.compressed[encoding];
    if (cached) {
      this._touch(entry);
      return cached;
    }

    const compressionKey = `${entry.path}\0${entry.version}\0${encoding}`;
    const existing = this._pendingCompressions.get(compressionKey);
    if (existing) return existing;
    if (this._pendingCompressions.size >= this.maxPendingCompressions) return null;

    const promise = this._compressAndCache(entry, encoding);
    this._pendingCompressions.set(compressionKey, promise);
    try {
      return await promise;
    } finally {
      if (this._pendingCompressions.get(compressionKey) === promise) {
        this._pendingCompressions.delete(compressionKey);
      }
      this._prunePathState(entry.path);
    }
  }

  async openReadStream(entry) {
    if (!entry.streamOnly) {
      throw new TypeError('Only uncached entries can be streamed');
    }
    const handle = await this._openFile(entry.path, 'r');
    try {
      const currentStat = await handle.stat();
      if (!currentStat.isFile() || getVersion(currentStat) !== entry.version) {
        throw staticFileChangedError();
      }
      return Readable.from((async function* () {
        let source;
        let lastChunk = null;
        try {
          const options = { autoClose: false };
          if (entry.size > 0) {
            options.start = 0;
            options.end = entry.size - 1;
          }
          source = handle.createReadStream(options);
          for await (const chunk of source) {
            if (lastChunk) yield lastChunk;
            lastChunk = chunk;
          }

          const finalStat = await handle.stat();
          if (!finalStat.isFile() || getVersion(finalStat) !== entry.version) {
            throw staticFileChangedError();
          }
          if (lastChunk) yield lastChunk;
        } finally {
          if (source && !source.destroyed) source.destroy();
          await handle.close();
        }
      })(), { objectMode: false });
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  invalidate(filePath) {
    const key = path.resolve(filePath);
    const currentState = this._pathStates.get(key);
    this._pathStates.set(key, {
      version: null,
      generation: (currentState ? currentState.generation : 0) + 1,
    });
    const entry = this._entries.get(key);
    if (entry) this._remove(entry);
    this._prunePathState(key);
  }

  clear() {
    for (const [key, state] of this._pathStates) {
      this._pathStates.set(key, { version: null, generation: state.generation + 1 });
    }
    this._entries.clear();
    this._bytes = 0;
    for (const key of this._pathStates.keys()) this._prunePathState(key);
  }

  getStats() {
    return {
      entries: this._entries.size,
      bytes: this._bytes,
      maxBytes: this.maxBytes,
      maxFileBytes: this.maxFileBytes,
      maxPendingCompressions: this.maxPendingCompressions,
      maxPendingLoads: this.maxPendingLoads,
      pendingCompressions: this._pendingCompressions.size,
      pendingLoads: this._pendingLoads.size,
    };
  }

  async _loadFile(key, extension, fileStat, version, generation) {
    const raw = await this._readFileContents(key);
    const currentStat = await this._statFile(key);
    if (
      !currentStat.isFile() ||
      getVersion(currentStat) !== version ||
      raw.length !== fileStat.size ||
      this._pathStates.get(key)?.generation !== generation
    ) {
      return null;
    }

    const current = this._entries.get(key);
    if (current && current.version === version) {
      this._touch(current);
      return current;
    }

    const entry = {
      path: key,
      version,
      generation,
      etag: getEtag(fileStat),
      size: raw.length,
      raw,
      compressed: { br: null, gzip: null },
      bytes: raw.length,
      compressible: COMPRESSIBLE_EXTENSIONS.has(extension) && raw.length >= 1024,
      streamOnly: false,
    };
    this._makeRoom(entry.bytes);
    if (this._bytes + entry.bytes > this.maxBytes) return entry;
    this._entries.set(key, entry);
    this._bytes += entry.bytes;
    return entry;
  }

  _streamEntry(key, fileStat, version, generation) {
    return {
      path: key,
      version,
      generation,
      etag: getEtag(fileStat),
      size: fileStat.size,
      raw: null,
      compressed: { br: null, gzip: null },
      bytes: 0,
      compressible: false,
      streamOnly: true,
    };
  }

  async _compressAndCache(entry, encoding) {
    const options = encoding === 'br'
      ? { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } }
      : { level: 6 };
    const output = await compressBuffer(this._compressors[encoding], entry.raw, options);

    let currentStat;
    try {
      currentStat = await this._statFile(entry.path);
    } catch {
      this._removeIfCurrent(entry);
      return output;
    }

    const currentVersion = getVersion(currentStat);
    const currentGeneration = currentVersion === entry.version
      ? this._pathStates.get(entry.path)?.generation
      : this._observeVersion(entry.path, currentVersion);
    if (currentVersion !== entry.version || currentGeneration !== entry.generation) {
      this._removeIfCurrent(entry);
      return output;
    }

    if (this._entries.get(entry.path) === entry) {
      if (entry.bytes + output.length > this.maxBytes) return output;
      this._makeRoom(output.length, entry);
      if (
        this._entries.get(entry.path) === entry &&
        this._bytes + output.length <= this.maxBytes
      ) {
        entry.compressed[encoding] = output;
        entry.bytes += output.length;
        this._bytes += output.length;
        this._touch(entry);
      }
    }
    return output;
  }

  _observeVersion(key, version) {
    const current = this._pathStates.get(key);
    if (current && current.version === version) return current.generation;
    const state = {
      version,
      generation: current ? current.generation + 1 : 1,
    };
    this._pathStates.set(key, state);
    return state.generation;
  }

  _makeRoom(requiredBytes, protectedEntry = null) {
    while (this._bytes + requiredBytes > this.maxBytes) {
      let victim = null;
      for (const entry of this._entries.values()) {
        if (entry !== protectedEntry) {
          victim = entry;
          break;
        }
      }
      if (!victim) return;
      this._remove(victim);
      this._prunePathState(victim.path);
    }
  }

  _touch(entry) {
    if (this._entries.get(entry.path) !== entry) return;
    this._entries.delete(entry.path);
    this._entries.set(entry.path, entry);
  }

  _removeIfCurrent(entry) {
    if (this._entries.get(entry.path) === entry) this._remove(entry);
  }

  _remove(entry) {
    if (this._entries.get(entry.path) !== entry) return;
    this._entries.delete(entry.path);
    this._bytes -= entry.bytes;
  }

  _prunePathState(key) {
    if (this._entries.has(key)) return;
    const prefix = `${key}\0`;
    for (const pendingKey of this._pendingLoads.keys()) {
      if (pendingKey.startsWith(prefix)) return;
    }
    for (const pendingKey of this._pendingCompressions.keys()) {
      if (pendingKey.startsWith(prefix)) return;
    }
    this._pathStates.delete(key);
  }
}
