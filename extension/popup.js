chrome.storage.sync.get(["hubUrl", "token"], (v) => { hub.value = v.hubUrl || "http://127.0.0.1:8791"; token.value = v.token || ""; });
save.onclick = () => { chrome.storage.sync.set({ hubUrl: hub.value, token: token.value }, () => { msg.textContent = "saved"; }); };
cap.onclick = () => {
  chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
    chrome.tabs.sendMessage(tab.id, { type: "ratta:capture-now" }, (r) => { msg.textContent = r && r.count ? ("captured " + r.count + " turns") : "no active tab / not a chat page"; });
  });
};
