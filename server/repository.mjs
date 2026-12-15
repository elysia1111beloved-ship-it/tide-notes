import { sha256Hex, normalizeEmail } from "./security.mjs";

export const STORE_NAME = "tide-todo";

const userKey = (id) => `users/${id}`;
const emailIndexKey = (email) => `email-index/${sha256Hex(normalizeEmail(email))}`;
const sessionKey = (tokenHash) => `sessions/${tokenHash}`;
const taskKey = (userId, taskId) => `todos/${userId}/${taskId}`;
const throttleKey = (key) => `throttle/${key}`;

/**
 * Small persistence layer on top of a Blob store.
 * Production uses Netlify Blobs with strong consistency; tests inject an
 * in-memory store that implements the same tiny interface.
 */
export class BlobRepository {
  constructor(store) {
    if (!store) throw new Error("A blob store is required");
    this.store = store;
  }

  async getUser(id) {
    if (typeof id !== "string") return null;
    return this.store.get(userKey(id), { type: "json" });
  }

  async getUserByEmail(email) {
    const index = await this.store.get(emailIndexKey(email), { type: "json" });
    if (!index?.userId) return null;
    const user = await this.getUser(index.userId);
    if (!user || normalizeEmail(user.email) !== normalizeEmail(email)) return null;
    return user;
  }

  /**
   * Atomically claims the email address. A failed claim removes the freshly
   * created user so an orphan cannot block a later registration attempt.
   */
  async createUser(user) {
    const created = await this.store.setJSON(userKey(user.id), user, { onlyIfNew: true });
    if (!created?.modified) return false;
    const claimed = await this.store.setJSON(
      emailIndexKey(user.email),
      { userId: user.id },
      { onlyIfNew: true },
    );
    if (!claimed?.modified) {
      await this.store.delete(userKey(user.id));
      return false;
    }
    return true;
  }

  async createSession(tokenHash, session) {
    await this.store.setJSON(sessionKey(tokenHash), session);
  }

  async getSession(tokenHash) {
    return this.store.get(sessionKey(tokenHash), { type: "json" });
  }

  async deleteSession(tokenHash) {
    await this.store.delete(sessionKey(tokenHash));
  }

  async createTask(task) {
    const result = await this.store.setJSON(taskKey(task.userId, task.id), task, {
      onlyIfNew: true,
    });
    return Boolean(result?.modified);
  }

  async getTask(userId, taskId) {
    return this.store.get(taskKey(userId, taskId), { type: "json" });
  }

  async saveTask(task) {
    await this.store.setJSON(taskKey(task.userId, task.id), task);
  }

  async listTasks(userId) {
    const prefix = `todos/${userId}/`;
    const tasks = [];
    for await (const page of this.store.list({ prefix, paginate: true })) {
      const rows = await Promise.all(
        page.blobs.map((blob) => this.store.get(blob.key, { type: "json" })),
      );
      for (const row of rows) {
        if (row) tasks.push(row);
      }
    }
    return tasks;
  }

  async getLoginThrottle(key) {
    return this.store.get(throttleKey(key), { type: "json" });
  }

  async setLoginThrottle(key, value) {
    await this.store.setJSON(throttleKey(key), value);
  }

  async clearLoginThrottle(key) {
    await this.store.delete(throttleKey(key));
  }
}

