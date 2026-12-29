(function () {
  "use strict";
  const pluginId = "spell-checker";
  const { token, parentOrigin } = JSON.parse(window.name);
  window.name = "";
  const channel = new MessageChannel();
  const button = document.querySelector("#check");
  const pending = new Map();
  let sequence = 0;

  function request(capability, payload = {}) {
    const requestId = `${pluginId}-${++sequence}`;
    parent.postMessage(
      { source: "editra-plugin", pluginId, token, type: "request", requestId, capability, payload },
      parentOrigin,
    );
    return new Promise((resolve, reject) => pending.set(requestId, { resolve, reject }));
  }

  channel.port1.onmessage = (event) => {
    const message = event.data;
    if (!message || message.source !== "editra-host" || message.pluginId !== pluginId || message.token !== token) return;
    if (message.type === "init") button.disabled = false;
    if (message.type === "response") {
      const operation = pending.get(message.requestId);
      if (!operation) return;
      pending.delete(message.requestId);
      message.error ? operation.reject(new Error(message.error)) : operation.resolve(message.result);
    }
  };

  button.addEventListener("click", async () => {
    const output = document.querySelector("#result");
    try {
      const text = await request("document.readText");
      const words = String(text).trim().split(/\s+/).filter(Boolean);
      const repeated = words.filter((word, index) =>
        index > 0 && word.toLowerCase() === words[index - 1].toLowerCase(),
      );
      output.textContent = repeated.length
        ? `Possible repeated words: ${[...new Set(repeated)].join(", ")}`
        : `Checked ${words.length} words; no adjacent repeats found.`;
    } catch (error) {
      output.textContent = error.message;
    }
  });

  parent.postMessage({ source: "editra-plugin", pluginId, token, type: "ready" }, parentOrigin, [channel.port2]);
})();
