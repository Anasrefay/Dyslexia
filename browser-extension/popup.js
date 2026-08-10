const statusEl = document.getElementById("statusMsg");
const authStatusEl = document.getElementById("authStatus");

const authSection = document.getElementById("authSection");
const loginForm = document.getElementById("loginForm");
const signupForm = document.getElementById("signupForm");
const loggedInBar = document.getElementById("loggedInBar");
const readingControls = document.getElementById("readingControls");
const userEmailLabel = document.getElementById("userEmailLabel");

function showStatus(el, message, type = "error") {
  if (!message) {
    el.hidden = true;
    return;
  }
  el.textContent = message;
  el.className = `status ${type}`;
  el.hidden = false;
}

// ---------- Decide what to show: login/signup forms, or the reading controls ----------
function refreshAuthUI() {
  chrome.storage.local.get(["accessToken", "userEmail", "userUsername"], ({ accessToken, userEmail, userUsername }) => {
    if (accessToken) {
      authSection.hidden = true;
      loggedInBar.hidden = false;
      readingControls.hidden = false;
      userEmailLabel.textContent = userUsername || userEmail || "Logged in";
    } else {
      authSection.hidden = false;
      loggedInBar.hidden = true;
      readingControls.hidden = true;
    }
  });
}

// ---------- Switch between the login and signup forms ----------
const showLoginBtn = document.getElementById("showLoginBtn");
const showSignupBtn = document.getElementById("showSignupBtn");

showLoginBtn.addEventListener("click", () => {
  loginForm.hidden = false;
  signupForm.hidden = true;
  showLoginBtn.classList.add("active");
  showSignupBtn.classList.remove("active");
  showStatus(authStatusEl, "");
});

showSignupBtn.addEventListener("click", () => {
  signupForm.hidden = false;
  loginForm.hidden = true;
  showSignupBtn.classList.add("active");
  showLoginBtn.classList.remove("active");
  showStatus(authStatusEl, "");
});

// ---------- Log in ----------
loginForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const email = document.getElementById("loginEmail").value.trim();
  const password = document.getElementById("loginPassword").value;

  showStatus(authStatusEl, "");
  chrome.runtime.sendMessage({ action: "login", payload: { email, password } }, (response) => {
    if (!response || !response.ok) {
      showStatus(authStatusEl, (response && response.message) || "Login failed.");
      return;
    }
    refreshAuthUI();
  });
});

// ---------- Sign up ----------
signupForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const username = document.getElementById("signupUsername").value.trim();
  const email = document.getElementById("signupEmail").value.trim();
  const password = document.getElementById("signupPassword").value;
  const confirmPassword = document.getElementById("signupConfirmPassword").value;

  showStatus(authStatusEl, "");

  if (password !== confirmPassword) {
    showStatus(authStatusEl, "Passwords don't match.");
    return;
  }

  chrome.runtime.sendMessage({ action: "register", payload: { username, email, password } }, (response) => {
    if (!response || !response.ok) {
      showStatus(authStatusEl, (response && response.message) || "Sign up failed.");
      return;
    }
    refreshAuthUI();
  });
});

// ---------- Log out ----------
document.getElementById("logoutBtn").addEventListener("click", () => {
  chrome.storage.local.remove(["accessToken", "refreshToken", "userEmail", "userUsername"], () => {
    refreshAuthUI();
  });
});

// ---------- Reading controls (unchanged behavior, just gated behind login now) ----------
function handleResponse(response) {
  if (!response) {
    showStatus(statusEl, "Couldn't reach the page. Try refreshing it and reopening this popup.");
    return;
  }
  if (response.ok) {
    showStatus(statusEl, "");
  } else {
    showStatus(statusEl, response.message || "Something went wrong.");
  }
}

function sendCommand(action) {
  showStatus(statusEl, "");

  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tabId = tabs[0].id;

    chrome.tabs.sendMessage(tabId, { action }, (response) => {
      if (chrome.runtime.lastError) {
        chrome.scripting.executeScript(
          { target: { tabId }, files: ["content.js"] },
          () => {
            if (chrome.runtime.lastError) {
              showStatus(statusEl, "Can't run on this page (e.g. a Chrome settings page).");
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

// ---------- Init ----------
refreshAuthUI();
