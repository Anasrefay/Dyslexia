// content.js
// Runs inside every web page. Responsible for:
// 1) Wrapping words in the page's OWN text in <span> tags (no separate overlay)
// 2) Reading the text aloud (Screen Reader) using the Web Speech API
// 3) Highlighting each word IN PLACE, right where it already appears on the page

let utterance = null;
let isPaused = false;
let isReading = false;
let allWordSpans = [];
let readingContainer = null;
let originalContainerHTML = null;

// ---------- Find the main content area ----------
function getReadingContainer() {
  const candidate = document.querySelector("main, article, [role='main']");
  return candidate || document.body;
}

// ---------- Elements that are never part of the actual content ----------
// Covers navigation, footers, ads, forms/interactive controls, and anything
// hidden from view. Checked against every text node's ancestors.
const EXCLUDE_SELECTOR = [
  "nav",
  "footer",
  "header",
  "aside",
  "form",
  "script",
  "style",
  "noscript",
  "textarea",
  "input",
  "button",
  "select",
  "iframe",
  "svg",
  "label",
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '[role="search"]',
  '[aria-hidden="true"]',
  "[hidden]",
  ".ad",
  ".ads",
  ".advertisement",
  '[class*="ad-"]',
  '[id*="ad-"]',
  ".sidebar",
  ".comments",
  "#comments",
  ".cookie",
  ".cookie-banner",
  ".newsletter",
  ".popup",
  ".modal",
].join(", ");

function isVisuallyHidden(el) {
  const style = window.getComputedStyle(el);
  return style.display === "none" || style.visibility === "hidden" || style.opacity === "0";
}

// ---------- Find text nodes worth reading, skipping nav/footer/ads/hidden/etc ----------
function getTextNodes(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.textContent.trim()) return NodeFilter.FILTER_REJECT;

      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;

      // Skip if this text sits inside any excluded element (nav, footer, ad, etc.)
      if (parent.closest(EXCLUDE_SELECTOR)) return NodeFilter.FILTER_REJECT;

      // Skip if the text (or an ancestor) is visually hidden
      if (isVisuallyHidden(parent)) return NodeFilter.FILTER_REJECT;

      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes = [];
  let n;
  while ((n = walker.nextNode())) nodes.push(n);
  return nodes;
}

// ---------- Wrap every word IN PLACE (inside the original page content) ----------
function wrapWordsInPlace(root) {
  allWordSpans = [];
  const textNodes = getTextNodes(root);

  textNodes.forEach((node) => {
    // Split into words AND whitespace, keeping whitespace as-is so layout doesn't shift
    const parts = node.textContent.split(/(\s+)/);
    const frag = document.createDocumentFragment();

    parts.forEach((part) => {
      if (part.trim() === "") {
        frag.appendChild(document.createTextNode(part));
      } else {
        const span = document.createElement("span");
        span.className = "sra-word";
        span.textContent = part;
        frag.appendChild(span);
        allWordSpans.push(span);
      }
    });

    node.parentNode.replaceChild(frag, node);
  });
}

// ---------- Read the text aloud ----------
// ---------- Send extracted text to the backend and show the simplified version ----------
// Runs the full pipeline: POST /documents/ -> POST /documents/{id}/process/
// -> poll GET /documents/{id}/processed/ until the simplified text is ready.
function requestProcessedText(text) {
  chrome.runtime.sendMessage(
    { action: "processText", payload: { text } },
    (response) => {
      if (chrome.runtime.lastError) {
        console.warn("Could not reach background script:", chrome.runtime.lastError.message);
        return;
      }
      if (response && response.ok && response.data && response.data.simplified_text) {
        renderSimplifiedText(response.data.simplified_text);
      } else {
        console.warn("Simplified text not shown:", response && response.message);
      }
    }
  );
}

