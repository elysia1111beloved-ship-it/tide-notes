/**
 * In-memory test double for the subset of Netlify Blobs used by the app.
 * Conditional writes are synchronous so concurrency tests are deterministic.
 */
export class MemoryBlobStore {
  constructor() {
    this.items = new Map();
    this.version = 0;
  }

  async get(key, options = {}) {
    const entry = this.items.get(key);
    if (!entry) return null;
    if (options.type === "json") return structuredClone(entry.value);
    return entry.value;
  }

  async setJSON(key, value, options = {}) {
    if (options.onlyIfNew && this.items.has(key)) return { modified: false };
    if (options.onlyIfMatch) {
      const entry = this.items.get(key);
      if (!entry || entry.etag !== options.onlyIfMatch) return { modified: false };
    }
    const etag = `"v${++this.version}"`;
    this.items.set(key, { value: structuredClone(value), etag });
    return { modified: true, etag };
  }

  async delete(key) {
    this.items.delete(key);
  }

  list(options = {}) {
    const { prefix = "", paginate = false } = options;
    const blobs = [...this.items.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, entry]) => ({ key, etag: entry.etag }));
    if (paginate) {
      return (async function* pages() {
        yield { blobs, directories: [] };
      })();
    }
    return Promise.resolve({ blobs, directories: [] });
  }

  dump() {
    return [...this.items.entries()].map(([key, entry]) => [key, entry.value]);
  }
}

