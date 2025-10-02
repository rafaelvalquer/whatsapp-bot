//src/thread/userWorker.js

const { parentPort, workerData } = require("worker_threads");
const actions = require("../actions");
const ws = require("../ws");
const flow = require("../flow.json");

const S = { nodeId: flow.start || "saudacao", data: {}, awaiting: null };
const node = (id) => flow.nodes[id];
const norm = (s) =>
  String(s || "")
    .trim()
    .toLowerCase();
const asMenu = (opts = []) =>
  !opts.length
    ? ""
    : "\n" + opts.map((o, i) => `${i + 1}) ${o.label}`).join("\n");
const render = (tpl, data) =>
  String(tpl || "").replace(/\{\{(\w+)\}\}/g, (_, k) => data[k] ?? "");

//#region Funções

// --- Inatividade ---
const IDLE_WARN_MS = 1 * 60 * 1000; // 5 min
const IDLE_CLOSE_MS = 10 * 60 * 1000; // 10 min
let warnTimer = null,
  closeTimer = null;

// timers globais (se existir)
function clearIdle() {
  if (typeof warnTimer !== "undefined" && warnTimer) clearTimeout(warnTimer);
  if (typeof closeTimer !== "undefined" && closeTimer) clearTimeout(closeTimer);
}

function bumpIdle() {
  if (warnTimer) clearTimeout(warnTimer);
  if (closeTimer) clearTimeout(closeTimer);

  warnTimer = setTimeout(() => {
    send("Você ainda está aí?"); // aviso 5 min
  }, IDLE_WARN_MS);

  closeTimer = setTimeout(async () => {
    send("Sessão encerrada por inatividade.");
    await enter("fim"); // mostra mensagem final (se existir no flow)
    setTimeout(() => process.exit(0), 400); // encerra o worker (canal)
  }, IDLE_CLOSE_MS);
}

function send(text) {
  parentPort.postMessage({ type: "send", text });
}

