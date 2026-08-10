// background.js — Service Worker
// Handles all communication with the backend API (Member 4's docs).
// Runs separately from the page, so it isn't blocked by the page's CORS policy.

const API_BASE_URL = "https://dyslexia.pythonanywhere.com";

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "processText") {
    handleProcessText(message.payload)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, message: err.message }));
    return true;
  }
  if (message.action === "login") {
    handleLogin(message.payload)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, message: err.message }));
    return true;
  }
  if (message.action === "register") {
    handleRegister(message.payload)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, message: err.message }));
    return true;
  }
});

// ---------- Auth: log in and save the access/refresh tokens ----------
async function handleLogin({ email, password }) {
  let res;
  try {
    res = await fetch(`${API_BASE_URL}/auth/jwt/create/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
  } catch (e) {
    return { ok: false, message: "Couldn't reach the backend." };
  }

  if (res.status === 401) {
    return { ok: false, message: "Incorrect email or password." };
  }
  if (!res.ok) {
    return { ok: false, message: `Login failed (${res.status}).` };
  }

  const data = await res.json(); // { access, refresh }
  await chrome.storage.local.set({
    accessToken: data.access,
    refreshToken: data.refresh,
    userEmail: email,
  });

  // Fetch the username too, so the popup can show it instead of the email
  try {
    const meRes = await fetch(`${API_BASE_URL}/auth/users/me/`, {
      headers: { Authorization: `Bearer ${data.access}` },
    });
    if (meRes.ok) {
      const me = await meRes.json();
      console.log("Fetched user profile:", me);
      await chrome.storage.local.set({ userUsername: me.username });
    } else {
      console.warn("GET /auth/users/me/ failed with status:", meRes.status);
    }
  } catch (e) {
    console.error("Error fetching /auth/users/me/:", e);
    // Not critical - the popup will just fall back to showing the email
  }

  return { ok: true, email };
}

// ---------- Auth: create an account, then log in automatically ----------
async function handleRegister({ username, email, password }) {
  let res;
  try {
    res = await fetch(`${API_BASE_URL}/auth/users/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, email, password, re_password: password }),
    });
  } catch (e) {
    return { ok: false, message: "Couldn't reach the backend." };
  }

  if (!res.ok) {
    let message = `Sign up failed (${res.status}).`;
    try {
      const errData = await res.json();
      const firstField = Object.keys(errData)[0];
      if (firstField && Array.isArray(errData[firstField])) {
        message = `${firstField}: ${errData[firstField][0]}`; // e.g. "email: already exists"
      }
    } catch (e) {
      /* keep default message */
    }
    return { ok: false, message };
  }

  // Registration succeeded - log in right away so the user doesn't have to
  return handleLogin({ email, password });
}

// Full round trip: create the document -> trigger AI processing -> poll until
// the simplified text is ready (or we give up and report back clearly).
async function handleProcessText({ text }) {
  const { accessToken } = await chrome.storage.local.get("accessToken");
  if (!accessToken) {
    return { ok: false, message: "Not logged in. Please sign in first." };
  }

  const headers = {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${accessToken}`,
  };

  // Step 1: create the document from the extracted (raw) text
  let createRes;
  try {
    createRes = await fetch(`${API_BASE_URL}/documents/`, {
      method: "POST",
      headers,
      body: JSON.stringify({ source: "browser", raw_text: text }),
    });
  } catch (e) {
    return { ok: false, message: "Couldn't reach the backend." };
  }

  if (createRes.status === 401) {
    return { ok: false, message: "Session expired. Please sign in again." };
  }
  if (!createRes.ok) {
    return { ok: false, message: `Backend error creating document (${createRes.status}).` };
  }

  const doc = await createRes.json();
  const documentId = doc.id;

  // Step 2: ask the backend to run the AI pipeline (difficulty detection,
  // simplification, explanation) on this document
  let processRes;
  try {
    processRes = await fetch(`${API_BASE_URL}/documents/${documentId}/process/`, {
      method: "POST",
      headers,
    });
  } catch (e) {
    return { ok: false, message: "Couldn't reach the backend to start processing.", documentId };
  }

  if (processRes.status === 404) {
    return { ok: false, message: "AI processing isn't available on the backend yet.", documentId };
  }
  if (!processRes.ok && processRes.status !== 202) {
    return { ok: false, message: `Backend error starting processing (${processRes.status}).`, documentId };
  }

  // Step 3: poll for the result. Processing is async on the backend, so we
  // check a few times with a short delay in between.
  for (let i = 0; i < 8; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1500));

    let processedRes;
    try {
      processedRes = await fetch(`${API_BASE_URL}/documents/${documentId}/processed/`, { headers });
    } catch (e) {
      continue; // network hiccup - try again next loop
    }

    if (processedRes.status === 200) {
      const data = await processedRes.json();
      return { ok: true, data, documentId };
    }
    // 404 here means "not processed yet" per the docs - keep polling
  }

  return {
    ok: false,
    message: "Processing is taking longer than expected. Try again shortly.",
    documentId,
  };
}
