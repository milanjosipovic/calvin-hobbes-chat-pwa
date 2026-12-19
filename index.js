import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js";
import {
  getDatabase,
  ref,
  push,
  set,
  onValue,
  remove,
} from "https://www.gstatic.com/firebasejs/10.8.1/firebase-database.js";

const firebaseConfig = {
  databaseURL:
    "https://leads-tracker-app-96ef4-default-rtdb.europe-west1.firebasedatabase.app/",
};

const app = initializeApp(firebaseConfig);
const database = getDatabase(app);
const referenceInDB = ref(database, "leads");

const nameEl = document.getElementById("name-el");
const nameBtn = document.getElementById("name-btn");
const statusEl = document.getElementById("status-el");
const inputEl = document.getElementById("input-el");
const inputBtn = document.getElementById("input-btn");
const ulEl = document.getElementById("ul-el");
const chatMessagesEl = document.getElementById("chat-messages");
const deleteBtn = document.getElementById("delete-btn");
const soundBtn = document.getElementById("sound-btn");
const pushBtn = document.getElementById("push-btn");
const notificationContainer = document.getElementById("notification-container");

const PUSH_ENDPOINT_URL = "/.netlify/functions/push";
let swRegistration = null;
let currentPushEndpoint = "";

const DEFAULT_TITLE = document.title;
let unreadCount = 0;

// --- Notification sound (Web Audio API, no external audio files needed) ---
let soundEnabled = localStorage.getItem("chatSoundEnabled") !== "false";
let audioCtx = null;

function ensureAudioContext() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  if (!audioCtx) {
    audioCtx = new AudioContextClass();
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playNotificationSound() {
  if (!soundEnabled) return;
  const ctx = ensureAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;

    // Friendly two-note chime (G5 -> C6)
    const notes = [
      { freq: 783.99, start: 0, duration: 0.13 },
      { freq: 1046.5, start: 0.1, duration: 0.22 },
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(note.freq, now + note.start);

      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.linearRampToValueAtTime(0.18, now + note.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        now + note.start + note.duration
      );

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.start);
      osc.stop(now + note.start + note.duration + 0.02);
    }
  } catch {
    // Ignore autoplay errors before first user interaction
  }
}

function updateSoundButtonUI() {
  if (!soundBtn) return;
  soundBtn.textContent = soundEnabled ? "🔔 Sound" : "🔕 Muted";
  soundBtn.setAttribute("aria-pressed", String(soundEnabled));
  soundBtn.classList.toggle("muted", !soundEnabled);
}

updateSoundButtonUI();

// Unlock Web Audio on first user interaction (required on mobile browsers)
function unlockAudioOnGesture() {
  ensureAudioContext();
}
window.addEventListener("pointerdown", unlockAudioOnGesture, { once: true });
window.addEventListener("keydown", unlockAudioOnGesture, { once: true });

if (soundBtn) {
  soundBtn.addEventListener("click", function () {
    soundEnabled = !soundEnabled;
    localStorage.setItem("chatSoundEnabled", String(soundEnabled));
    updateSoundButtonUI();
    if (soundEnabled) {
      ensureAudioContext();
      playNotificationSound();
    }
  });
}

// --- In-app GUI toast notification ---
function showGuiNotification(sender, text, color) {
  if (!notificationContainer) return;

  const toast = document.createElement("div");
  toast.className = "toast-notification";
  toast.style.borderLeftColor = color;
  toast.setAttribute("role", "status");

  const img = document.createElement("img");
  img.className = "toast-icon";
  img.src = "/ch-icon-192.png";
  img.alt = "";

  const body = document.createElement("div");
  body.className = "toast-body";

  const title = document.createElement("p");
  title.className = "toast-title";
  title.textContent = "New message from ";
  const senderSpan = document.createElement("span");
  senderSpan.textContent = sender;
  senderSpan.style.color = color;
  title.appendChild(senderSpan);

  const preview = document.createElement("p");
  preview.className = "toast-text";
  preview.textContent = text;

  body.appendChild(title);
  body.appendChild(preview);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "toast-close";
  closeBtn.setAttribute("aria-label", "Dismiss notification");
  closeBtn.textContent = "×";

  let dismissed = false;
  function dismissToast() {
    if (dismissed) return;
    dismissed = true;
    toast.classList.add("toast-hide");
    setTimeout(() => toast.remove(), 260);
  }

  closeBtn.addEventListener("click", function (event) {
    event.stopPropagation();
    dismissToast();
  });

  toast.addEventListener("click", function () {
    const lastMessage = ulEl.lastElementChild;
    if (lastMessage) {
      lastMessage.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    dismissToast();
  });

  toast.appendChild(img);
  toast.appendChild(body);
  toast.appendChild(closeBtn);
  notificationContainer.appendChild(toast);

  // Keep at most 3 toasts stacked on screen
  while (notificationContainer.children.length > 3) {
    notificationContainer.firstElementChild.remove();
  }

  setTimeout(dismissToast, 4500);
}

function notifyNewMessage(sender, _text, _color) {
  playNotificationSound();

  // Do not show in-app popup banners while the user is in the app;
  // background / other-app / lock-screen popups are handled by the Service Worker.
  if (document.hidden) {
    unreadCount += 1;
    document.title = `(${unreadCount}) ${sender} - ${DEFAULT_TITLE}`;
  }
}

document.addEventListener("visibilitychange", function () {
  if (!document.hidden && unreadCount > 0) {
    unreadCount = 0;
    document.title = DEFAULT_TITLE;
  }
});

// --- Background & lock-screen Web Push (Service Worker + Netlify Function) ---
function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function endpointToKey(endpoint) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < endpoint.length; i++) {
    const ch = endpoint.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `sub_${(h2 >>> 0).toString(16)}_${(h1 >>> 0).toString(16)}`;
}

