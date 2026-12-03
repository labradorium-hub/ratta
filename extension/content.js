// Best-effort reader of the current conversation. EXTERNAL: selectors change often.
// Sends a message array to the service worker, which normalizes + posts to the hub.
(function () {
  const site = location.hostname.includes("claude.ai") ? "claude"
             : (location.hostname.includes("chatgpt.com") || location.hostname.includes("openai.com")) ? "chatgpt" : null;
  if (!site) return;

  function extract() {
    // Generic: each turn is an element carrying text; role inferred from data attrs/class.
    const nodes = document.querySelectorAll(
      '[data-testid^="user-message"], [data-message-author-role="user"], [data-message-author-role="assistant"], .user-message, .assistant-message'
    );
    const out = [];
    const list = nodes.length ? nodes : document.querySelectorAll("main [class*='message']");
    list.forEach((el) => {
      const roleAttr = el.getAttribute("data-message-author-role") || "";
      const cls = (el.className || "") + "";
      const isUser = roleAttr === "user" || /user/i.test(cls) || el.matches('[data-testid^="user-message"]');
      const text = (el.innerText || el.textContent || "").trim();
      if (text) out.push({ role: isUser ? "user" : "assistant", content: text });
    });
    return out;
  }

  function sessionId() {
    const m = location.pathname.match(/\/(?:chat|c|new)\/([0-9a-fA-F-]{8,})/) || location.pathname.match(/([0-9a-f]{8}-[0-9a-f-]{20,})/);
    return m ? m[1] : (location.pathname.replace(/[^a-zA-Z0-9]+/g, "_").slice(0, 80) || "web");
  }

  // Expose a manual capture (popup) and a light auto-capture on new turns.
  window.__rattaExtract = () => ({ site, sessionId: sessionId(), url: location.href, messages: extract() });

  let lastLen = 0;
  setInterval(() => {
    const snap = window.__rattaExtract();
    if (snap.messages.length && snap.messages.length !== lastLen) {
      lastLen = snap.messages.length;
      chrome.runtime.sendMessage({ type: "ratta:capture", payload: snap }).catch(() => {});
    }
  }, 15000);

  chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
    if (msg && msg.type === "ratta:capture-now") {
      const snap = window.__rattaExtract();
      chrome.runtime.sendMessage({ type: "ratta:capture", payload: snap }).catch(() => {});
      sendResponse({ count: snap.messages.length });
    }
  });
})();
