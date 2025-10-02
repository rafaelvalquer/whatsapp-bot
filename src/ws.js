// ws.js
const axios = require("axios");

const GEMINI_BASE =
  process.env.GEMINI_BASE || "https://generativelanguage.googleapis.com/v1beta";
const GEMINI_KEY = process.env.GEMINI_API_KEY;
if (!GEMINI_KEY) throw new Error("Defina GEMINI_API_KEY no .env");

const gen = axios.create({
  baseURL: GEMINI_BASE,
  timeout: 20000,
  params: { key: GEMINI_KEY },
  headers: { "Content-Type": "application/json" },
});

const unwrap = (p) => p.then((r) => r.data);
const toParts = (input) =>
  Array.isArray(input) ? input : [{ text: String(input) }];

function extractText(data) {
  return (
    data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || ""
  );
}

module.exports = {
  async geminiText(prompt, opts = {}) {
    const model = opts.model || process.env.GEMINI_MODEL || "gemini-2.5-flash";
    const body = {
      contents: [{ role: "user", parts: toParts(prompt) }],
      systemInstruction: opts.system
        ? { parts: [{ text: String(opts.system) }] }
        : undefined,
      generationConfig: opts.generationConfig,
      safetySettings: opts.safetySettings,
    };
    const data = await unwrap(
      gen.post(`/models/${model}:generateContent`, body)
    );
    return { text: extractText(data), raw: data };
  },

  async geminiChat(contents, opts = {}) {
    const model = opts.model || process.env.GEMINI_MODEL || "gemini-2.5-pro";
    const body = {
      contents,
      systemInstruction: opts.system
        ? { parts: [{ text: String(opts.system) }] }
        : undefined,
      generationConfig: opts.generationConfig,
      safetySettings: opts.safetySettings,
    };
    const data = await unwrap(
      gen.post(`/models/${model}:generateContent`, body)
    );
    return { text: extractText(data), raw: data };
  },

  async geminiEmbed(text, opts = {}) {
    const model = opts.model || "text-embedding-004";
    const body = { content: { parts: [{ text: String(text) }] } };
    return unwrap(gen.post(`/models/${model}:embedContent`, body));
  },
};

/*


geminiText(prompt, opts)
Uma rodada. Você passa string e recebe texto. Internamente monta contents com um único turno do usuário. Use para perguntas avulsas, sem histórico.

geminiChat(contents, opts)
Múltiplas rodadas. Você passa contents completos no formato da API
[{ role: "user"|"model", parts: [{ text }] }, ...]. Mantém contexto. Use para chat contínuo.

geminiEmbed(text, opts)
Gera vetor de embedding para busca semântica/RAG. Entrada é string. Saída é vetor numérico dentro da resposta da API.

Regras práticas:

Pergunta simples → geminiText.

Conversa com histórico → geminiChat (vá empilhando turns em contents).

Indexar/buscar documentos → geminiEmbed.

Saídas:

geminiText e geminiChat retornam { text, raw }, onde text é o melhor resumo da resposta.

geminiEmbed retorna o payload bruto da API com o vetor em data.embedding.values.

*/
