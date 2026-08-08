const statusEl = document.getElementById("statusMsg");

function showStatus(message, type = "error") {
  if (!message) {
    statusEl.hidden = true;
    return;
  }
  statusEl.textContent = message;
  statusEl.className = `status ${type}`;
  statusEl.hidden = false;
}

function handleResponse(response) {
  if (!response) {
    // No response at all - something went wrong with the connection
    showStatus("Couldn't reach the page. Try refreshing it and reopening this popup.");
    return;
  }
  if (response.ok) {
    showStatus(""); // clear any previous error
  } else {
    showStatus(response.message || "Something went wrong.");
  }
}

function sendCommand(action) {
  showStatus(""); // clear old messages before trying again

  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tabId = tabs[0].id;

    chrome.tabs.sendMessage(tabId, { action }, (response) => {
      if (chrome.runtime.lastError) {
        // content.js hasn't been injected into this tab yet
        // (e.g. the page was already open before the extension loaded).
        // Inject it now, then retry the command.
        chrome.scripting.executeScript(
          { target: { tabId }, files: ["content.js"] },
          () => {
            if (chrome.runtime.lastError) {
              showStatus("Can't run on this page (e.g. a Chrome settings page).");
              return;
            }
            chrome.scripting.insertCSS({ target: { tabId }, files: ["content.css"] });
            chrome.tabs.sendMessage(tabId, { action }, handleResponse);
          }
        );
        return;
      }
      handleResponse(response);
    });
  });
}

document.getElementById("startBtn").addEventListener("click", () => sendCommand("start"));
document.getElementById("pauseBtn").addEventListener("click", () => sendCommand("pause"));
document.getElementById("resumeBtn").addEventListener("click", () => sendCommand("resume"));
document.getElementById("stopBtn").addEventListener("click", () => sendCommand("stop"));
