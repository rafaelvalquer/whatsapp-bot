// actions.js
// Cada função recebe { state, input, ws }. Use state.data para guardar dados.

module.exports = {
  async salvarUserId({ state, input }) {
    state.data.numConta = input;
  },
  // outras actions opcionais...
};