function updatePushButtonUI(enabled, busy = false) {
  if (!pushBtn) return;
  pushBtn.disabled = busy;
  if (busy) {
    pushBtn.textContent = "📲 Working...";
    return;
  }
  pushBtn.textContent = enabled ? "📲 Push On" : "📲 Push Off";
  pushBtn.setAttribute("aria-pressed", String(enabled));
  pushBtn.classList.toggle("active", enabled);
  pushBtn.classList.toggle("muted", !enabled);
}

async function savePushSubscription(subscription) {
  const key = endpointToKey(subscription.endpoint);
  await set(ref(database, `pushSubscriptions/${key}`), subscription.toJSON());
}

async function deletePushSubscription(endpoint) {
  if (!endpoint) return;
  const key = endpointToKey(endpoint);
  await remove(ref(database, `pushSubscriptions/${key}`));
}

async function initPushNotifications() {
  if (
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  ) {
    updatePushButtonUI(false);
    return;
  }

  try {
    swRegistration = await navigator.serviceWorker.register("/sw.js");
    const existingSub = await swRegistration.pushManager.getSubscription();
    if (existingSub) {
      currentPushEndpoint = existingSub.endpoint;
      updatePushButtonUI(true);
      savePushSubscription(existingSub).catch(() => {});
    } else {
      updatePushButtonUI(false);
    }
  } catch {
    updatePushButtonUI(false);
  }
}

async function togglePushNotifications() {
  ensureAudioContext();

  if (
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  ) {
    showError("Open the HTTPS Netlify link to enable lock-screen alerts.");
    return;
  }

  updatePushButtonUI(Boolean(currentPushEndpoint), true);

  try {
    if (!swRegistration) {
      swRegistration = await navigator.serviceWorker.register("/sw.js");
    }
    await navigator.serviceWorker.ready;

    const existingSub = await swRegistration.pushManager.getSubscription();
    if (existingSub) {
      const endpoint = existingSub.endpoint;
      await existingSub.unsubscribe();
      await deletePushSubscription(endpoint);
      currentPushEndpoint = "";
      updatePushButtonUI(false);
      showGuiNotification(
        "Alerts",
        "Background & lock-screen notifications turned off.",
        "#555e68"
      );
      return;
    }

    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      updatePushButtonUI(false);
      showError("Notifications are blocked in your browser settings.");
      return;
    }

    const res = await fetch(PUSH_ENDPOINT_URL);
    const contentType = res.headers.get("content-type") || "";
    if (!res.ok || !contentType.includes("application/json")) {
      updatePushButtonUI(false);
      showError(
        "Background push works on the live HTTPS Netlify site (not local Vite)."
      );
      return;
    }

    const { publicKey } = await res.json();
    if (!publicKey) {
      updatePushButtonUI(false);
      showError("Server push key is not configured.");
      return;
    }

    const subscription = await swRegistration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });

    await savePushSubscription(subscription);
    currentPushEndpoint = subscription.endpoint;
    updatePushButtonUI(true);
    playNotificationSound();
    showGuiNotification(
      "Alerts",
      "Background & lock-screen notifications are ON!",
      "#2e7d32"
    );
  } catch (err) {
    updatePushButtonUI(Boolean(currentPushEndpoint));
    showError("Could not enable background alerts. Try on the live HTTPS site.");
    console.error("Push toggle failed:", err);
  }
}