// Replaces the visible page content with the backend's simplified text.
// Does NOT interrupt reading that's already happening - it just updates
// what's shown on the page. The next time Start is pressed, it will read
// this simplified version.
function renderSimplifiedText(simplifiedText) {
  if (!readingContainer) return;

  const wrapper = document.createElement("div");
  wrapper.className = "sra-simplified-wrapper";

  const label = document.createElement("p");
  label.className = "sra-simplified-label";
  label.textContent = "Simplified for easier reading:";
  wrapper.appendChild(label);

  simplifiedText
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .forEach((paragraph) => {
      const p = document.createElement("p");
      p.textContent = paragraph;
      wrapper.appendChild(p);
    });

  readingContainer.innerHTML = "";
  readingContainer.appendChild(wrapper);
}

function startReading() {
  // Guard 1: don't start a second reading while one is already in progress
  if (isReading) {
    return { ok: false, message: "Already reading this page. Press Stop first." };
  }

  // Guard 2: make sure the browser supports text-to-speech at all
  if (!("speechSynthesis" in window)) {
    return { ok: false, message: "This browser does not support text-to-speech." };
  }

  readingContainer = getReadingContainer();

  // Save original HTML so we can restore the page exactly when we stop
  if (originalContainerHTML === null) {
    originalContainerHTML = readingContainer.innerHTML;
  } else {
    // Already wrapped from a previous run - restore first, then re-wrap
    readingContainer.innerHTML = originalContainerHTML;
  }

  wrapWordsInPlace(readingContainer);

  // The text we speak is built directly from the wrapped words,
  // so word-index and span-index always match exactly.
  const text = allWordSpans.map((s) => s.textContent).join(" ");

  // Guard 3: no readable text found on this page
  if (!text.trim()) {
    // Restore the page since we already wrapped it for nothing
    readingContainer.innerHTML = originalContainerHTML;
    originalContainerHTML = null;
    return { ok: false, message: "No readable text found on this page." };
  }

  utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = 1;
  utterance.pitch = 1;

  // Send the extracted text to the backend for AI processing, and display
  // the simplified version on the page once it's ready. Runs in parallel
  // with reading - it never blocks or delays the speech.
  requestProcessedText(text);

  utterance.onboundary = (event) => {
    if (event.name === "word") {
      const spokenSoFar = text.slice(0, event.charIndex).trim();
      const wordIndex = spokenSoFar.length ? spokenSoFar.split(/\s+/).length : 0;
      highlightWord(wordIndex);
    }
  };

  utterance.onend = () => {
    isReading = false;
    clearHighlight();
  };

  utterance.onerror = () => {
    isReading = false;
  };

  speechSynthesis.cancel();
  speechSynthesis.speak(utterance);
  isReading = true;

  return { ok: true };
}

function pauseReading() {
  if (speechSynthesis.speaking && !isPaused) {
    speechSynthesis.pause();
    isPaused = true;
    return { ok: true };
  }
  return { ok: false, message: "Nothing is being read right now." };
}

function resumeReading() {
  if (isPaused) {
    speechSynthesis.resume();
    isPaused = false;
    return { ok: true };
  }
  return { ok: false, message: "Reading isn't paused." };
}

function stopReading() {
  speechSynthesis.cancel();
  clearHighlight();
  isReading = false;
  isPaused = false;

  // Restore the page to its original, un-wrapped state
  if (readingContainer && originalContainerHTML !== null) {
    readingContainer.innerHTML = originalContainerHTML;
    originalContainerHTML = null;
  }
  allWordSpans = [];
  return { ok: true };
}

function highlightWord(index) {
  clearHighlight();
  const span = allWordSpans[index];
  if (span) {
    span.classList.add("sra-highlight");
    span.scrollIntoView({ block: "center", behavior: "smooth" });
  }
}

function clearHighlight() {
  allWordSpans.forEach((s) => s.classList.remove("sra-highlight"));
}

// ---------- Listen for commands from the popup ----------
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  let result;
  switch (message.action) {
    case "start":
      result = startReading();
      break;
    case "pause":
      result = pauseReading();
      break;
    case "resume":
      result = resumeReading();
      break;
    case "stop":
      result = stopReading();
      break;
    default:
      result = { ok: false, message: "Unknown command." };
  }
  sendResponse(result);
});
