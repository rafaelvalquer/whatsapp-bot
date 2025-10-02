const { Worker } = require("worker_threads");

class ThreadManager {
  constructor() {
    this.map = new Map();
  }

  size() {
    return this.map.size;
  }
  list() {
    return Array.from(this.map.keys());
  }

  getOrCreate(userId) {
    if (this.map.has(userId)) {
      const w = this.map.get(userId);
      w.lastUsed = Date.now();
      return w;
    }
    const worker = new Worker(require.resolve("./userWorker.js"), {
      workerData: { userId },
    });
    worker.lastUsed = Date.now();
    worker.on("exit", (code) => {
      this.map.delete(userId);
      console.log(
        `[threads] exit user=${userId} code=${code} total=${this.size()}`
      );
    });
    this.map.set(userId, worker);
    console.log(`[threads] create user=${userId} total=${this.size()}`);
    return worker;
  }

  cleanupIdle(ttlMs) {
    const now = Date.now();
    for (const [id, w] of this.map.entries()) {
      if (now - (w.lastUsed || now) > ttlMs) {
        console.log(`[threads] cleanup idle user=${id}`);
        try {
          w.terminate();
        } catch {}
        this.map.delete(id);
      }
    }
    console.log(`[threads] cleanup done total=${this.size()}`);
  }
}
module.exports = ThreadManager;