if (pushBtn) {
  pushBtn.addEventListener("click", togglePushNotifications);
}

initPushNotifications();

function sendPushToOtherDevices(sender, text) {
  fetch(PUSH_ENDPOINT_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sender,
      text,
      excludeEndpoint: currentPushEndpoint,
    }),
  }).catch(() => {});
}

const USER_COLORS = [
  "#c0392b",
  "#1d6fa5",
  "#2e7d32",
  "#8e24aa",
  "#d84315",
  "#00838f",
  "#ad1457",
  "#3949ab",
  "#6d4c41",
  "#0277bd",
  "#558b2f",
  "#6a1b9a",
];

// Map lowercase username -> assigned hex/hsl color so each user gets a distinct, consistent color
const userColorMap = new Map();
let currentUserName = "";
let currentUserColor = "";

function hashName(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function getColorForUser(name, preferredColor) {
  const key = name.trim().toLowerCase();
  if (userColorMap.has(key)) {
    return userColorMap.get(key);
  }

  const usedColors = new Set(userColorMap.values());

  if (preferredColor && !usedColors.has(preferredColor)) {
    userColorMap.set(key, preferredColor);
    return preferredColor;
  }

  const startIdx = hashName(key) % USER_COLORS.length;
  for (let offset = 0; offset < USER_COLORS.length; offset++) {
    const candidate = USER_COLORS[(startIdx + offset) % USER_COLORS.length];
    if (!usedColors.has(candidate)) {
      userColorMap.set(key, candidate);
      return candidate;
    }
  }

  // Fallback if more than USER_COLORS.length distinct users are in the chat
  const hue = (userColorMap.size * 137.508) % 360;
  const fallbackColor = `hsl(${Math.round(hue)}, 70%, 38%)`;
  userColorMap.set(key, fallbackColor);
  return fallbackColor;
}

function showStatus(name, color) {
  statusEl.classList.remove("status-error");
  statusEl.textContent = "Chatting as ";
  const nameSpan = document.createElement("span");
  nameSpan.textContent = name;
  nameSpan.style.color = color;
  nameSpan.style.fontWeight = "800";
  statusEl.appendChild(nameSpan);
}

function showError(message) {
  statusEl.classList.add("status-error");
  statusEl.textContent = message;
}

function setUserName() {
  const trimmed = nameEl.value.trim();
  if (!trimmed) {
    showError("Please type your name first.");
    nameEl.focus();
    return false;
  }

  currentUserName = trimmed;
  currentUserColor = getColorForUser(currentUserName);
  sessionStorage.setItem("chatUserName", currentUserName);
  nameEl.value = "";
  showStatus(currentUserName, currentUserColor);
  inputEl.focus();
  return true;
}

// Restore name for this tab if already entered before refresh
const savedName = sessionStorage.getItem("chatUserName");
if (savedName) {
  currentUserName = savedName;
  currentUserColor = getColorForUser(currentUserName);
  showStatus(currentUserName, currentUserColor);
}

let hasLoadedInitialMessages = false;
let seenMessageIds = new Set();
const sentMessageIds = new Set();
let latestEntries = [];

function scrollToLatestMessage(smooth = false) {
  if (!chatMessagesEl) return;
  requestAnimationFrame(() => {
    chatMessagesEl.scrollTo({
      top: chatMessagesEl.scrollHeight,
      behavior: smooth ? "smooth" : "auto",
    });
  });
}

function autoResizeComposer() {
  if (!inputEl) return;
  inputEl.style.height = "auto";
  inputEl.style.height = `${Math.min(inputEl.scrollHeight, 112)}px`;
}

// Keep .app-shell sized to the visible viewport above the mobile keyboard
function syncAppHeight() {
  const height = window.visualViewport
    ? window.visualViewport.height
    : window.innerHeight;
  document.documentElement.style.setProperty("--app-height", `${height}px`);
  window.scrollTo(0, 0);
  scrollToLatestMessage(false);
}

if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", syncAppHeight);
  window.visualViewport.addEventListener("scroll", () => {
    window.scrollTo(0, 0);
  });
}
window.addEventListener("resize", syncAppHeight);
syncAppHeight();