/* ========= Aguardar próxima mensagem do usuário ========= */
function waitNext(cb) {
  S.awaiting = cb;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/* ========= Router central ========= */
async function routeToHandlerIfAny(id) {
  S.nodeId = id;
  const n = node(id);
  if (n?.type === "task" && handlers[id]) return handlers[id]();
  if (handlers[id]) return handlers[id]();
  return enter(id);
}

/* ========= Suas novas APIs ========= */
// 1) next("proximaFuncao") => vai para o próximo handler/nó
function next(id) {
  // << nome pedido
  return routeToHandlerIfAny(id);
}

// 2) menuReturn("label") => escolhe opção por label no nó atual e segue
async function menuReturn(label, input) {
  // << nome pedido
  const n = node(S.nodeId);
  if (!n?.options?.length) return enter(S.nodeId);

  const opt = n.options.find((o) => norm(o.label) === norm(label));
  if (!opt) {
    send("Configuração inválida. Opção não encontrada.");
    return enter(S.nodeId);
  }

  // executa actions da opção, se houver
  if (Array.isArray(opt.actions)) {
    for (const a of opt.actions) {
      if (typeof actions[a] === "function") {
        await actions[a]({ state: S, ws, input });
      }
    }
  }
  return routeToHandlerIfAny(opt.next || n.next);
}

const gemNorm = (s) =>
  String(s || "")
    .trim()
    .toLowerCase();

async function handleGemLoop(ret) {
  const msg = String(ret || "").trim();
  if (!msg) {
    send("Digite algo ou 'sair'.");
    return waitNext(handleGemLoop);
  }

  if (gemNorm(msg) === "sair") {
    send("Ok. Voltando ao menu.");
    S.data.gem_contents = []; // zera histórico (opcional)
    return next("menu_principal");
  }

  // histórico: contents no formato da API
  S.data.gem_contents = S.data.gem_contents || [];
  S.data.gem_contents.push({ role: "user", parts: [{ text: msg }] });

  try {
    // chamada com contexto
    const { text, raw } = await ws.geminiChat(S.data.gem_contents);
    const aiText = text || "Sem resposta.";

    // salva resposta do modelo no histórico
    const parts = raw?.candidates?.[0]?.content?.parts || [{ text: aiText }];
    S.data.gem_contents.push({ role: "model", parts });

    send(aiText + "\n\n(digite 'sair' para voltar ao menu)");
    bumpIdle?.();
    return waitNext(handleGemLoop); // continua no loop
  } catch (e) {
    send("Erro ao consultar a IA. Tente novamente mais tarde.");
    return next("menu_principal");
  }
}

/* ========= Engine ========= */
async function enter(id) {
  S.nodeId = id;
  const n = node(id);

  if (n?.type === "task") {
    return routeToHandlerIfAny(id); // delega ao handler homônimo
  }

  if (Array.isArray(n.onEnter)) {
    for (const a of n.onEnter) {
      if (typeof actions[a] === "function") await actions[a]({ state: S, ws });
    }
  }

  if (n.type === "choice") {
    send(render(n.prompt, S.data) + asMenu(n.options));
    bumpIdle();
    return waitNext((ret) => handleChoice(n, ret));
  }

  if (n.type === "input") {
    send(render(n.prompt, S.data));
    bumpIdle();
    return waitNext(async (ret) => {
      if (Array.isArray(n.onInput)) {
        for (const a of n.onInput) {
          if (typeof actions[a] === "function") {
            await actions[a]({ state: S, ws, input: ret });
          }
        }
      }
      return routeToHandlerIfAny(n.next);
    });
  }

  // terminal
  send(render(n.prompt, S.data));
  bumpIdle();
}

function resolveOpt(n, txt) {
  const t = norm(txt);
  const byKey = n.options?.find((o) => norm(o.key) === t);
  const byLabel = n.options?.find((o) => norm(o.label) === t);
  if (byKey) return byKey;
  if (byLabel) return byLabel;
  const idx = parseInt(t, 10) - 1;
  return Number.isInteger(idx) && idx >= 0 ? n.options?.[idx] : null;
}

async function handleChoice(n, txt) {
  const opt = resolveOpt(n, txt);
  if (!opt) {
    send((n.fallback || "Opção inválida.") + asMenu(n.options));
    return waitNext((ret) => handleChoice(n, ret));
  }
  if (Array.isArray(opt.actions)) {
    for (const a of opt.actions) {
      if (typeof actions[a] === "function") {
        await actions[a]({ state: S, ws, input: txt });
      }
    }
  }
  return routeToHandlerIfAny(opt.next || n.next);
}

/* ===== Handlers específicos  ===== */
const handlers = {
  async consultar_saldo() {
    const n = node("consultar_saldo");
    send(render(n.prompt, S.data)); // "Estamos consultando seu saldo"
    await sleep(150); // pequeno buffer
    bumpIdle(); // <- aqui
    S.data.saldo = "20"; // mock
    return next("saldo_show"); // sua API que roteia

    /*
    try {
      const resp = await ws.pesquisarSaldo(numConta);
      S.data.saldo = resp.saldo;
      return enter("saldo_show");
    } catch {
      send("Erro ao consultar saldo.");
      return enter("menu_principal");
    } */
  },

  async saldo_show() {
    const n = node("saldo_show");
    send(render(n.prompt, S.data) + asMenu(n.options));
    bumpIdle(); // <- aqui
    return waitNext((ret) => handleChoice(n, ret));
  },

  async cancelar() {
    const n = node("cancelar");
    send(render(n.prompt, S.data));
    return waitNext(async (ret) => {
      console.log(ret);
      const txt = norm(ret);
      if (txt === "voltar") return next("menu_principal");

      const dataOk = true;
      if (!dataOk) {
        send("Data inválida. Use DD/MM/AAAA ou digite 'voltar'.");
        return handlers.cancelar(); // repete
      }

      // opcional: chamar API de cancelamento aqui
      // const r = await ws.cancelar({ nascimento: dataOk, conta: S.data.numConta });

      S.data.nascimento = dataOk;
      return next("cancelar_proc");
    });
  },

  async gemini() {
    const n = node("gemini");
    send(render(n.prompt, S.data));
    bumpIdle?.();
    return waitNext(handleGemLoop); // entra no loop
  },

  async cancelar_proc() {
    const n = node("cancelar_proc");
    send(render(n.prompt, S.data) + asMenu(n.options));
    return waitNext((ret) => handleChoice(n, ret));
  },

  async fim() {
    const n = node("fim");
    send(render(n.prompt, S.data)); // "Até logo."
    clearIdle();
    S.awaiting = null;
    // opcional: limpar dados da sessão antes de sair
    S.data = {};
    // dá tempo da mensagem sair e encerra o worker (canal)
    setTimeout(() => process.exit(0), 300);
  },
};

/* ========= Bootstrap de mensagens ========= */
parentPort.on("message", (m) => {
  if (m?.type === "start") {
    bumpIdle();
    if (m.meta?.name) S.data.nome = m.meta.name;
    return routeToHandlerIfAny(S.nodeId);
  }
  if (m?.type === "input") {
    bumpIdle();
    return S.awaiting ? S.awaiting(m.text) : routeToHandlerIfAny(S.nodeId);
  }
});
