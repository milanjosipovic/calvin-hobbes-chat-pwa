import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js";
import {
  getDatabase,
  ref,
  push,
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
const deleteBtn = document.getElementById("delete-btn");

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
  showStatus(currentUserName, currentUserColor);
  inputEl.focus();
  return true;
}

// Restore name for this tab if already entered before refresh
const savedName = sessionStorage.getItem("chatUserName");
if (savedName) {
  nameEl.value = savedName;
  currentUserName = savedName;
  currentUserColor = getColorForUser(currentUserName);
  showStatus(currentUserName, currentUserColor);
}

function render(leads) {
  ulEl.textContent = "";
  userColorMap.clear();

  for (let i = 0; i < leads.length; i++) {
    const entry = leads[i];
    const li = document.createElement("li");

    if (entry && typeof entry === "object" && "text" in entry) {
      const sender = (entry.name || "Anonymous").trim();
      const color = getColorForUser(sender, entry.color);

      li.style.borderLeftColor = color;

      const senderSpan = document.createElement("span");
      senderSpan.className = "sender-name";
      senderSpan.style.color = color;
      senderSpan.textContent = `${sender}:`;

      const textSpan = document.createElement("span");
      textSpan.className = "message-text";
      textSpan.textContent = entry.text;

      li.appendChild(senderSpan);
      li.appendChild(textSpan);
    } else {
      // Backwards-compatible rendering for any older plain-string messages
      li.textContent = String(entry ?? "");
    }

    ulEl.appendChild(li);
  }

  // Keep current user's status color synced with the live chat color map
  if (currentUserName) {
    currentUserColor = getColorForUser(currentUserName);
    showStatus(currentUserName, currentUserColor);
  }
}

onValue(referenceInDB, function (snapshot) {
  if (snapshot.exists()) {
    const snapshotValues = snapshot.val();
    const leads = Object.values(snapshotValues);
    render(leads);
  } else {
    ulEl.textContent = "";
    userColorMap.clear();
    if (currentUserName) {
      currentUserColor = getColorForUser(currentUserName);
      showStatus(currentUserName, currentUserColor);
    }
  }
});

nameBtn.addEventListener("click", setUserName);

nameEl.addEventListener("keydown", function (event) {
  if (event.key === "Enter") {
    event.preventDefault();
    setUserName();
  }
});

function sendMessage() {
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

  push(referenceInDB, {
    name: currentUserName,
    text: messageText,
    color: currentUserColor,
  });

  inputEl.value = "";
  inputEl.focus();
}

inputBtn.addEventListener("click", sendMessage);

inputEl.addEventListener("keydown", function (event) {
  if (event.key === "Enter") {
    event.preventDefault();
    sendMessage();
  }
});

deleteBtn.addEventListener("dblclick", function () {
  remove(referenceInDB);
  ulEl.textContent = "";
});