function render(entries, newlyArrivedIds = new Set()) {
  latestEntries = entries;
  ulEl.textContent = "";
  userColorMap.clear();
  const incomingNotifications = [];
  const currentUserKey = currentUserName.trim().toLowerCase();

  for (let i = 0; i < entries.length; i++) {
    const [id, entry] = entries[i];
    const li = document.createElement("li");
    const isNew = newlyArrivedIds.has(id);

    if (isNew) {
      li.classList.add("new-message");
    }

    if (entry && typeof entry === "object" && "text" in entry) {
      const sender = (entry.name || "Anonymous").trim();
      const color = getColorForUser(sender, entry.color);
      const isOwn =
        Boolean(currentUserKey) && sender.toLowerCase() === currentUserKey;

      if (isOwn) {
        li.classList.add("own-message");
        li.style.borderRightColor = color;
      } else {
        li.style.borderLeftColor = color;
      }

      const senderSpan = document.createElement("span");
      senderSpan.className = "sender-name";
      senderSpan.style.color = color;
      senderSpan.textContent = `${sender}:`;

      const textSpan = document.createElement("span");
      textSpan.className = "message-text";
      textSpan.textContent = entry.text;

      li.appendChild(senderSpan);
      li.appendChild(textSpan);

      if (isNew && !sentMessageIds.has(id)) {
        incomingNotifications.push({ sender, text: entry.text, color });
      }
    } else {
      // Backwards-compatible rendering for any older plain-string messages
      const text = String(entry ?? "");
      li.textContent = text;
      if (isNew && !sentMessageIds.has(id)) {
        incomingNotifications.push({
          sender: "Someone",
          text,
          color: "#5f9341",
        });
      }
    }

    ulEl.appendChild(li);
  }

  // Keep current user's status color synced with the live chat color map
  if (currentUserName) {
    currentUserColor = getColorForUser(currentUserName);
    showStatus(currentUserName, currentUserColor);
  }

  scrollToLatestMessage(newlyArrivedIds.size > 0);

  for (const item of incomingNotifications) {
    notifyNewMessage(item.sender, item.text, item.color);
  }
}

onValue(referenceInDB, function (snapshot) {
  if (snapshot.exists()) {
    const snapshotValues = snapshot.val();
    const entries = Object.entries(snapshotValues);

    if (!hasLoadedInitialMessages) {
      seenMessageIds = new Set(entries.map(([id]) => id));
      hasLoadedInitialMessages = true;
      render(entries);
    } else {
      const newlyArrivedIds = new Set();
      for (const [id] of entries) {
        if (!seenMessageIds.has(id)) {
          newlyArrivedIds.add(id);
        }
      }
      seenMessageIds = new Set(entries.map(([id]) => id));
      render(entries, newlyArrivedIds);
    }
  } else {
    hasLoadedInitialMessages = true;
    seenMessageIds.clear();
    sentMessageIds.clear();
    latestEntries = [];
    ulEl.textContent = "";
    userColorMap.clear();
    if (currentUserName) {
      currentUserColor = getColorForUser(currentUserName);
      showStatus(currentUserName, currentUserColor);
    }
  }
});

nameBtn.addEventListener("click", function () {
  ensureAudioContext();
  if (setUserName() && latestEntries.length > 0) {
    render(latestEntries);
  }
});

nameEl.addEventListener("keydown", function (event) {
  if (event.key === "Enter") {
    event.preventDefault();
    ensureAudioContext();
    if (setUserName() && latestEntries.length > 0) {
      render(latestEntries);
    }
  }
});

function sendMessage() {
  ensureAudioContext();

  if (!currentUserName) {
    if (nameEl.value.trim()) {
      setUserName();
    } else {
      showError("Please enter your name before sending a message.");
      nameEl.focus();
      return;
    }
  }

  const messageText = inputEl.value.trim();
  if (!messageText) {
    inputEl.focus();
    return;
  }

  currentUserColor = getColorForUser(currentUserName);

  // Reserve push key first so local synchronous onValue knows this tab sent it
  const newMessageRef = push(referenceInDB);
  if (newMessageRef.key) {
    sentMessageIds.add(newMessageRef.key);
  }

  set(newMessageRef, {
    name: currentUserName,
    text: messageText,
    color: currentUserColor,
  });

  sendPushToOtherDevices(currentUserName, messageText);

  inputEl.value = "";
  autoResizeComposer();
  scrollToLatestMessage(true);
  inputEl.focus();
}

inputBtn.addEventListener("click", sendMessage);

inputEl.addEventListener("input", autoResizeComposer);

inputEl.addEventListener("focus", function () {
  // Keep newest messages visible right above the composer when mobile keyboard opens
  setTimeout(() => scrollToLatestMessage(true), 120);
});

inputEl.addEventListener("keydown", function (event) {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    sendMessage();
  }
});

deleteBtn.addEventListener("dblclick", function () {
  remove(referenceInDB);
  latestEntries = [];
  ulEl.textContent = "";
});
