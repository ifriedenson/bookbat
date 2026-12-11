/**
 * Minimal Chrome DevTools Protocol client used by the BookBat verification run.
 * Node 24 ships a global WebSocket, so this needs no dependencies.
 */
export async function connect(port = 9222, onEvent = () => {}) {
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page =
    list.find((target) => target.type === "page" && target.url.includes("/index.html")) ??
    list.find((target) => target.type === "page");
  if (!page) throw new Error("Obsidian did not expose a page target over CDP.");

  const socket = new WebSocket(page.webSocketDebuggerUrl);
  let nextId = 0;
  const pending = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(`${message.error.message} (${message.error.code})`));
      else resolve(message.result);
      return;
    }
    if (message.method) onEvent(message);
  };
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error("Could not open the CDP socket."));
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });

  await send("Runtime.enable");
  await send("Page.enable");

  async function evaluate(expression) {
    const result = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      const exception = result.exceptionDetails.exception;
      const description = exception?.description ?? result.exceptionDetails.text;
      throw new Error(description);
    }
    return result.result.value;
  }

  async function screenshot() {
    const result = await send("Page.captureScreenshot", { format: "png" });
    return Buffer.from(result.data, "base64");
  }

  return { evaluate, send, screenshot, close: () => socket.close(), target: page };
}

export async function waitFor(evaluate, expression, { timeoutMs = 20000, intervalMs = 200 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await evaluate(expression);
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(
    `Timed out waiting for: ${expression}${lastError ? ` (last error: ${lastError.message})` : ""}`,
  );
}
