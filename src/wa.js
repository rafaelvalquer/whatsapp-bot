require("dotenv").config();
const { Client, LocalAuth } = require("whatsapp-web.js");
const qrcode = require("qrcode-terminal");
const ThreadManager = require("./thread/ThreadManager");

const tm = new ThreadManager();

// ---- Fila por usuário ----
const outbox = new Map(); // from -> Promise
function enqueueSend(to, text) {
  const prev = outbox.get(to) || Promise.resolve();
  const next = prev
    .then(() => client.sendMessage(to, text))
    .catch(() => {})
    .finally(() => {});
  outbox.set(to, next);
  return next;
}

const client = new Client({
  authStrategy: new LocalAuth(),
  puppeteer: { headless: true },
});
client.on("qr", (qr) => qrcode.generate(qr, { small: true }));
client.on("ready", () => console.log("WA pronto"));

client.on("message", async (msg) => {
  const from = msg.from;
  const w = tm.getOrCreate(from);

  const firstTime = !w._bound; // worker recém-criado
  if (firstTime) {
    w.on("message", async (m) => {
      if (m.type === "send") await enqueueSend(from, m.text);
    });
    // ao sair, nada fica pendurado
    w.on("exit", () => {
      /* opcional: log */
    });
    w._bound = true;
  }
  w.lastUsed = Date.now();

  if (firstTime) {
    try {
      const chat = await msg.getChat();
      await chat.sendSeen();
      await msg.react("👋");
    } catch {}
    const c = await msg.getContact();
    const display = c.pushname || c.name || c.shortName || from.split("@")[0];
    w.postMessage({ type: "start", meta: { name: display } });
    return;
  }

  w.postMessage({ type: "input", text: msg.body });
});

client.initialize();

setInterval(() => tm.cleanupIdle(15 * 60 * 1000), 60 * 1000);
setInterval(() => {
  console.log(
    `[threads] total=${tm.size()} users=${tm.list().join(",") || "-"}`
  );
}, 60 * 1000);
