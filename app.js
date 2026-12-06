const STORE_KEY = "stockroom-data-v1";
const CATALOG_ACCESS_CODE = "12128080";
const DATE = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" });
const backupCategories = [
  ["stockItems", "Stock items", "Products and current stock"],
  ["sales", "Sales", "Sale records"],
  ["purchases", "Purchases", "Purchase records"],
  ["movements", "Stock movements", "Stock-in, stock-out and adjustments"],
  ["contacts", "Contacts", "Suppliers and customers"],
  ["images", "Tile images", "Product photos"],
];
let hasLocalData = false;
let localSavedAt = 0;
let fileStorageReady = false;
let fileStorageDirty = false;
let fileSaveQueue = Promise.resolve();
let cloudUser = null;
let cloudStatus = "Checking cloud sync setup…";
let cloudRevision = 0;
let cloudSyncId = "";
let cloudLinked = false;
let cloudLocalDirty = false;
let cloudApplyingRemote = false;
let cloudWriteInProgress = false;
let cloudDecision = null;
let cloudUnsubscribe = null;
let cloudAuthUnsubscribe = null;
let cloudSyncTimer;
let cloudLocalRevision = 0;
let catalogMode = false;
let transactionDateFilter = "";
let catalogQuery = "";
let catalogCategory = "";
let catalogSize = "";

const seed = {
  products: [
    { id: "p1", name: "Glazed Porcelain Tile", sku: "FLR-600", category: "Floor tiles", size: "600 × 600 mm", stock: 38, piecesPerBox: 4, reorder: 12 },
    { id: "p2", name: "Ceramic Wall Tile", sku: "WAL-306", category: "Wall tiles", size: "300 × 600 mm", stock: 24, piecesPerBox: 8, reorder: 10 },
    { id: "p3", name: "Mosaic Accent Tile", sku: "MOS-303", category: "Wall tiles", size: "300 × 300 mm", stock: 9, piecesPerBox: 11, reorder: 15 },
    { id: "p4", name: "Matte Finish Floor Tile", sku: "FLR-601", category: "Floor tiles", size: "600 × 600 mm", stock: 17, piecesPerBox: 4, reorder: 8 },
    { id: "p5", name: "Anti-skid Outdoor Tile", sku: "OUT-404", category: "Outdoor tiles", size: "400 × 400 mm", stock: 6, piecesPerBox: 6, reorder: 10 },
    { id: "p6", name: "Subway Wall Tile", sku: "WAL-753", category: "Wall tiles", size: "75 × 300 mm", stock: 0, piecesPerBox: 22, reorder: 8 },
  ],
  contacts: [
    { id: "c1", name: "Morrow Supply Co.", type: "Supplier" },
    { id: "c2", name: "The Good Goods Store", type: "Customer" },
    { id: "c3", name: "Paper & Pine", type: "Supplier" },
    { id: "c4", name: "Aarav Mehta", type: "Customer" },
  ],
  transactions: [
    { id: "t1", kind: "Sale", productId: "p1", contactId: "c2", quantity: 3, date: daysAgo(0) },
    { id: "t2", kind: "Purchase", productId: "p2", contactId: "c1", quantity: 12, date: daysAgo(1) },
    { id: "t3", kind: "Sale", productId: "p4", contactId: "c4", quantity: 2, date: daysAgo(2) },
    { id: "t4", kind: "Sale", productId: "p3", contactId: "c2", quantity: 4, date: daysAgo(3) },
    { id: "t5", kind: "Purchase", productId: "p5", contactId: "c1", quantity: 8, date: daysAgo(5) },
    { id: "t6", kind: "Sale", productId: "p2", contactId: "c4", quantity: 2, date: daysAgo(6) },
  ],
  movements: [
    { id: "m1", productId: "p1", type: "Stock out", quantity: -3, note: "Sale", date: daysAgo(0) },
    { id: "m2", productId: "p2", type: "Stock in", quantity: 12, note: "Purchase", date: daysAgo(1) },
    { id: "m3", productId: "p4", type: "Stock out", quantity: -2, note: "Sale", date: daysAgo(2) },
    { id: "m4", productId: "p3", type: "Stock out", quantity: -4, note: "Sale", date: daysAgo(3) },
  ],
};

function daysAgo(days) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString();
}

function loadData() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY));
    if (saved && Array.isArray(saved.products) && Array.isArray(saved.contacts)) {
      hasLocalData = true;
      localSavedAt = Date.parse(saved._savedAt) || 0;
      const clean = cleanData(saved);
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify({ ...clean, ...(localSavedAt ? { _savedAt: new Date(localSavedAt).toISOString() } : {}) }));
      } catch (error) {
        console.warn("SM Inventory could not update saved records.", error);
      }
      return clean;
    }
  } catch (error) {
    console.warn("Saved SM Inventory data could not be read.", error);
  }
  return structuredClone(seed);
}

function cleanData(saved) {
  const { _savedAt, ...records } = saved;
  return {
    ...records,
    products: (records.products || []).map(({ price, cost, ...product }) => product),
    contacts: (records.contacts || []).map(({ email, phone, ...contact }) => contact),
    transactions: (records.transactions || []).map(({ amount, ...transaction }) => transaction),
    movements: Array.isArray(records.movements) ? records.movements : [],
  };
}

let data = loadData();
try {
  cloudLocalDirty = Boolean(localStorage.getItem("sm-cloud-pending-v1"));
} catch (error) {
  console.warn("SM Inventory could not read its cloud sync status.", error);
}
let page = "Dashboard";
let query = "";
let categoryFilter = "";
let sizeFilter = "";
let searchOpen = false;
let toastTimer;
const allowedThemes = ["light", "dark", "ocean"];
let theme = (() => {
  try {
    const savedTheme = localStorage.getItem("sm-inventory-theme");
    return allowedThemes.includes(savedTheme) ? savedTheme : "light";
  } catch (error) {
    console.warn("SM Inventory could not read the saved theme.", error);
    return "light";
  }
})();

const navItems = [
  { section: "Workspace", items: [["Dashboard", "grid"], ["Products", "box"], ["Sales", "cart"], ["Purchases", "receipt"], ["Stock control", "arrows"]] },
  { section: "Manage", items: [["Contacts", "users"], ["Reports", "chart"], ["Theme", "settings"], ["Backup & restore", "save"], ["Cloud sync", "cloud"]] },
];

const iconPaths = {
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  box: '<path d="m12 3 8.5 4.5v9L12 21l-8.5-4.5v-9L12 3Z"/><path d="m3.7 7.7 8.3 4.5 8.3-4.5M12 12.2V21M7.8 5.2l8.4 4.5"/>',
  arrows: '<path d="M7 7h13l-3-3M17 17H4l3 3"/><path d="M20 7v4M4 17v-4"/>',
  cart: '<path d="M3 4h2l2.2 11.2a2 2 0 0 0 2 1.6h8.9a2 2 0 0 0 1.9-1.5L22 8H6"/><circle cx="10" cy="20" r="1"/><circle cx="18" cy="20" r="1"/>',
  receipt: '<path d="M5 3.5h14v17l-3-1.8-4 1.8-4-1.8-3 1.8v-17Z"/><path d="M8.5 8h7M8.5 12h7M8.5 16h3"/>',
  users: '<path d="M16 20v-1.5a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4V20"/><circle cx="9.5" cy="7.5" r="4"/><path d="M17 4a4 4 0 0 1 0 7.8M21 20v-1.5a4 4 0 0 0-3-3.9"/>',
  chart: '<path d="M4 19.5h16M6.5 16V10M12 16V5M17.5 16v-8"/>',
  cloud: '<path d="M7 18a4.5 4.5 0 0 1-.7-8.9A6 6 0 0 1 17.8 8a4.5 4.5 0 0 1-.3 9H7Z"/><path d="m9 13 3-3 3 3m-3-3v7"/>',
  logout: '<path d="M10 17l5-5-5-5M15 12H3"/><path d="M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1a1.7 1.7 0 0 1-2.4 2.4l-.1-.1a1.7 1.7 0 0 0-2.9 1.2v.2a1.7 1.7 0 0 1-3.4 0v-.2a1.7 1.7 0 0 0-2.9-1.2l-.1.1a1.7 1.7 0 1 1-2.4-2.4l.1-.1a1.7 1.7 0 0 0-1.2-2.9H4a1.7 1.7 0 0 1 0-3.4h.2a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a1.7 1.7 0 1 1 2.4-2.4l.1.1a1.7 1.7 0 0 0 2.9-1.2V2a1.7 1.7 0 0 1 3.4 0v.2a1.7 1.7 0 0 0 2.9 1.2l.1-.1a1.7 1.7 0 1 1 2.4 2.4l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.2a1.7 1.7 0 0 1 0 3.4h-.2a1.7 1.7 0 0 0-1.2 2.9Z"/>',
  search: '<circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.5 4.5"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 19h16"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  arrowUp: '<path d="m7 14 5-5 5 5"/>',
  arrowDown: '<path d="m7 10 5 5 5-5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
};

function icon(name, size = 20) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths[name] || ""}</svg>`;
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function save() {
  const savedAt = new Date();
  localSavedAt = savedAt.getTime();
  const snapshot = { ...JSON.parse(JSON.stringify(data)), _savedAt: savedAt.toISOString() };
  let localSaved = true;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(snapshot));
  } catch (error) {
    console.error("SM Inventory could not save data.", error);
    localSaved = false;
  }
  if (fileStorageReady) {
    enqueueFileSave(snapshot);
  }
  if (cloudLinked && cloudUser && !cloudApplyingRemote) markCloudDataDirty();
  if (!localSaved) showToast(fileStorageReady ? "Changes are being saved to the local data file." : "Couldn't save changes in browser storage.");
  return true;
}

async function writeDataFile(snapshot) {
  if (window.AndroidInventory) {
    if (!window.AndroidInventory.writeData(JSON.stringify(snapshot))) {
      throw new Error("Android could not save the local inventory file.");
    }
    return;
  }
  const response = await fetch("/api/data", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(snapshot),
  });
  if (!response.ok) throw new Error(`Data file save failed (${response.status}).`);
}

function enqueueFileSave(snapshot) {
  fileSaveQueue = fileSaveQueue.catch(() => {}).then(() => writeDataFile(snapshot)).then(() => {
    fileStorageDirty = false;
  }).catch((error) => {
    fileStorageDirty = true;
    console.error("SM Inventory could not save the plain-text data file.", error);
    showToast("File save failed. Your changes remain in this browser; check the app server.");
  });
}

function retryFileSave() {
  if (!fileStorageReady || !fileStorageDirty || !navigator.onLine) return;
  const snapshot = { ...JSON.parse(JSON.stringify(data)), _savedAt: new Date().toISOString() };
  localSavedAt = Date.parse(snapshot._savedAt);
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(snapshot));
  } catch (error) {
    console.warn("SM Inventory could not update its browser backup.", error);
  }
  enqueueFileSave(snapshot);
}

function piecesPerBox(product) {
  const count = Number(product?.piecesPerBox);
  return Number.isInteger(count) && count > 0 ? count : 12;
}

function formatStock(quantity, product) {
  const pieces = Math.max(0, Math.floor(Number(quantity) || 0));
  const boxSize = piecesPerBox(product);
  const boxes = Math.floor(pieces / boxSize);
  const loosePieces = pieces % boxSize;
  return `${boxes} ${boxes === 1 ? "box" : "boxes"} + ${loosePieces} ${loosePieces === 1 ? "pc" : "pcs"}`;
}

function shortDate(value) {
  return DATE.format(new Date(value));
}

function dateInputValue(date = new Date()) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function relativeDate(value) {
  const date = new Date(value);
  const today = new Date();
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const current = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const difference = Math.round((current - day) / 86400000);
  if (difference === 0) return "Today";
  if (difference === 1) return "Yesterday";
  return shortDate(value);
}

function productFor(id) {
  return data.products.find((product) => product.id === id);
}

function contactFor(id) {
  return data.contacts.find((contact) => contact.id === id);
}

function initials(name) {
  return String(name || "?").split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase();
}

function showToast(message) {
  const toast = document.querySelector("#toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 2800);
}

function pageTitle(name) {
  const copy = {
    Dashboard: [`Good ${timeOfDayGreeting()} Sir`, "Here's what's happening with your stock today."],
    Products: ["Stock", "Your complete product catalog, all in one place."],
    "Stock control": ["Stock control", "Keep every item accounted for, from incoming to outgoing."],
    Sales: ["Sales", "A clear view of what you've sold and what's moving."],
    Purchases: ["Purchases", "Track incoming stock and supplier orders."],
    Contacts: ["Contacts", "The people and businesses behind your inventory."],
    Reports: ["Reports", "A useful snapshot of your store's performance."],
    Theme: ["Theme", "Choose how Tiles Stock Management looks on this device."],
    "Backup & restore": ["Backup & restore", "Choose which inventory sections to back up or restore on this or another device."],
    "Cloud sync": ["Cloud sync", "Share your inventory between your Windows app and Android phone using the same Gmail account."],
  }[name] || [name, ""];
  return copy;
}

function timeOfDayGreeting(hour = new Date().getHours()) {
  if (hour >= 5 && hour < 12) return "Morning";
  if (hour >= 12 && hour < 17) return "Afternoon";
  if (hour >= 17 && hour < 21) return "Evening";
  return "Night";
}

function shell() {
  const [title, subtitle] = pageTitle(page);
  const weekday = new Intl.DateTimeFormat("en-IN", { weekday: "long" }).format(new Date()).toUpperCase();
  return `<div class="app-shell">
    <aside class="sidebar">
      <a class="brand" href="#" data-action="catalog-home" aria-label="Back to tile catalog">
        <img class="brand-mark" src="marble-mark.png" alt="">
        <span class="brand-name">MARBLE TILES<small>BAWA INFOTECH</small></span>
      </a>
      <div class="workspace-switch"><span class="workspace-avatar">T</span><span class="workspace-label"><b>Tiles Stock Management</b><small>Premium subscription</small></span>${icon("down", 16)}</div>
      <nav class="navigation" aria-label="Main navigation">
        ${navItems.map((group) => `<div class="nav-group"><div class="nav-label">${group.section}</div>${group.items.map(([label, glyph]) => `<button class="nav-item ${page === label ? "active" : ""}" data-page="${label}">${icon(glyph, 19)}<span>${label === "Products" ? "Stock" : label}</span>${label === "Products" ? `<span class="nav-count">${data.products.length}</span>` : ""}</button>`).join("")}</div>`).join("")}
        <button class="nav-item nav-catalog" type="button" data-action="catalog-home" aria-label="Back to tile catalog">${icon("box", 19)}<span>Back to catalog</span></button>
      </nav>
      <div class="sidebar-bottom">
        <div class="help-card"><div class="help-icon">${icon("box", 18)}</div><b>Need a hand?</b><p>Your inventory journey starts one item at a time.</p><button class="text-button" data-action="help">A quick tip ${icon("chevron", 14)}</button></div>
        <div class="profile"><div class="profile-avatar">AM</div><div class="profile-info"><b>Alex Morgan</b><small>Store owner</small></div><button class="icon-button profile-menu" data-action="profile-menu" aria-label="Profile menu">${icon("more", 18)}</button></div>
      </div>
    </aside>
    <main class="main">
      <header class="topbar">
        <div class="breadcrumb"><span>Tiles Stock Management</span>${icon("chevron", 15)}<b>${escapeHTML(page === "Products" ? "Stock" : page)}</b></div>
        <div class="topbar-actions"><label class="global-search ${searchOpen ? "search-open" : ""}" tabindex="0">${icon("search", 18)}<input id="global-search" type="search" placeholder="Search..." value="${escapeHTML(query)}" aria-label="Search"><kbd>⌘ K</kbd></label><button class="icon-button notification-button" data-action="notifications" aria-label="Low stock alerts">${icon("bell", 19)}${data.products.some((p) => p.stock <= p.reorder) ? '<i></i>' : ""}</button><span class="topbar-divider"></span><span class="today-date">${new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short" }).format(new Date())}</span></div>
      </header>
      <div class="page-content">
        <div class="page-heading"><div><div class="eyebrow">${escapeHTML(page === "Dashboard" ? `${weekday}, YOUR STORE AT A GLANCE` : "TILES STOCK MANAGEMENT / " + (page === "Products" ? "STOCK" : page.toUpperCase()))}</div><h1>${escapeHTML(title)}${page === "Dashboard" ? '<span class="heading-period"> <span>✳</span></span>' : ""}</h1><p>${escapeHTML(subtitle)}</p></div><div class="heading-actions">${headerActions()}</div></div>
        <section id="page-view">${renderPage()}</section>
      </div>
    </main>
  </div>
  <div id="modal-root"></div>`;
}

function headerActions() {
  if (page === "Dashboard") return `<button class="button button-secondary" data-action="new-purchase">${icon("download", 17)} Receive stock</button><button class="button button-primary" data-action="new-sale">${icon("plus", 17)} New sale</button>`;
  if (page === "Products") return `<button class="button button-secondary" data-action="export-products">${icon("download", 17)} Export</button><button class="button button-primary" data-action="add-product">${icon("plus", 17)} Add product</button>`;
  if (page === "Stock control") return `<button class="button button-primary" data-action="adjust-stock">${icon("arrows", 17)} Adjust stock</button>`;
  if (page === "Sales") return `<button class="button button-primary" data-action="new-sale">${icon("plus", 17)} Record a sale</button><button class="button button-secondary" data-action="sample-sale">${icon("plus", 17)} Sales Multiple</button>`;
  if (page === "Purchases") return `<button class="button button-primary" data-action="new-purchase">${icon("plus", 17)} Record a purchase</button>`;
  if (page === "Contacts") return `<button class="button button-primary" data-action="add-contact">${icon("plus", 17)} Add contact</button>`;
  if (page === "Reports") return `<button class="button button-secondary" data-action="export-report">${icon("download", 17)} Export report</button>`;
  return "";
}

function renderPage() {
  if (page === "Dashboard") return dashboard();
  if (page === "Products") return productsPage();
  if (page === "Stock control") return stockPage();
  if (page === "Sales" || page === "Purchases") return transactionsPage(page === "Sales" ? "Sale" : "Purchase");
  if (page === "Contacts") return contactsPage();
  if (page === "Reports") return reportsPage();
  if (page === "Theme") return themePage();
  if (page === "Backup & restore") return backupPage();
  if (page === "Cloud sync") return cloudSyncPage();
  return "";
}

function tileDesignPreview(product, index) {
  const palettes = [
    ["#ded4c5", "#f5eee2", "#a79782"],
    ["#cdd4ce", "#edf0e9", "#8d9c90"],
    ["#d9ccbf", "#f3e7d8", "#a5806d"],
    ["#d0d5da", "#edf0f1", "#929ba3"],
    ["#d8d1c4", "#f0ebdd", "#9d927c"],
  ];
  let seed = 0;
  for (const char of product.name || "") seed = (seed * 31 + char.charCodeAt(0)) >>> 0;
  const [base, light, shade] = palettes[seed % palettes.length];
  const patternId = `tile-pattern-${index}`;
  const pattern = seed % 4;
  let artwork;
  if (pattern === 0) {
    artwork = `<pattern id="${patternId}" width="112" height="96" patternUnits="userSpaceOnUse"><path d="M-14 18C18 1 32 43 63 21S99 9 128 30M-12 68C20 47 43 85 77 57s43-13 57 0" fill="none" stroke="${shade}" stroke-opacity=".48" stroke-width="2"/><path d="M-8 43C21 31 41 60 68 39s45-7 54 7" fill="none" stroke="${light}" stroke-width="5"/></pattern>`;
  } else if (pattern === 1) {
    artwork = `<pattern id="${patternId}" width="84" height="84" patternUnits="userSpaceOnUse"><path d="M0 0H84V84H0zM0 0 84 84M84 0 0 84" fill="none" stroke="${shade}" stroke-opacity=".42" stroke-width="2"/><path d="M42 8 76 42 42 76 8 42Z" fill="${light}" fill-opacity=".72" stroke="${shade}" stroke-opacity=".38" stroke-width="1.5"/><circle cx="42" cy="42" r="8" fill="${shade}" fill-opacity=".55"/></pattern>`;
  } else if (pattern === 2) {
    artwork = `<pattern id="${patternId}" width="92" height="92" patternUnits="userSpaceOnUse"><path d="M0 0H92V92H0z" fill="none" stroke="${shade}" stroke-opacity=".4" stroke-width="2"/><path d="M46 9 83 46 46 83 9 46Z" fill="${light}" fill-opacity=".7" stroke="${shade}" stroke-opacity=".48" stroke-width="2"/><circle cx="46" cy="46" r="15" fill="${shade}" fill-opacity=".56"/><circle cx="46" cy="46" r="6" fill="${light}"/></pattern>`;
  } else {
    artwork = `<pattern id="${patternId}" width="76" height="76" patternUnits="userSpaceOnUse"><path d="M0 0H76V76H0z" fill="none" stroke="${shade}" stroke-opacity=".38" stroke-width="2"/><path d="M0 38H76M38 0V76M0 0 76 76M76 0 0 76" fill="none" stroke="${light}" stroke-width="5"/><path d="M4 4 34 34M72 4 42 34M4 72 34 42M72 72 42 42" stroke="${shade}" stroke-opacity=".48" stroke-width="2"/></pattern>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" class="tile-art" viewBox="0 0 360 240" role="img" aria-label="Decorative tile design preview for ${escapeHTML(product.name)}"><defs><linearGradient id="tile-surface-${index}" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${light}"/><stop offset="1" stop-color="${base}"/></linearGradient>${artwork}</defs><rect width="360" height="240" fill="url(#tile-surface-${index})"/><rect width="360" height="240" fill="url(#${patternId})"/><path d="M12 12h336v216H12z" fill="none" stroke="#fff" stroke-opacity=".46" stroke-width="2"/></svg>`;
}

function catalogImageMarkup(product, index) {
  const imageData = /^data:image\/(?:jpeg|png|webp);base64,/i.test(product.imageData || "") ? product.imageData : "";
  return imageData
    ? `<img class="tile-art" src="${imageData}" alt="Tile design for ${escapeHTML(product.name)}">`
    : tileDesignPreview(product, index);
}

function openCatalogImageViewer(product, index, opener) {
  document.querySelector(".catalog-image-viewer")?.remove();
  const viewer = document.createElement("div");
  viewer.className = "catalog-image-viewer";
  viewer.setAttribute("role", "dialog");
  viewer.setAttribute("aria-modal", "true");
  viewer.setAttribute("aria-labelledby", "catalog-image-title");
  viewer.innerHTML = `<div class="catalog-image-viewer-panel"><header class="catalog-image-viewer-header"><div><h2 id="catalog-image-title">${escapeHTML(product.name)}</h2><p>${escapeHTML(product.category || "Tile")} · ${escapeHTML(product.size || "Not specified")}</p><p class="catalog-viewer-stock">Available stock: <b>${escapeHTML(formatStock(product.stock, product))}</b></p></div><button type="button" class="catalog-image-close" aria-label="Close full-size image">×</button></header><div class="catalog-image-stage">${catalogImageMarkup(product, index)}</div><footer class="catalog-image-viewer-footer"><button type="button" class="button button-primary" data-catalog-share="${escapeHTML(product.id)}">${icon("users", 16)} Share image</button></footer></div>`;
  viewer.addEventListener("click", (event) => {
    if (event.target === viewer || event.target.closest(".catalog-image-close")) {
      viewer.remove();
      opener?.focus();
    }
  });
  viewer.querySelector("[data-catalog-share]").addEventListener("click", () => shareCatalogProduct(product.id));
  document.body.append(viewer);
  viewer.querySelector(".catalog-image-close").focus();
}

function catalogProductImageData(product, index) {
  if (/^data:image\/(?:jpeg|png|webp);base64,/i.test(product.imageData || "")) return Promise.resolve(product.imageData);
  const svg = tileDesignPreview(product, index);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return new Promise((resolve, reject) => {
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 900;
      canvas.height = 600;
      const context = canvas.getContext("2d");
      if (!context) return reject(new Error("Could not prepare the design image."));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/png"));
    };
    image.onerror = () => reject(new Error("Could not prepare the design image."));
  });
}

function catalogPdfHtml(products) {
  const cards = products.map((product, index) => {
    const image = /^data:image\/(?:jpeg|png|webp);base64,/i.test(product.imageData || "")
      ? `<img src="${product.imageData}" alt="">`
      : tileDesignPreview(product, index);
    return `<article class="card">${image}<h2>${escapeHTML(product.name)}</h2><p>${escapeHTML(product.category || "Tile")} <span>Size: ${escapeHTML(product.size || "Not specified")}</span></p><p class="stock">Available stock: <b>${escapeHTML(formatStock(product.stock, product))}</b></p></article>`;
  }).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Tile Inventory Catalog</title><style>@page{size:A4;margin:14mm}*{box-sizing:border-box}body{margin:0;color:#26332e;font:12px Arial,sans-serif}.head{display:flex;justify-content:space-between;align-items:end;margin-bottom:18px;border-bottom:1px solid #ddd;padding-bottom:10px}.head h1{margin:0;font-size:23px}.head p{margin:5px 0 0;color:#657168}.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}.card{break-inside:avoid;border:1px solid #ddd;border-radius:8px;overflow:hidden;padding-bottom:8px}.card img,.card svg{display:block;width:100%;height:145px;object-fit:cover}.card h2{margin:9px 10px 5px;font-size:14px}.card p{display:flex;justify-content:space-between;gap:5px;margin:0 10px;color:#68756c;font-size:10px}.card p span,.card .stock b{color:#34443a;font-weight:bold}.card .stock{margin-top:5px}</style></head><body><header class="head"><div><h1>Tile Designs</h1><p>Bawa infotech · Tile Inventory Management</p></div><span>${products.length} designs</span></header><main class="grid">${cards}</main></body></html>`;
}

async function prepareCatalogUpload(file) {
  if (!file || !file.type.startsWith("image/")) throw new Error("Choose an image file.");
  if (file.size > 12 * 1024 * 1024) throw new Error("Choose an image smaller than 12 MB.");
  const source = await new Promise((resolve, reject) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);
    image.onload = () => { URL.revokeObjectURL(objectUrl); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error("Could not read the selected image.")); };
    image.src = objectUrl;
  });
  const scale = Math.min(1, 1400 / Math.max(source.naturalWidth, source.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not process the selected image.");
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", .82);
}

async function shareTileOnWhatsApp(product, index) {
  const imageData = await catalogProductImageData(product, index);
  const details = `Tile design: ${product.name}\nSize: ${product.size || "Not specified"}\nCategory: ${product.category || "Tile"}\nAvailable stock: ${formatStock(product.stock, product)}`;
  if (window.desktopCatalog) {
    const shared = await window.desktopCatalog.shareTile(imageData, details);
    if (!shared) throw new Error("Could not open WhatsApp sharing.");
    showToast("WhatsApp opened. Paste the copied tile photo into the chat, then send it.");
    return;
  }
  const [, mimeType, encodedImage] = imageData.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/i) || [];
  if (!mimeType || !encodedImage) throw new Error("Could not prepare the tile image.");
  const bytes = Uint8Array.from(atob(encodedImage), (char) => char.charCodeAt(0));
  const extension = mimeType.split("/")[1].replace("jpeg", "jpg");
  const file = new File([bytes], `${product.name.replace(/[\\/:*?"<>|]/g, "-")}.${extension}`, { type: mimeType });
  if (window.AndroidInventory) {
    if (!window.AndroidInventory.shareTile(imageData, details, file.name)) {
      throw new Error("Could not open WhatsApp sharing.");
    }
    showToast("Share screen opened with the tile image and details. Choose WhatsApp, a chat and send.");
    return;
  }
  if (navigator.canShare?.({ files: [file] }) && navigator.share) {
    await navigator.share({ title: product.name, text: details, files: [file] });
    return;
  }
  const link = document.createElement("a");
  link.href = imageData;
  link.download = file.name;
  link.click();
  window.open(`https://wa.me/?text=${encodeURIComponent(details)}`, "_blank", "noopener");
  showToast("Tile image downloaded; attach it to the WhatsApp message.");
}

async function shareCatalogOnWhatsApp() {
  const products = [...data.products].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const html = catalogPdfHtml(products);
  if (window.desktopCatalog) {
    const result = await window.desktopCatalog.saveCatalogPdf(html);
    showToast(result?.saved
      ? "Catalog PDF saved. Attach it to the WhatsApp message that opened."
      : "Catalog PDF save canceled.");
    return;
  }
  const printWindow = window.open("", "_blank");
  if (!printWindow) return showToast("Allow pop-ups to print the catalog as a PDF.");
  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.addEventListener("load", () => printWindow.print(), { once: true });
  window.open(`https://wa.me/?text=${encodeURIComponent("Please see my Tile Inventory Management catalog PDF.")}`, "_blank", "noopener");
}

function catalogPage() {
  const categories = [...new Set(data.products.map((product) => product.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const sizes = [...new Set(data.products.map((product) => product.size).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const term = catalogQuery.trim().toLowerCase();
  const products = data.products.filter((product) =>
    `${product.name} ${product.category || ""} ${product.size || ""}`.toLowerCase().includes(term)
    && (!catalogCategory || product.category === catalogCategory)
    && (!catalogSize || product.size === catalogSize),
  ).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const intro = `<div class="tile-catalog-intro"><p class="eyebrow">TILE COLLECTION</p><h1>Tile designs</h1><p>Browse tile design previews, product names and sizes.</p></div>`;
  const header = `<header class="tile-catalog-header"><a class="brand" href="#" aria-label="Marble Tiles by Bawa Infotech"><img class="brand-mark" src="marble-mark.png" alt=""><span class="brand-name">MARBLE TILES<small>BAWA INFOTECH</small></span></a><div class="tile-catalog-header-actions"><button type="button" class="button button-secondary" data-action="catalog-share-all">${icon("users", 16)} Share full catalog</button></div></header>`;
  const toolbar = `<div class="tile-catalog-toolbar"><label class="table-search">${icon("search", 17)}<input id="catalog-search" type="search" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="Search designs..." aria-label="Search tile designs" value="${escapeHTML(catalogQuery)}"></label><select id="catalog-category-filter" class="filter-button" aria-label="Filter by category"><option value="">All categories</option>${categories.map((category) => `<option value="${escapeHTML(category)}" ${catalogCategory === category ? "selected" : ""}>${escapeHTML(category)}</option>`).join("")}</select><select id="catalog-size-filter" class="filter-button" aria-label="Filter by size"><option value="">All sizes</option>${sizes.map((size) => `<option value="${escapeHTML(size)}" ${catalogSize === size ? "selected" : ""}>${escapeHTML(size)}</option>`).join("")}</select><span class="tile-catalog-count">${products.length} ${products.length === 1 ? "design" : "designs"}</span></div>`;
  const cards = `<div class="tile-design-grid">${[...data.products].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })).map((product, index) => {
    const visible = products.some((item) => item.id === product.id);
    const searchText = `${product.name} ${product.category || ""} ${product.size || ""}`.toLocaleLowerCase();
    return `<article class="tile-design-card" data-catalog-search="${escapeHTML(searchText)}" data-catalog-category="${escapeHTML(product.category || "")}" data-catalog-size="${escapeHTML(product.size || "")}" ${visible ? "" : "hidden"}><button type="button" class="tile-art-trigger" data-catalog-view="${escapeHTML(product.id)}" aria-label="View ${escapeHTML(product.name)} image full size">${catalogImageMarkup(product, index)}<span class="tile-art-hint">View full size</span></button><div class="tile-design-info"><span class="category-pill">${escapeHTML(product.category || "Tile")}</span><h2>${escapeHTML(product.name)}</h2><p>Size <b>${escapeHTML(product.size || "Not specified")}</b></p><div class="tile-design-actions"><button type="button" class="button button-secondary" data-catalog-image="${escapeHTML(product.id)}">${icon("download", 14)} ${product.imageData ? "Change image" : "Add image"}</button>${product.imageData ? `<button type="button" class="link-button" data-catalog-remove-image="${escapeHTML(product.id)}">Remove</button>` : ""}<button type="button" class="button button-primary" data-catalog-share="${escapeHTML(product.id)}">${icon("users", 14)} WhatsApp</button><input class="catalog-image-input" type="file" accept="image/*" data-catalog-file="${escapeHTML(product.id)}" aria-label="Choose image for ${escapeHTML(product.name)}"></div></div></article>`;
  }).join("")}</div><div class="tile-catalog-empty" ${products.length ? "hidden" : ""}><b>No matching tile designs</b><p>Try changing the search, category or size.</p></div>`;
  return `<main class="tile-catalog-page"><section class="tile-catalog-content">${intro}${header}${toolbar}${cards}<p class="tile-catalog-note">Design previews are illustrative; actual tile patterns and colours may differ.</p></section></main>`;
}

function themePage() {
  const themes = [
    ["light", "Light", "A bright, clean workspace"],
    ["dark", "Dark", "A softer look for dim environments"],
    ["ocean", "Ocean", "Cool blue tones for a fresh feel"],
  ];
  return `<div class="theme-options" aria-label="Choose app theme">${themes.map(([value, name, description]) => `<button type="button" class="theme-option ${theme === value ? "selected" : ""}" data-theme-option="${value}" aria-pressed="${theme === value}"><span class="theme-preview theme-preview-${value}" aria-hidden="true"><i></i><i></i><i></i></span><span class="theme-option-copy"><b>${name}</b><small>${description}</small></span><span class="theme-check" aria-hidden="true">${theme === value ? "✓" : ""}</span></button>`).join("")}</div>`;
}

function backupPage() {
  const imageCount = data.products.filter((product) => product.imageData).length;
  const exportOptions = backupCategories.map(([key, label]) =>
    `<label class="backup-option"><input type="checkbox" data-backup-export="${key}" checked><span><b>${label}</b></span></label>`,
  ).join("");
  return `<section class="backup-page">
    <article class="panel backup-card">
      <div class="backup-card-heading"><span class="backup-icon">${icon("save", 22)}</span><div><h2>Choose backup contents</h2><p>Select the inventory sections to include in a portable JSON backup. Keep a copy somewhere safe outside your phone.</p></div></div>
      <div class="backup-records"><span><b>${data.products.length}</b> stock items</span><span><b>${data.transactions.length}</b> sales & purchases</span><span><b>${(data.movements || []).length}</b> stock movements</span><span><b>${data.contacts.length}</b> contacts</span><span><b>${imageCount}</b> tile images</span></div>
      <div class="backup-options" aria-label="Choose what to include in the backup">${exportOptions}</div>
      <button class="button button-primary" type="button" data-action="export-backup">${icon("download", 17)} Export selected backup</button>
    </article>
    <article class="panel backup-card">
      <div class="backup-card-heading"><span class="backup-icon restore">${icon("arrows", 22)}</span><div><h2>Restore from backup</h2><p>Choose an SM Inventory JSON backup file, then choose which sections to import.</p></div></div>
      <input id="backup-file-input" class="backup-file-input" type="file" accept=".json,application/json">
      <button class="button button-secondary" type="button" data-action="import-backup">${icon("download", 17)} Choose backup file</button>
    </article>
    <p class="backup-warning">For a fresh reinstall, install and open the app, then choose your saved JSON backup here. A backup containing all six sections replaces the current inventory only when all six are selected; partial backups or imports merge matching records and keep records not present in the backup. Keep backups private because they may contain product photos and full inventory records.</p>
  </section>`;
}

function cloudSyncPage() {
  const configured = Boolean(window.SMCloudSync?.configured);
  const verified = Boolean(cloudUser?.emailVerified
    && cloudUser.providerData?.some((provider) => provider.providerId === "google.com"));
  const decision = cloudDecision;
  const chooser = decision?.type === "empty"
    ? `<div class="cloud-choice"><b>No shared inventory is saved yet.</b><p>Choose whether to put this device's records in the cloud. Nothing is uploaded until you choose.</p><button class="button button-primary" type="button" data-cloud-action="upload-local">Share this device's inventory</button></div>`
    : decision
      ? `<div class="cloud-choice"><b>${decision.type === "conflict" ? "Both devices have changes." : cloudLocalDirty ? "This account has unsynced local changes." : "A shared inventory already exists."}</b><p>Choose which complete inventory to keep. The other copy will be replaced on this device or in the cloud.</p><div class="cloud-choice-actions"><button class="button button-primary" type="button" data-cloud-action="use-cloud">Use shared cloud inventory</button><button class="button button-secondary" type="button" data-cloud-action="upload-local">Replace cloud with this device</button></div></div>`
      : "";
  let accountContent = "";
  if (!configured) {
    accountContent = `<div class="cloud-not-configured"><b>Cloud setup is required</b><p>Firebase is not configured for this app yet. Add the public Firebase settings and Google Web OAuth client ID to <code>firebase-config.js</code>. See the exact console steps in <code>README.md</code>.</p></div>`;
  } else if (cloudUser && !verified) {
    accountContent = `<p class="cloud-account">Signed in as <b>${escapeHTML(cloudUser.email || "")}</b></p><p class="cloud-help">This session is not signed in with Google. Sign out, then use the Google button to connect your account.</p><div class="cloud-actions"><button class="button button-secondary" type="button" data-cloud-action="sign-out">Sign out and switch account</button></div>`;
  } else if (cloudUser) {
    accountContent = `<p class="cloud-account">Signed in as <b>${escapeHTML(cloudUser.email || "")}</b></p><div class="cloud-actions"><button class="button button-primary" type="button" data-cloud-action="sync-now">${icon("arrows", 16)} Sync this device</button><button class="button button-secondary" type="button" data-cloud-action="sign-out">Sign out</button></div>`;
  } else {
    const sdkError = window.SMCloudSync?.error();
    const sdkReady = window.SMCloudSync?.isReady();
    accountContent = `<p class="cloud-help">Sign in to the same Google account on Windows and Android. Your Gmail password is never entered into this app.</p><div class="cloud-actions"><button class="button button-primary" type="button" data-cloud-action="google-sign-in" ${!sdkReady && !sdkError ? "disabled" : ""}>Continue with Google</button></div>`;
  }
  return `<section class="cloud-page">
    <article class="panel cloud-card">
      <div class="backup-card-heading"><span class="backup-icon">${icon("cloud", 22)}</span><div><h2>Inventory shared between devices</h2><p>Use the same Google account on PC and Android. Sales, purchases, stock, contacts, product details and images sync securely through Firebase; Gmail is used only as your Google account identity.</p></div></div>
      <div class="cloud-status"><span class="cloud-status-indicator ${cloudLinked && !cloudLocalDirty ? "connected" : ""}"></span><div><b>${escapeHTML(cloudStatus)}</b><small>${cloudUser && verified ? escapeHTML(cloudUser.email || "") : "Your inventory continues saving locally while cloud sync is unavailable."}</small></div></div>
      ${accountContent}
      ${decision && verified ? chooser : ""}
    </article>
    <p class="backup-warning">Cloud sync is optional. Your local inventory remains available if you sign out or lose internet. Use the same Google account on both devices. A conflict pauses sync and asks you to choose a complete copy; it never silently merges or overwrites conflicting records.</p>
  </section>`;
}

function dashboard() {
  const low = data.products.filter((product) => product.stock <= product.reorder);
  const monthSales = data.transactions.filter((item) => {
    const date = new Date(item.date);
    const now = new Date();
    return item.kind === "Sale" && date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear();
  }).reduce((sum, item) => sum + item.quantity, 0);
  const stockUnits = data.products.reduce((sum, product) => sum + product.stock, 0);
  const recent = [...data.transactions].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 5);
  const categories = [...new Set(data.products.map((item) => item.category))];
  const categoryRows = categories.map((category, index) => {
    const count = data.products.filter((item) => item.category === category).length;
    const total = data.products.length || 1;
    return `<div class="category-row"><span class="category-dot dot-${index % 5}"></span><span class="category-name">${escapeHTML(category)}</span><div class="category-track"><i style="width:${Math.max(8, count / total * 100)}%"></i></div><b>${count}</b></div>`;
  }).join("");
  return `<div class="stats-grid">
      ${statCard("Total products", data.products.length, "Across your entire catalog", "box", "sage")}
      ${statCard("Stock on hand", `${stockUnits.toLocaleString("en-IN")} pcs`, "Counted as individual pieces", "arrows", "lavender")}
      ${statCard("Pieces sold this month", monthSales.toLocaleString("en-IN"), "Based on recorded sales", "cart", "peach")}
      ${statCard("Needs attention", low.length, low.length ? "At or below reorder level" : "All stock levels look good", "bell", low.length ? "sand" : "sage", low.length ? "warning" : "")}
    </div>
    <div class="dashboard-grid">
      <div class="panel activity-panel"><div class="panel-heading"><div><h2>Recent activity</h2><p>Your latest stock movements</p></div><button class="link-button" data-page="Stock control">View all ${icon("chevron", 15)}</button></div>
        ${recent.length ? `<div class="table-wrap"><table><thead><tr><th>ACTIVITY</th><th>CONTACT</th><th>DATE</th><th></th></tr></thead><tbody>${recent.map(transactionRow).join("")}</tbody></table></div>` : emptyState("No activity yet", "Record a sale or receive stock to see it here.")}</div>
      <div class="panel stock-panel"><div class="panel-heading"><div><h2>Stock overview</h2><p>Products by category</p></div><button class="icon-button" data-page="Products" aria-label="View products">${icon("more", 18)}</button></div><div class="category-list">${categoryRows || '<p class="muted">Add products to see categories.</p>'}</div><div class="panel-divider"></div><div class="mini-summary"><div><span class="summary-icon alert-icon">${icon("bell", 17)}</span><span><b>Low stock items</b><small>Below your reorder point</small></span></div><button class="summary-count" data-page="Products">${low.length} ${icon("chevron", 14)}</button></div></div>
    </div>
    <div class="panel low-stock-panel"><div class="panel-heading"><div><h2>Running low</h2><p>A little heads-up before you run out</p></div><button class="link-button" data-page="Products">All products ${icon("chevron", 15)}</button></div>${low.length ? `<div class="low-stock-list">${low.slice(0, 4).map((product) => `<div class="low-stock-item"><span class="product-mini">${icon("box", 17)}</span><span class="low-product-name"><b>${escapeHTML(product.name)}</b><small>${escapeHTML(product.size || "Tile size not set")} · ${escapeHTML(product.category)}</small></span><span class="stock-progress"><i style="width:${Math.min(100, product.stock / Math.max(product.reorder, 1) * 100)}%"></i></span><span class="stock-level ${product.stock === 0 ? "out" : ""}">${product.stock === 0 ? "Out of stock" : `${formatStock(product.stock, product)} (${product.stock} pcs)`}</span><button class="icon-button restock-action" data-action="restock-product" data-id="${product.id}" aria-label="Restock ${escapeHTML(product.name)}">${icon("plus", 17)}</button></div>`).join("")}</div>` : emptyState("Nothing running low", "You're all stocked up. Nice work.")}</div>`;
}

function statCard(label, value, note, glyph, tone, extra = "") {
  return `<article class="stat-card"><div class="stat-top"><span class="stat-label">${label}</span><span class="stat-icon ${tone}">${icon(glyph, 19)}</span></div><div class="stat-value ${extra}">${value}</div><div class="stat-note">${extra ? `<span class="status-dot"></span>` : ""}${note}</div></article>`;
}

function emptyState(title, message, action = "") {
  return `<div class="empty-state"><span class="empty-icon">${icon("box", 21)}</span><b>${escapeHTML(title)}</b><p>${escapeHTML(message)}</p>${action}</div>`;
}

function productStatus(product) {
  if (product.stock === 0) return '<span class="badge badge-out">Out of stock</span>';
  if (product.stock <= product.reorder) return '<span class="badge badge-low">Low stock</span>';
  return '<span class="badge badge-good">In stock</span>';
}

function productRow(product) {
  return `<tr><td><div class="product-cell"><span class="product-thumb">${icon("box", 17)}</span><span><b>${escapeHTML(product.name)}</b><small>${escapeHTML(product.sku)}</small></span></div></td><td><span class="category-pill">${escapeHTML(product.category)}</span></td><td>${escapeHTML(product.location || "—")}</td><td>${escapeHTML(product.size || "—")}</td><td class="numeric-cell stock-cell"><b>${formatStock(product.stock, product)}</b><small>${product.stock} pcs total</small></td><td>${productStatus(product)}</td><td class="numeric-cell">${piecesPerBox(product)} pcs/box</td><td><button class="icon-button row-menu" data-action="product-menu" data-id="${product.id}" aria-label="Actions for ${escapeHTML(product.name)}">${icon("more", 18)}</button></td></tr>`;
}

function productsPage() {
  const term = query.trim().toLowerCase();
  const sizes = [...new Set(data.products.map((item) => item.size).filter(Boolean))];
  const list = data.products.filter((product) =>
    `${product.name} ${product.sku} ${product.category} ${product.size || ""} ${product.location || ""}`.toLowerCase().includes(term)
    && (!categoryFilter || product.category === categoryFilter)
    && (!sizeFilter || product.size === sizeFilter),
  ).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const categories = [...new Set(data.products.map((item) => item.category))];
  return `<div class="panel catalog-panel"><div class="catalog-toolbar"><div class="catalog-searches"><label class="table-search">${icon("search", 17)}<input id="table-search" type="search" placeholder="Search products..." value="${escapeHTML(query)}" aria-label="Search products"></label></div><div class="toolbar-right"><span>${list.length} ${list.length === 1 ? "product" : "products"}</span><select id="category-filter" class="filter-button" aria-label="Filter by category"><option value="">All categories</option>${categories.map((category) => `<option value="${escapeHTML(category)}" ${categoryFilter === category ? "selected" : ""}>${escapeHTML(category)}</option>`).join("")}</select><select id="size-filter" class="filter-button" aria-label="Filter by tile size"><option value="">All sizes</option>${sizes.map((size) => `<option value="${escapeHTML(size)}" ${sizeFilter === size ? "selected" : ""}>${escapeHTML(size)}</option>`).join("")}</select></div></div>
    <div class="table-wrap"><table><thead><tr><th>PRODUCT</th><th>CATEGORY</th><th>LOCATION</th><th>TILE SIZE</th><th class="numeric-cell">STOCK</th><th>STATUS</th><th class="numeric-cell">BOX SIZE</th><th></th></tr></thead><tbody>${list.map(productRow).join("")}</table>${list.length ? "" : emptyState("No products found", "Try another search or add your first product.", `<button class="button button-primary" data-action="add-product">${icon("plus", 16)} Add product</button>`)}</div>
    <div class="table-footer"><span>Showing ${list.length ? 1 : 0}–${list.length} of ${list.length} products</span><div><button class="pagination-button" disabled>${icon("chevron", 16)}</button><button class="pagination-button" disabled>${icon("chevron", 16)}</button></div></div>
    </div>`;
}

function stockPage() {
  const movements = [...(data.movements || [])].sort((a, b) => new Date(b.date) - new Date(a.date));
  const low = data.products.filter((product) => product.stock <= product.reorder).length;
  return `<div class="stats-grid compact-stats">${statCard("Pieces on hand", data.products.reduce((sum, p) => sum + p.stock, 0).toLocaleString("en-IN"), "Across all products", "box", "sage")}${statCard("Low stock items", low, "At or below reorder level", "bell", "sand", low ? "warning" : "")}${statCard("Total adjustments", movements.length, "Stock movement history", "arrows", "lavender")}</div>
    <div class="panel catalog-panel"><div class="panel-heading stock-table-heading"><div><h2>Stock movement history</h2><p>A running record of items in and out</p></div><button class="filter-button" data-action="export-stock">${icon("download", 16)} Export</button></div>
    <div class="table-wrap"><table><thead><tr><th>PRODUCT</th><th>MOVEMENT</th><th>QUANTITY</th><th>NOTE</th><th>DATE</th><th>BY</th></tr></thead><tbody>${movements.map((item) => { const product = productFor(item.productId); return `<tr><td>${product ? `<div class="product-cell"><span class="product-thumb">${icon("box", 17)}</span><span><b>${escapeHTML(product.name)}</b><small>${escapeHTML(product.size || product.sku)}</small></span></div>` : '<span class="muted">Deleted product</span>'}</td><td><span class="movement-type ${item.quantity > 0 ? "in" : "out"}">${icon(item.quantity > 0 ? "arrowUp" : "arrowDown", 15)}${escapeHTML(item.type)}</span></td><td class="numeric-cell movement-quantity ${item.quantity > 0 ? "positive" : ""}">${item.quantity > 0 ? "+" : ""}${item.quantity} pcs</td><td>${escapeHTML(item.note || "Manual adjustment")}</td><td>${relativeDate(item.date)}</td><td><span class="staff-avatar">AM</span></td></tr>`; }).join("")}</tbody></table>${movements.length ? "" : emptyState("No stock movements", "Your adjustments, purchases and sales will show up here.")}</div></div>`;
}

function transactionRow(item) {
  const product = productFor(item.productId);
  const contact = contactFor(item.contactId);
  const quantityLabel = formatStock(item.quantity, product);
  const vehicleLabel = item.kind === "Sale" && item.vehicleNumber ? ` · Vehicle ${escapeHTML(item.vehicleNumber)}` : "";
  const transactionLabel = item.kind === "Sale" ? (item.sampleSale ? "Sales Multiple" : "Sale") : "Stock received";
  return `<tr><td><div class="transaction-cell"><span class="transaction-icon ${item.kind === "Sale" ? "sale-icon" : "purchase-icon"}">${icon(item.kind === "Sale" ? "cart" : "download", 16)}</span><span><b>${escapeHTML(product?.name || "Deleted product")}</b><small>${product?.size ? `${escapeHTML(product.size)} · ` : ""}${transactionLabel} · ${escapeHTML(quantityLabel)}${vehicleLabel}</small></span></div></td><td>${contact ? `<span class="contact-cell"><i>${escapeHTML(initials(contact.name))}</i>${escapeHTML(contact.name)}</span>` : '<span class="muted">—</span>'}</td><td>${relativeDate(item.date)}</td><td><button class="icon-button row-menu" data-action="transaction-menu" data-id="${item.id}" aria-label="Transaction details">${icon("more", 18)}</button></td></tr>`;
}

function transactionsPage(kind) {
  const transactions = data.transactions.filter((item) => item.kind === kind).sort((a, b) => {
    const timeDifference = new Date(b.date).getTime() - new Date(a.date).getTime();
    return Number.isNaN(timeDifference) ? 0 : timeDifference;
  });
  const dateTransactions = transactions.filter((item) => !transactionDateFilter || dateInputValue(new Date(item.date)) === transactionDateFilter);
  const filteredTransactions = dateTransactions.filter((item) => {
    const product = productFor(item.productId);
    const contact = contactFor(item.contactId);
    return `${product?.name || ""} ${contact?.name || ""} ${item.vehicleNumber || ""}`.toLowerCase().includes(query.toLowerCase());
  });
  const pieces = dateTransactions.reduce((total, item) => total + item.quantity, 0);
  const productCount = new Set(dateTransactions.map((item) => item.productId)).size;
  return `<div class="stats-grid compact-stats">${statCard(kind === "Sale" ? "Pieces sold" : "Pieces received", pieces, "Counted as individual pieces", kind === "Sale" ? "cart" : "receipt", "sage")}${statCard("Transactions", dateTransactions.length, transactionDateFilter ? "On selected date" : "Recorded in your workspace", "chart", "lavender")}${statCard("Products involved", productCount, "Unique products in records", "box", "peach")}</div>
    <div class="panel catalog-panel"><div class="catalog-toolbar"><label class="table-search">${icon("search", 17)}<input id="table-search" type="search" placeholder="Search ${kind.toLowerCase()}s..." value="${escapeHTML(query)}"></label><div class="toolbar-right"><span>${filteredTransactions.length} ${filteredTransactions.length === 1 ? "record" : "records"}</span><input id="transaction-date-filter" class="filter-button date-filter" type="date" aria-label="Filter ${kind.toLowerCase()}s by date" value="${escapeHTML(transactionDateFilter)}"></div></div><div class="table-wrap"><table><thead><tr><th>ITEM</th><th>${kind === "Sale" ? "CUSTOMER" : "SUPPLIER"}</th><th>DATE</th><th></th></tr></thead><tbody>${filteredTransactions.map(transactionRow).join("")}</tbody></table>${filteredTransactions.length ? "" : emptyState(transactions.length ? `No ${kind.toLowerCase()}s found` : `No ${kind.toLowerCase()}s yet`, transactionDateFilter ? `No ${kind.toLowerCase()}s match the selected date and search.` : `Record your first ${kind.toLowerCase()} to get started.`, transactions.length ? "" : `<button class="button button-primary" data-action="${kind === "Sale" ? "new-sale" : "new-purchase"}">${icon("plus", 16)} Record a ${kind.toLowerCase()}</button>`)}</div></div>`;
}

function contactsPage() {
  const list = data.contacts.filter((contact) => `${contact.name} ${contact.type}`.toLowerCase().includes(query.toLowerCase()));
  return `<div class="contact-summary"><div class="contact-summary-card"><span class="contact-summary-icon supplier-tone">${icon("receipt", 19)}</span><span><small>SUPPLIERS</small><b>${data.contacts.filter((contact) => contact.type === "Supplier").length}</b></span></div><div class="contact-summary-card"><span class="contact-summary-icon customer-tone">${icon("users", 19)}</span><span><small>CUSTOMERS</small><b>${data.contacts.filter((contact) => contact.type === "Customer").length}</b></span></div></div>
    <div class="panel catalog-panel"><div class="catalog-toolbar"><label class="table-search">${icon("search", 17)}<input id="table-search" type="search" placeholder="Search contacts..." value="${escapeHTML(query)}"></label><div class="toolbar-right"><span>${list.length} contacts</span></div></div><div class="table-wrap"><table><thead><tr><th>CONTACT</th><th>TYPE</th><th></th></tr></thead><tbody>${list.map((contact, index) => `<tr><td><div class="contact-profile"><i class="contact-avatar avatar-${index % 5}">${escapeHTML(initials(contact.name))}</i><b>${escapeHTML(contact.name)}</b></div></td><td><span class="badge ${contact.type === "Supplier" ? "badge-supplier" : "badge-customer"}">${escapeHTML(contact.type)}</span></td><td><button class="icon-button row-menu" data-action="contact-menu" data-id="${contact.id}" aria-label="Contact actions">${icon("more", 18)}</button></td></tr>`).join("")}</tbody></table>${list.length ? "" : emptyState("No contacts yet", "Add your suppliers and customers to keep everything together.", `<button class="button button-primary" data-action="add-contact">${icon("plus", 16)} Add contact</button>`)}</div></div>`;
}

function reportsPage() {
  const sales = data.transactions.filter((item) => item.kind === "Sale");
  const purchases = data.transactions.filter((item) => item.kind === "Purchase");
  const soldPieces = sales.reduce((sum, item) => sum + item.quantity, 0);
  const receivedPieces = purchases.reduce((sum, item) => sum + item.quantity, 0);
  const topProducts = data.products.map((product) => ({ ...product, sold: sales.filter((item) => item.productId === product.id).reduce((sum, item) => sum + item.quantity, 0) })).sort((a, b) => b.sold - a.sold).slice(0, 5);
  const maxSold = Math.max(1, ...topProducts.map((item) => item.sold));
  const categoryStock = [...new Set(data.products.map((product) => product.category))].map((category, index) => {
    const products = data.products.filter((product) => product.category === category);
    const pieces = products.reduce((sum, product) => sum + product.stock, 0);
    return `<div class="bar-row"><div class="bar-label"><span>${escapeHTML(category)}</span><b>${pieces} <small>pcs · ${products.length} products</small></b></div><div class="bar-track"><i class="bar-${index % 5}" style="width:${pieces ? Math.max(5, pieces / Math.max(1, ...data.products.map((product) => product.stock)) * 100) : 0}%"></i></div></div>`;
  }).join("");
  return `<div class="stats-grid">${statCard("Pieces sold", soldPieces, `${sales.length} sale records`, "cart", "sage")}${statCard("Pieces purchased", receivedPieces, `${purchases.length} purchase records`, "receipt", "lavender")}${statCard("Products tracked", data.products.length, `${data.products.reduce((sum, product) => sum + product.stock, 0)} pcs on hand`, "box", "peach")}${statCard("Reorder needed", data.products.filter((product) => product.stock <= product.reorder).length, "Products at low stock", "bell", "sand")}</div>
    <div class="reports-grid"><div class="panel report-panel"><div class="panel-heading"><div><h2>Best sellers</h2><p>Pieces sold per product</p></div><span class="report-period">All time ${icon("down", 14)}</span></div><div class="bar-list">${topProducts.length ? topProducts.map((item, index) => `<div class="bar-row"><div class="bar-label"><span>${escapeHTML(item.name)}</span><b>${item.sold} <small>pcs</small></b></div><div class="bar-track"><i class="bar-${index % 5}" style="width:${item.sold ? Math.max(5, item.sold / maxSold * 100) : 0}%"></i></div></div>`).join("") : emptyState("No sales data yet", "Recorded sales will appear in this report.")}</div></div>
    <div class="panel report-panel"><div class="panel-heading"><div><h2>Stock by category</h2><p>Current piece count by product group</p></div>${icon("box", 19)}</div><div class="bar-list">${categoryStock || '<p class="muted">Add products to see stock by category.</p>'}</div><div class="report-divider"></div><div class="report-foot"><span>Low stock products</span><b>${data.products.filter((product) => product.stock <= product.reorder).length}</b></div></div></div>`;
}

function openModal(title, content, submitLabel, onSubmit, size = "") {
  const root = document.querySelector("#modal-root");
  root.innerHTML = `<div class="modal-backdrop" data-action="backdrop-close"><section class="modal ${size}" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-header"><div><div class="eyebrow">TILES STOCK MANAGEMENT</div><h2 id="modal-title">${escapeHTML(title)}</h2></div><button type="button" class="icon-button" data-action="close-modal" aria-label="Close">${icon("close", 19)}</button></div><form id="modal-form"><div class="modal-body">${content}</div><div class="modal-footer"><button type="button" class="button button-secondary" data-action="close-modal">Cancel</button><button type="submit" class="button button-primary">${escapeHTML(submitLabel)}</button></div></form></section></div>`;
  root.querySelector("#modal-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    if (onSubmit(formData) !== false) root.innerHTML = "";
  });
  root.querySelector("#modal-form").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.target.matches("[data-integer-input]")) {
      event.preventDefault();
      event.target.blur();
    }
  });
  root.querySelectorAll('[data-action="close-modal"]').forEach((button) => button.addEventListener("click", () => { root.innerHTML = ""; }));
  root.querySelector(".modal-backdrop").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) root.innerHTML = "";
  });
  root.querySelector("input, select, textarea")?.focus();
}

function field(label, name, options = {}) {
  const { type = "text", value = "", placeholder = "", required = true, min, step, hint, rows, maxLength } = options;
  const isInteger = type === "number";
  if (options.suggestions) return `<label class="form-field"><span>${escapeHTML(label)}</span><input name="${name}" type="text" list="${name}-suggestions" value="${escapeHTML(value)}" placeholder="${escapeHTML(placeholder)}" ${required ? "required" : ""}><datalist id="${name}-suggestions">${options.suggestions.map((suggestion) => `<option value="${escapeHTML(suggestion)}">`).join("")}</datalist>${hint ? `<small>${escapeHTML(hint)}</small>` : ""}</label>`;
  if (options.choices) return `<label class="form-field"><span>${escapeHTML(label)}</span><select name="${name}" ${required ? "required" : ""}>${options.choices.map(([val, text]) => `<option value="${escapeHTML(val)}" ${value === val ? "selected" : ""}>${escapeHTML(text)}</option>`).join("")}</select></label>`;
  if (rows) return `<label class="form-field"><span>${escapeHTML(label)}</span><textarea name="${name}" rows="${rows}" placeholder="${escapeHTML(placeholder)}" ${required ? "required" : ""}>${escapeHTML(value)}</textarea>${hint ? `<small>${escapeHTML(hint)}</small>` : ""}</label>`;
  const mobileIntegerAttributes = isInteger ? 'inputmode="numeric" pattern="[0-9]*" autocomplete="off" enterkeyhint="done" data-integer-input' : "";
  return `<label class="form-field"><span>${escapeHTML(label)}</span><input name="${name}" type="${isInteger ? "text" : type}" value="${escapeHTML(value)}" placeholder="${escapeHTML(placeholder)}" ${required ? "required" : ""} ${isInteger ? "" : min !== undefined ? `min="${min}"` : ""} ${isInteger ? "" : step ? `step="${step}"` : ""} ${isInteger ? "" : maxLength ? `maxlength="${maxLength}"` : ""} ${mobileIntegerAttributes}>${hint ? `<small>${escapeHTML(hint)}</small>` : ""}</label>`;
}

function openProductForm(product = null) {
  const categories = [...new Set([...data.products.map((item) => item.category), "Floor tiles", "Wall tiles", "Outdoor tiles"])];
  const content = `<div class="form-grid">${field("Product name", "name", { value: product?.name || "", placeholder: "e.g. Glazed porcelain tile" })}${field("Batch no.-", "sku", { value: product?.sku || "", placeholder: "e.g. FLR-600" })}${field("Category", "category", { value: product?.category || "", placeholder: "Type or choose a category", suggestions: categories })}${field("Tile size", "size", { value: product?.size || "", placeholder: "e.g. 600 × 600 mm", hint: "Enter the tile dimensions and unit." })}${field("Location", "location", { value: product?.location || "", placeholder: "e.g. Warehouse A, Rack 2", required: false })}${field("Pieces in one box", "piecesPerBox", { type: "number", value: piecesPerBox(product), min: "1", step: "1", hint: "Change this any time. Existing stock stays counted in pieces." })}${field(product ? "Stock on hand (pieces)" : "Opening stock (pieces)", "stock", { type: "number", value: product?.stock ?? 0, min: "0", step: "1" })}${field("Reorder point (pieces)", "reorder", { type: "number", value: product?.reorder ?? 5, min: "0", step: "1", hint: "Get a low-stock reminder when you reach this many pieces." })}</div>`;
  openModal(product ? "Edit product" : "Add a product", content, product ? "Save changes" : "Add product", (formData) => {
    const name = formData.get("name").trim();
    const sku = formData.get("sku").trim();
    const category = formData.get("category").trim();
    const boxSize = Number(formData.get("piecesPerBox"));
    const stock = Number(formData.get("stock"));
    const reorder = Number(formData.get("reorder"));
    if (!category) return showToast("Enter a category name."), false;
    if (!Number.isInteger(boxSize) || boxSize < 1) return showToast("Pieces per box must be a whole number greater than zero."), false;
    if (!Number.isInteger(stock) || stock < 0) return showToast("Stock must be a non-negative whole number."), false;
    if (!Number.isInteger(reorder) || reorder < 0) return showToast("Reorder point must be a non-negative whole number."), false;
    const duplicate = data.products.find((item) => item.sku.toLowerCase() === sku.toLowerCase() && item.id !== product?.id);
    if (duplicate) return showToast("That batch no.- is already in use."), false;
    if (product) {
      const previousStock = product.stock;
      Object.assign(product, { name, sku, category, size: formData.get("size").trim(), location: formData.get("location").trim(), piecesPerBox: boxSize, stock, reorder });
      if (product.stock !== previousStock) addMovement(product.id, product.stock - previousStock, "Manual adjustment", "Product edit");
    } else {
      data.products.unshift({ id: crypto.randomUUID(), name, sku, category, size: formData.get("size").trim(), location: formData.get("location").trim(), piecesPerBox: boxSize, stock, reorder });
    }
    save();
    render();
    showToast(product ? "Product updated." : "Product added to your catalog.");
  });
}

function openContactForm() {
  const content = `<div class="form-grid">${field("Name", "name", { placeholder: "Business or person's name" })}${field("Type", "type", { choices: [["Supplier", "Supplier"], ["Customer", "Customer"]] })}</div>`;
  openModal("Add a contact", content, "Add contact", (formData) => {
    data.contacts.unshift({ id: crypto.randomUUID(), name: formData.get("name").trim(), type: formData.get("type") });
    save(); render(); showToast("Contact added.");
  });
}

function contactChoices(kind) {
  const contacts = data.contacts.filter((contact) => contact.type === (kind === "Sale" ? "Customer" : "Supplier"));
  return [["", contacts.length ? "Choose a contact..." : `No ${kind === "Sale" ? "customers" : "suppliers"} yet`], ...contacts.map((contact) => [contact.id, contact.name])];
}

function openTransactionForm(kind, presetProduct = "", transaction = null) {
  if (!data.products.length) return showToast("Add a product before recording a transaction.");
  const selectedProduct = productFor(transaction?.productId || presetProduct);
  const vehicleField = kind === "Sale" ? field("Vehicle number (optional)", "vehicleNumber", { value: transaction?.vehicleNumber || "", placeholder: "Enter vehicle number if available", required: false, maxLength: 40 }) : "";
  const content = `<div class="form-grid"><label class="form-field product-picker"><span>Product</span><input id="transaction-product-search" type="search" autocomplete="off" placeholder="Search product name..." aria-autocomplete="list" aria-controls="transaction-product-results" aria-expanded="false" value="${escapeHTML(selectedProduct?.name || "")}"><input type="hidden" name="productId" value="${escapeHTML(selectedProduct?.id || "")}"><div id="transaction-product-results" class="product-search-results" role="listbox" hidden></div></label>${field(kind === "Sale" ? "Customer" : "Supplier", "contactId", { value: transaction?.contactId || "", choices: contactChoices(kind) })}${field("Quantity (pieces)", "quantity", { type: "number", min: "1", step: "1", value: transaction?.quantity || 1 })}${vehicleField}${field("Date", "date", { type: "date", value: transaction ? dateInputValue(new Date(transaction.date)) : dateInputValue() })}<p class="form-note">${transaction ? "Stock changes by the difference between the old and updated entry." : kind === "Sale" ? "Enter the number of pieces to sell. Stock is reduced by that many pieces." : "Enter the number of pieces received. Stock is increased by that many pieces."}</p></div>`;
  openModal(transaction ? `Edit ${kind.toLowerCase()}` : kind === "Sale" ? "Record a sale" : "Receive a purchase", content, transaction ? "Save changes" : kind === "Sale" ? "Record sale" : "Receive stock", (formData) => {
    const product = productFor(formData.get("productId"));
    const quantity = Number(formData.get("quantity"));
    const contactId = formData.get("contactId");
    const vehicleNumber = kind === "Sale" ? String(formData.get("vehicleNumber") || "").trim() : "";
    if (!product || !contactId) return showToast("Choose a product and contact first."), false;
    if (!Number.isInteger(quantity) || quantity <= 0) return showToast("Enter a valid whole-number quantity in pieces."), false;
    if (vehicleNumber.length > 40) return showToast("Vehicle number must be 40 characters or fewer."), false;
    const date = new Date(`${formData.get("date")}T12:00:00`);
    if (Number.isNaN(date.getTime())) return showToast("Choose a valid transaction date."), false;
    if (transaction) {
      const oldProduct = productFor(transaction.productId);
      const oldEffect = transaction.kind === "Sale" ? -transaction.quantity : transaction.quantity;
      const newEffect = kind === "Sale" ? -quantity : quantity;
      const stockChanges = new Map();
      if (oldProduct) stockChanges.set(oldProduct.id, (stockChanges.get(oldProduct.id) || 0) - oldEffect);
      stockChanges.set(product.id, (stockChanges.get(product.id) || 0) + newEffect);
      for (const [productId, change] of stockChanges) {
        const affected = productFor(productId);
        if (affected.stock + change < 0) {
          return showToast(`This change would reduce ${affected.name} below zero stock.`), false;
        }
      }
      for (const [productId, change] of stockChanges) {
        if (change === 0) continue;
        productFor(productId).stock += change;
        addMovement(productId, change, `${kind} edited · stock correction`, kind);
      }
      Object.assign(transaction, {
        productId: product.id, contactId, quantity, date: date.toISOString(),
        ...(kind === "Sale" ? { vehicleNumber } : {}),
      });
      save(); render(); showToast(`${kind} updated and stock corrected.`);
      return;
    }
    if (kind === "Sale" && quantity > product.stock) return showToast(`Only ${product.stock} pcs are available (${formatStock(product.stock, product)}).`), false;
    product.stock += kind === "Sale" ? -quantity : quantity;
    data.transactions.unshift({ id: crypto.randomUUID(), kind, productId: product.id, contactId, quantity, date: date.toISOString(), ...(vehicleNumber ? { vehicleNumber } : {}) });
    addMovement(product.id, kind === "Sale" ? -quantity : quantity, kind === "Sale" ? "Stock out" : "Stock in", kind);
    save(); render(); showToast(kind === "Sale" ? "Sale recorded and stock updated." : "Purchase received and stock updated.");
  });
  const search = document.querySelector("#transaction-product-search");
  const productId = document.querySelector('#modal-form [name="productId"]');
  const results = document.querySelector("#transaction-product-results");
  const showMatches = () => {
    const term = search.value.trim().toLocaleLowerCase();
    const matches = data.products.filter((product) => product.name.toLocaleLowerCase().includes(term));
    results.innerHTML = matches.length
     ? matches.map((product) => `<button type="button" class="product-search-option" role="option" data-select-product="${escapeHTML(product.id)}"><span><b>${escapeHTML(product.name)}</b><small>${escapeHTML(product.size || "Size not set")} · ${escapeHTML(product.sku || "No batch number")}</small></span><small>${escapeHTML(formatStock(product.stock, product))} · ${product.stock} pcs</small></button>`).join("")
     : '<p class="product-search-empty">No matching products</p>';
    results.hidden = false;
    search.setAttribute("aria-expanded", "true");
  };
  search.addEventListener("focus", showMatches);
  search.addEventListener("input", () => {
    productId.value = "";
    showMatches();
  });
  results.addEventListener("click", (event) => {
    const option = event.target.closest("[data-select-product]");
    if (!option) return;
    const product = productFor(option.dataset.selectProduct);
    if (!product) return;
    productId.value = product.id;
    search.value = product.name;
    results.hidden = true;
    search.setAttribute("aria-expanded", "false");
  });
  search.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
     results.hidden = true;
     search.setAttribute("aria-expanded", "false");
    } else if (event.key === "Enter" && !results.hidden) {
     const firstOption = results.querySelector("[data-select-product]");
     if (firstOption) {
       event.preventDefault();
       firstOption.click();
     }
    }
  });
}

function addMovement(productId, quantity, note, type) {
  if (!data.movements) data.movements = [];
  data.movements.unshift({ id: crypto.randomUUID(), productId, type: type || (quantity > 0 ? "Stock in" : "Stock out"), quantity, note, date: new Date().toISOString() });
}

function openSampleSaleForm() {
  if (!data.products.length) return showToast("Add a product before recording Sales Multiple.");
  const productRows = data.products.map((product) => {
    const searchText = `${product.name} ${product.sku || ""} ${product.category || ""} ${product.size || ""}`.toLocaleLowerCase();
    const unavailable = product.stock <= 0;
    return `<div class="sample-sale-row ${unavailable ? "unavailable" : ""}" data-sample-row data-search="${escapeHTML(searchText)}"><label class="sample-product-choice"><input type="checkbox" name="sampleProduct" value="${escapeHTML(product.id)}" data-sample-product ${unavailable ? "disabled" : ""}><span class="sample-product-copy"><b>${escapeHTML(product.name)}</b><small>${escapeHTML(product.size || product.category || "Tile")} · Available ${escapeHTML(formatStock(product.stock, product))} (${product.stock} pcs)</small></span></label><label class="sample-quantity-field"><span>Pieces</span><input type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" enterkeyhint="done" data-integer-input data-sample-quantity min="1" max="${product.stock}" value="1" disabled aria-label="Quantity for Sales Multiple item ${escapeHTML(product.name)}"></label></div>`;
  }).join("");
  const content = `<div class="form-grid sample-sale-fields">${field("Customer", "contactId", { choices: contactChoices("Sale") })}${field("Date", "date", { type: "date", value: dateInputValue() })}${field("Vehicle number (optional)", "vehicleNumber", { placeholder: "Enter vehicle number if available", required: false, maxLength: 40 })}<p class="form-note">Choose one or more designs. Each selected design is recorded as a sale, and its stock is reduced by the quantity entered.</p></div><section class="sample-sale-products" aria-labelledby="sample-sale-products-title"><div class="sample-sale-list-heading"><span><b id="sample-sale-products-title">Selected designs</b><small>Choose the designs and enter 1 or 2 pieces per item as needed.</small></span><b id="sample-sale-selected-count">0 selected</b></div><label class="table-search sample-sale-search">${icon("search", 17)}<input id="sample-sale-product-search" type="search" autocomplete="off" placeholder="Search designs..." aria-label="Search Sales Multiple products"></label><div class="sample-sale-list">${productRows}</div></section>`;
  openModal("Record Sales Multiple", content, "Record Sales Multiple", (formData) => {
    const contactId = String(formData.get("contactId") || "");
    const customer = data.contacts.find((contact) => contact.id === contactId && contact.type === "Customer");
    const vehicleNumber = String(formData.get("vehicleNumber") || "").trim();
    const date = new Date(`${formData.get("date")}T12:00:00`);
    const selected = [...document.querySelectorAll("[data-sample-product]:checked")].map((checkbox) => ({
      product: productFor(checkbox.value),
      quantity: Number(checkbox.closest("[data-sample-row]")?.querySelector("[data-sample-quantity]")?.value),
    }));
    if (!customer) return showToast("Choose a customer first."), false;
    if (vehicleNumber.length > 40) return showToast("Vehicle number must be 40 characters or fewer."), false;
    if (Number.isNaN(date.getTime())) return showToast("Choose a valid transaction date."), false;
    if (!selected.length) return showToast("Select at least one design for Sales Multiple."), false;
    for (const item of selected) {
      if (!item.product || !Number.isInteger(item.quantity) || item.quantity <= 0) {
        return showToast("Enter a valid whole-number quantity for every selected design."), false;
      }
      if (item.quantity > item.product.stock) {
        return showToast(`Only ${item.product.stock} pcs of ${item.product.name} are available.`), false;
      }
    }
    for (const { product, quantity } of selected) {
      product.stock -= quantity;
      data.transactions.unshift({
        id: crypto.randomUUID(),
        kind: "Sale",
        sampleSale: true,
        productId: product.id,
        contactId,
        quantity,
        date: date.toISOString(),
        ...(vehicleNumber ? { vehicleNumber } : {}),
      });
      addMovement(product.id, -quantity, "Sales Multiple", "Stock out");
    }
    save();
    render();
    showToast(`${selected.length} Sales Multiple item${selected.length === 1 ? "" : "s"} recorded and stock updated.`);
  }, "sample-sale-modal");
  const list = document.querySelector(".sample-sale-list");
  const selectedCount = document.querySelector("#sample-sale-selected-count");
  const updateSelectedCount = () => {
    const count = list.querySelectorAll("[data-sample-product]:checked").length;
    selectedCount.textContent = `${count} selected`;
  };
  list.querySelectorAll("[data-sample-product]").forEach((checkbox) => checkbox.addEventListener("change", () => {
    const quantity = checkbox.closest("[data-sample-row]").querySelector("[data-sample-quantity]");
    quantity.disabled = !checkbox.checked;
    updateSelectedCount();
  }));
  document.querySelector("#sample-sale-product-search").addEventListener("input", (event) => {
    const term = event.currentTarget.value.trim().toLocaleLowerCase();
    list.querySelectorAll("[data-sample-row]").forEach((row) => {
      row.hidden = !row.dataset.search.includes(term);
    });
  });
}

function openAdjustmentForm(presetProduct = "") {
  if (!data.products.length) return showToast("Add a product before adjusting stock.");
  const products = data.products.map((product) => [product.id, `${product.name} (${formatStock(product.stock, product)}; ${product.stock} pcs)`]);
  const content = `<div class="form-grid">${field("Product", "productId", { value: presetProduct, choices: products })}${field("Adjustment", "type", { choices: [["Stock in", "Stock in"], ["Stock out", "Stock out"], ["Set quantity", "Set exact quantity"]] })}${field("Quantity (pieces)", "quantity", { type: "number", min: "0", step: "1", value: 1 })}${field("Reason", "note", { placeholder: "e.g. Damaged, cycle count, return" })}<p class="form-note">Enter quantities in pieces. Stock-out adjustments cannot reduce stock below zero.</p></div>`;
  openModal("Adjust stock", content, "Save adjustment", (formData) => {
    const product = productFor(formData.get("productId"));
    const quantity = Number(formData.get("quantity"));
    const type = formData.get("type");
    if (!product || !Number.isInteger(quantity) || quantity < 0) return showToast("Enter a valid whole-number quantity."), false;
    const change = type === "Set quantity" ? quantity - product.stock : type === "Stock out" ? -quantity : quantity;
    if (product.stock + change < 0) return showToast("Stock cannot be adjusted below zero."), false;
    if (change === 0) return showToast("There is no quantity change to save."), false;
    product.stock += change;
    addMovement(product.id, change, formData.get("note").trim() || "Manual adjustment", type === "Set quantity" ? "Count adjustment" : type);
    save(); render(); showToast("Stock adjustment saved.");
  });
}

function escapeXML(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function exportExcel(filename, sheetName, rows) {
  const worksheetRows = rows.map((row, rowIndex) => {
    const cells = row.map((value) => {
      const type = rowIndex > 0 && typeof value === "number" && Number.isFinite(value) ? "Number" : "String";
      return `<Cell><Data ss:Type="${type}">${escapeXML(value)}</Data></Cell>`;
    }).join("");
    return `<Row>${cells}</Row>`;
  }).join("");
  const workbook = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Worksheet ss:Name="${escapeXML(sheetName)}">
    <Table>${worksheetRows}</Table>
  </Worksheet>
</Workbook>`;
  if (window.AndroidInventory) {
    if (!window.AndroidInventory.saveExport(filename, workbook)) {
      showToast("Couldn't save the Excel file to this device.");
      return;
    }
    showToast(`Saved ${filename} to Downloads.`);
    return;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([workbook], { type: "application/vnd.ms-excel;charset=utf-8" }));
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
  showToast("Your Excel file is ready.");
}

function exportFullBackup() {
  const included = [...document.querySelectorAll("[data-backup-export]:checked")].map((input) => input.dataset.backupExport);
  if (!included.length) return showToast("Select at least one section to include in the backup.");
  const records = cleanData(JSON.parse(JSON.stringify(data)));
  const selected = new Set(included);
  const backupData = {};
  if (selected.has("stockItems")) {
    backupData.products = records.products.map(({ imageData, ...product }) => product);
  }
  if (selected.has("sales") || selected.has("purchases")) {
    backupData.transactions = records.transactions.filter((transaction) =>
      selected.has(transaction.kind === "Sale" ? "sales" : "purchases"),
    );
  }
  if (selected.has("movements")) backupData.movements = records.movements;
  if (selected.has("contacts")) backupData.contacts = records.contacts;
  if (selected.has("images")) {
    backupData.images = records.products
      .filter((product) => product.imageData)
      .map((product) => ({ productId: product.id, imageData: product.imageData }));
  }
  const backup = {
    app: "SM Inventory",
    formatVersion: 2,
    exportedAt: new Date().toISOString(),
    included,
    data: backupData,
  };
  const contents = `${JSON.stringify(backup, null, 2)}\n`;
  const filename = `sm-inventory-backup-${dateInputValue()}.json`;
  if (window.AndroidInventory) {
    if (!window.AndroidInventory.saveBackup(filename, contents)) {
      showToast("Couldn't save the backup to this device.");
      return;
    }
    showToast("Choose a safe location to save the backup.");
    return;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([contents], { type: "application/json;charset=utf-8" }));
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
  showToast(`Selected backup downloaded as ${filename}.`);
}

window.onBackupExportResult = (saved) => {
  showToast(saved ? "Backup saved successfully." : "Backup was not saved. Choose a location and try again.");
};

function validateBackupData(candidate, included, formatVersion) {
  const allCategories = backupCategories.map(([key]) => key);
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new Error("This file is not a valid SM Inventory backup.");
  }
  if (formatVersion === 1) included = allCategories;
  if (!Array.isArray(included) || !included.length || included.some((key) => !allCategories.includes(key))
      || new Set(included).size !== included.length) {
    throw new Error("Backup section information is invalid.");
  }
  const has = (key) => included.includes(key);
  for (const [key, property] of [["stockItems", "products"], ["contacts", "contacts"], ["movements", "movements"]]) {
    if (has(key) && candidate[property] !== undefined && !Array.isArray(candidate[property])) {
      throw new Error("This backup contains an invalid section.");
    }
  }
  if (has("stockItems") && !Array.isArray(candidate.products)) throw new Error("Backup is missing its stock items.");
  if (has("contacts") && !Array.isArray(candidate.contacts)) throw new Error("Backup is missing its contacts.");
  if ((has("sales") || has("purchases")) && !Array.isArray(candidate.transactions)) {
    throw new Error("Backup is missing its sales or purchases.");
  }
  if (has("images") && formatVersion === 2 && !Array.isArray(candidate.images)) {
    throw new Error("Backup is missing its tile images section.");
  }
  if (candidate.transactions !== undefined && !Array.isArray(candidate.transactions)) {
    throw new Error("Backup contains an invalid sales or purchases section.");
  }
  if (candidate.movements !== undefined && !Array.isArray(candidate.movements)) {
    throw new Error("Backup contains an invalid stock movements section.");
  }
  if (candidate.images !== undefined && !Array.isArray(candidate.images)) {
    throw new Error("Backup contains an invalid tile images section.");
  }
  const products = candidate.products || [];
  const contacts = candidate.contacts || [];
  const transactions = candidate.transactions || [];
  const movements = candidate.movements || [];
  const validText = (value) => typeof value === "string";
  const validId = (record) => record && typeof record === "object" && validText(record.id) && record.id.length > 0;
  const uniqueIds = (records) => {
    const ids = records.map((record) => record.id);
    return ids.every((id, index) => ids.indexOf(id) === index);
  };
  if (!products.every((product) => validId(product)
      && validText(product.name) && validText(product.sku) && validText(product.category)
      && Number.isInteger(product.stock) && product.stock >= 0
      && (product.piecesPerBox === undefined || (Number.isInteger(product.piecesPerBox) && product.piecesPerBox > 0))
      && (product.imageData === undefined || product.imageData === ""
        || (typeof product.imageData === "string" && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(product.imageData))))) {
    throw new Error("Backup contains an invalid stock item.");
  }
  if (!contacts.every((contact) => validId(contact) && validText(contact.name)
      && ["Supplier", "Customer"].includes(contact.type))) {
    throw new Error("Backup contains an invalid contact.");
  }
  if (!transactions.every((transaction) => validId(transaction)
      && ["Sale", "Purchase"].includes(transaction.kind)
      && validText(transaction.productId) && validText(transaction.contactId)
      && Number.isInteger(transaction.quantity) && transaction.quantity > 0
      && validText(transaction.date) && Number.isFinite(Date.parse(transaction.date))
      && (transaction.vehicleNumber === undefined || (validText(transaction.vehicleNumber) && transaction.vehicleNumber.length <= 40)))) {
    throw new Error("Backup contains an invalid sale or purchase record.");
  }
  if (!movements.every((movement) => validId(movement)
      && validText(movement.productId) && validText(movement.type)
      && Number.isInteger(movement.quantity)
      && validText(movement.date) && Number.isFinite(Date.parse(movement.date)))) {
    throw new Error("Backup contains an invalid stock movement.");
  }
  const inlineImages = products.filter((product) => typeof product.imageData === "string" && product.imageData)
    .map((product) => ({ productId: product.id, imageData: product.imageData }));
  const images = formatVersion === 1 ? inlineImages : (candidate.images || []);
  if (!images.every((image) => image && validText(image.productId) && image.productId.length > 0
      && typeof image.imageData === "string"
      && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(image.imageData))) {
    throw new Error("Backup contains an invalid tile image.");
  }
  if (!uniqueIds(products) || !uniqueIds(contacts) || !uniqueIds(transactions) || !uniqueIds(movements)
      || images.some((image, index) => images.findIndex((other) => other.productId === image.productId) !== index)) {
    throw new Error("Backup contains duplicate record IDs.");
  }
  const productsWithoutImages = products.map(({ imageData, ...product }) => product);
  const cleanRecords = cleanData({
    products: productsWithoutImages,
    contacts,
    transactions,
    movements,
  });
  return { ...cleanRecords, images, included };
}

async function importFullBackup(file) {
  if (!file) return;
  if (file.size > 100 * 1024 * 1024) return showToast("Backup file is too large to import (100 MB maximum).");
  try {
    const contents = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error("Could not read the selected backup file."));
      reader.readAsText(file);
    });
    const parsed = JSON.parse(contents);
    if (parsed?.app && parsed.app !== "SM Inventory") throw new Error("This backup was created by a different app.");
    const formatVersion = parsed?.formatVersion ?? 1;
    if (![1, 2].includes(formatVersion)) throw new Error("This backup format version is not supported.");
    const included = formatVersion === 1 ? backupCategories.map(([key]) => key) : parsed.included;
    const restored = validateBackupData(parsed?.data || parsed, included, formatVersion);
    const categoryOptions = restored.included.map((key) => {
      const [, label, description] = backupCategories.find(([category]) => category === key);
      return `<label class="backup-option"><input type="checkbox" name="backupCategory" value="${key}" checked><span><b>${label}</b><small>${description}</small></span></label>`;
    }).join("");
    const content = `<div class="detail-block"><span class="detail-icon">${icon("save", 20)}</span><b>Choose sections to import</b><small>${escapeHTML(file.name)}</small><p>All available sections are selected by default. A backup containing all six sections replaces the current inventory only when all six are selected; partial backups or imports merge matching records and keep records not present in the backup.</p></div><div class="backup-options backup-import-options">${categoryOptions}</div>`;
    openModal("Restore from backup", content, "Import selected sections", () => {
      const selected = [...document.querySelectorAll('input[name="backupCategory"]:checked')].map((input) => input.value);
      if (!selected.length) {
        showToast("Select at least one section to import.");
        return false;
      }
      const submit = document.querySelector("#modal-form button[type=\"submit\"]");
      submit.disabled = true;
      submit.textContent = "Importing…";
      void applyBackupData(restored, selected);
      return false;
    });
  } catch (error) {
    console.error("SM Inventory could not import the selected backup.", error);
    showToast(error.message || "Could not read this backup file.");
  }
}

function mergeBackupRecords(current, incoming) {
  const incomingById = new Map(incoming.map((record) => [record.id, record]));
  const existingIds = new Set(current.map((record) => record.id));
  const merged = current.map((record) => incomingById.has(record.id)
    ? { ...record, ...incomingById.get(record.id) }
    : record);
  return [...incoming.filter((record) => !existingIds.has(record.id)), ...merged];
}

async function applyBackupData(restored, selected) {
  try {
    await fileSaveQueue.catch(() => {});
    const allCategories = backupCategories.map(([key]) => key);
    const replaceAll = allCategories.every((key) => selected.includes(key) && restored.included.includes(key));
    const nextData = replaceAll
      ? { products: [], contacts: [], transactions: [], movements: [] }
      : cleanData(JSON.parse(JSON.stringify(data)));
    if (selected.includes("stockItems")) {
      nextData.products = replaceAll
        ? restored.products.map((product) => ({ ...product }))
        : mergeBackupRecords(nextData.products, restored.products);
    }
    if (selected.includes("contacts")) {
      nextData.contacts = replaceAll
        ? restored.contacts.map((contact) => ({ ...contact }))
        : mergeBackupRecords(nextData.contacts, restored.contacts);
    }
    if (selected.includes("movements")) {
      nextData.movements = replaceAll
        ? restored.movements.map((movement) => ({ ...movement }))
        : mergeBackupRecords(nextData.movements, restored.movements);
    }
    const transactionKinds = [];
    if (selected.includes("sales")) transactionKinds.push("Sale");
    if (selected.includes("purchases")) transactionKinds.push("Purchase");
    if (transactionKinds.length) {
      const transactions = replaceAll ? [] : nextData.transactions;
      const incoming = restored.transactions.filter((transaction) => transactionKinds.includes(transaction.kind));
      nextData.transactions = replaceAll
        ? incoming.map((transaction) => ({ ...transaction }))
        : mergeBackupRecords(transactions, incoming);
    }
    let unmatchedImages = 0;
    if (selected.includes("images")) {
      if (replaceAll) nextData.products.forEach((product) => delete product.imageData);
      const productsById = new Map(nextData.products.map((product) => [product.id, product]));
      for (const image of restored.images) {
        const product = productsById.get(image.productId);
        if (product) product.imageData = image.imageData;
        else unmatchedImages += 1;
      }
    }
    const savedAt = new Date();
    const snapshot = { ...JSON.parse(JSON.stringify(nextData)), _savedAt: savedAt.toISOString() };
    await writeDataFile(snapshot);
    data = nextData;
    localSavedAt = savedAt.getTime();
    hasLocalData = true;
    fileStorageReady = true;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(snapshot));
    } catch (error) {
      console.warn("SM Inventory could not update its browser backup after importing.", error);
    }
    document.querySelector("#modal-root").innerHTML = "";
    render();
    showToast(`${replaceAll ? "Full backup restored" : "Selected sections imported"} successfully.${unmatchedImages ? ` ${unmatchedImages} tile image${unmatchedImages === 1 ? "" : "s"} had no matching stock item and were skipped.` : ""}`);
  } catch (error) {
    console.error("SM Inventory could not save the imported backup.", error);
    const submit = document.querySelector("#modal-form button[type=\"submit\"]");
    if (submit) {
      submit.disabled = false;
      submit.textContent = "Import selected sections";
    }
    showToast(error.message || "Could not read this backup file.");
  }
}

function exportProducts() {
  exportExcel("sm-inventory-products.xls", "Products", [["Product", "Batch no.-", "Category", "Tile size", "Location", "In stock (pieces)", "Pieces per box", "Reorder point (pieces)"], ...data.products.map((item) => [item.name, item.sku, item.category, item.size || "", item.location || "", item.stock, piecesPerBox(item), item.reorder])]);
}

function exportReport() {
  exportExcel("sm-inventory-report.xls", "Transactions", [["Type", "Product", "Contact", "Quantity (pieces)", "Quantity (boxes + loose pcs)", "Vehicle number", "Date"], ...data.transactions.map((item) => [item.kind, productFor(item.productId)?.name || "", contactFor(item.contactId)?.name || "", item.quantity, formatStock(item.quantity, productFor(item.productId)), item.vehicleNumber || "", shortDate(item.date)])]);
}

function render() {
  document.body.dataset.theme = catalogMode ? "light" : theme;
  if (catalogMode) {
    document.querySelector("#app").innerHTML = catalogPage();
    bindCatalogEvents();
    return;
  }
  document.querySelector("#app").innerHTML = shell();
  bindEvents();
}

function bindCatalogEvents() {
  const rerender = () => render();
  document.querySelectorAll("[data-catalog-view]").forEach((button) => button.addEventListener("click", () => {
    const product = productFor(button.dataset.catalogView);
    if (product) openCatalogImageViewer(product, data.products.indexOf(product), button);
  }));
  document.querySelectorAll("[data-catalog-view]").forEach((button) => {
    const product = productFor(button.dataset.catalogView);
    const sizeLine = button.closest(".tile-design-card")?.querySelector(".tile-design-info > p");
    if (!product || !sizeLine) return;
    const stockLine = document.createElement("p");
    stockLine.className = "catalog-stock";
    const label = document.createElement("span");
    label.textContent = "Available stock";
    stockLine.append(label);
    const value = document.createElement("b");
    value.textContent = formatStock(product.stock, product);
    stockLine.append(value);
    sizeLine.after(stockLine);
  });
  const catalogCards = [...document.querySelectorAll(".tile-design-card")];
  const catalogCount = document.querySelector(".tile-catalog-count");
  const catalogEmpty = document.querySelector(".tile-catalog-empty");
  document.querySelector("#catalog-search").addEventListener("input", (event) => {
    const input = event.currentTarget;
    const searchTerm = input.value.trim();
    if (searchTerm === CATALOG_ACCESS_CODE) {
      catalogMode = false;
      page = "Dashboard";
      catalogQuery = "";
      catalogCategory = "";
      catalogSize = "";
      query = "";
      render();
      return;
    }
    catalogQuery = input.value;
    const normalizedTerm = searchTerm.toLocaleLowerCase();
    const category = document.querySelector("#catalog-category-filter").value;
    const size = document.querySelector("#catalog-size-filter").value;
    let visibleCount = 0;
    for (const card of catalogCards) {
      const visible = card.dataset.catalogSearch.includes(normalizedTerm)
        && (!category || card.dataset.catalogCategory === category)
        && (!size || card.dataset.catalogSize === size);
      card.hidden = !visible;
      if (visible) visibleCount += 1;
    }
    catalogCount.textContent = `${visibleCount} ${visibleCount === 1 ? "design" : "designs"}`;
    catalogEmpty.hidden = visibleCount > 0;
  });
  document.querySelector("#catalog-category-filter").addEventListener("change", (event) => {
    catalogCategory = event.currentTarget.value;
    rerender();
  });
  document.querySelector("#catalog-size-filter").addEventListener("change", (event) => {
    catalogSize = event.currentTarget.value;
    rerender();
  });
  document.querySelectorAll("[data-catalog-image]").forEach((button) => button.addEventListener("click", () => {
    document.querySelector(`[data-catalog-file="${CSS.escape(button.dataset.catalogImage)}"]`)?.click();
  }));
  document.querySelectorAll("[data-catalog-file]").forEach((input) => input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    const product = productFor(input.dataset.catalogFile);
    if (!product) return;
    try {
      product.imageData = await prepareCatalogUpload(file);
      save();
      render();
      showToast("Tile design image updated.");
    } catch (error) {
      showToast(error.message || "Could not update the tile image.");
    }
  }));
  document.querySelectorAll("[data-catalog-remove-image]").forEach((button) => button.addEventListener("click", () => {
    const product = productFor(button.dataset.catalogRemoveImage);
    if (!product) return;
    delete product.imageData;
    save();
    render();
    showToast("Tile image removed.");
  }));
  document.querySelectorAll("[data-catalog-share]").forEach((button) => button.addEventListener("click", async () => {
    await shareCatalogProduct(button.dataset.catalogShare);
  }));
  document.querySelector('[data-action="catalog-share-all"]').addEventListener("click", async () => {
    try {
      await shareCatalogOnWhatsApp();
    } catch (error) {
      showToast(error.message || "Could not prepare the catalog PDF.");
    }
  });
}

async function shareCatalogProduct(productId) {
  const product = productFor(productId);
  if (!product) return;
  try {
    await shareTileOnWhatsApp(product, data.products.indexOf(product));
  } catch (error) {
    showToast(error.message || "Could not prepare the image share.");
  }
}

function refreshCloudPage() {
  if (!catalogMode && page === "Cloud sync") render();
}

function clearCloudDirtyFlag() {
  cloudLocalDirty = false;
  try {
    localStorage.removeItem("sm-cloud-pending-v1");
  } catch (error) {
    console.warn("SM Inventory could not clear its cloud sync status.", error);
  }
}

function persistCloudState() {
  if (!cloudUser?.uid) return;
  try {
    localStorage.setItem(`sm-cloud-state-v1-${cloudUser.uid}`, JSON.stringify({
      revision: cloudRevision,
      syncId: cloudSyncId,
    }));
  } catch (error) {
    console.warn("SM Inventory could not save its cloud sync checkpoint.", error);
  }
}

function markCloudDataDirty() {
  if (!cloudUser) return;
  cloudLocalDirty = true;
  cloudLocalRevision += 1;
  try {
    localStorage.setItem("sm-cloud-pending-v1", cloudUser.uid);
  } catch (error) {
    console.warn("SM Inventory could not persist its cloud sync status.", error);
  }
  cloudStatus = navigator.onLine ? "Changes waiting to sync" : "Offline — changes saved on this device";
  clearTimeout(cloudSyncTimer);
  cloudSyncTimer = setTimeout(flushCloudInventory, 700);
  refreshCloudPage();
}

async function applyCloudInventory(record) {
  cloudApplyingRemote = true;
  try {
    data = cleanData(record.data);
    save();
  } finally {
    cloudApplyingRemote = false;
  }
  cloudRevision = record.revision;
  cloudSyncId = record.syncId;
  persistCloudState();
  cloudLinked = true;
  cloudDecision = null;
  clearCloudDirtyFlag();
  cloudStatus = "Up to date";
  render();
  showToast("Shared inventory loaded on this device.");
}

function startCloudInventoryListener() {
  if (!cloudUser?.emailVerified || !window.SMCloudSync) return;
  if (cloudUnsubscribe) return;
  cloudStatus = "Checking shared inventory…";
  try {
    cloudUnsubscribe = window.SMCloudSync.observeInventory((record) => {
      if (!record) {
        if (!cloudLinked && !cloudWriteInProgress) {
          cloudRevision = 0;
          cloudSyncId = "";
          cloudDecision = { type: "empty" };
          cloudStatus = "No shared inventory yet";
          refreshCloudPage();
        } else if (cloudLinked && !cloudWriteInProgress) {
          cloudLinked = false;
          cloudRevision = 0;
          cloudSyncId = "";
          persistCloudState();
          cloudDecision = { type: cloudLocalDirty ? "conflict" : "empty" };
          cloudStatus = "Shared inventory is missing — choose a copy";
          refreshCloudPage();
        }
        return;
      }
      if (cloudWriteInProgress) {
        cloudRevision = record.revision;
        cloudSyncId = record.syncId;
        return;
      }
      if (!cloudLinked) {
        cloudRevision = record.revision;
        cloudSyncId = record.syncId;
        cloudDecision = { type: "existing", remote: record };
        cloudStatus = cloudLocalDirty ? "Local changes need a choice" : "Choose which inventory to use";
        refreshCloudPage();
        return;
      }
      if (record.syncId === cloudSyncId) {
        cloudRevision = record.revision;
        persistCloudState();
        if (!cloudLocalDirty) cloudStatus = "Up to date";
        else if (!cloudWriteInProgress) setTimeout(flushCloudInventory, 0);
        refreshCloudPage();
        return;
      }
      if (cloudLocalDirty) {
        cloudRevision = record.revision;
        cloudDecision = { type: "conflict", remote: record };
        cloudStatus = "Changes on another device — choose a copy";
        refreshCloudPage();
        return;
      }
      applyCloudInventory(record).catch((error) => {
        console.error("SM Inventory could not apply the shared cloud records.", error);
        cloudStatus = error.message || "Could not load the shared inventory";
        showToast(cloudStatus);
        refreshCloudPage();
      });
    }, (error) => {
      console.error("SM Inventory cloud sync listener failed.", error);
      cloudStatus = error.message || "Cloud connection failed";
      refreshCloudPage();
    });
  } catch (error) {
    cloudStatus = error.message || "Could not start cloud sync";
    refreshCloudPage();
  }
  refreshCloudPage();
}

async function writeLocalInventoryToCloud() {
  if (!cloudUser?.emailVerified || !window.SMCloudSync || !navigator.onLine) {
    cloudStatus = navigator.onLine ? "Sign in and verify your email to sync" : "Offline — changes remain on this device";
    refreshCloudPage();
    return;
  }
  cloudWriteInProgress = true;
  cloudLinked = true;
  cloudDecision = null;
  cloudStatus = "Uploading inventory…";
  refreshCloudPage();
  const startingLocalRevision = cloudLocalRevision;
  try {
    const result = await window.SMCloudSync.saveInventory(JSON.parse(JSON.stringify(data)), cloudRevision);
    cloudRevision = result.revision;
    cloudSyncId = result.syncId;
    persistCloudState();
    cloudLinked = true;
    if (cloudLocalRevision === startingLocalRevision) {
      clearCloudDirtyFlag();
      cloudStatus = "Up to date";
    } else {
      cloudStatus = "More changes waiting to sync";
    }
  } catch (error) {
    console.error("SM Inventory could not sync the local inventory.", error);
    if (error.code === "cloud-conflict") {
      try {
        const remote = await window.SMCloudSync.readInventory();
        cloudRevision = remote?.revision || 0;
        cloudSyncId = remote?.syncId || "";
        cloudDecision = remote ? { type: "conflict", remote } : { type: "empty" };
        cloudStatus = "Changes on another device — choose a copy";
      } catch (readError) {
        cloudStatus = readError.message || "Could not read the shared inventory";
        showToast(cloudStatus);
      }
    } else {
      cloudStatus = error.message || "Cloud sync failed — local data is safe";
      showToast(cloudStatus);
    }
  } finally {
    cloudWriteInProgress = false;
    if (cloudLocalDirty && cloudLinked && !cloudDecision && cloudLocalRevision !== startingLocalRevision) {
      clearTimeout(cloudSyncTimer);
      cloudSyncTimer = setTimeout(flushCloudInventory, 700);
    }
    refreshCloudPage();
  }
}

async function flushCloudInventory() {
  if (!cloudLinked || !cloudUser?.emailVerified || !cloudLocalDirty || cloudDecision || cloudWriteInProgress) return;
  if (!navigator.onLine) {
    cloudStatus = "Offline — changes saved on this device";
    refreshCloudPage();
    return;
  }
  await writeLocalInventoryToCloud();
}

async function chooseCloudInventory() {
  const record = cloudDecision?.remote || await window.SMCloudSync.readInventory();
  if (!record) {
    cloudDecision = { type: "empty" };
    cloudStatus = "No shared inventory yet";
    refreshCloudPage();
    return;
  }
  await applyCloudInventory(record);
}

async function chooseLocalInventory() {
  const remote = cloudDecision?.remote;
  cloudRevision = remote?.revision || 0;
  cloudSyncId = remote?.syncId || "";
  cloudLocalDirty = true;
  try {
    localStorage.setItem("sm-cloud-pending-v1", cloudUser.uid);
  } catch (error) {
    console.warn("SM Inventory could not persist its cloud sync status.", error);
  }
  await writeLocalInventoryToCloud();
}

function initializeCloudSync() {
  if (!window.SMCloudSync) {
    cloudStatus = "Cloud sync service is unavailable";
    return;
  }
  if (!window.SMCloudSync.configured) {
    cloudStatus = "Firebase setup is required";
    return;
  }
  if (cloudAuthUnsubscribe) return;
  cloudAuthUnsubscribe = window.SMCloudSync.onAuthStateChanged((user) => {
    const previousUid = cloudUser?.uid;
    cloudUser = user;
    if (!user) {
      cloudUnsubscribe?.();
      cloudUnsubscribe = null;
      cloudLinked = false;
      cloudDecision = null;
      cloudStatus = window.SMCloudSync.error() || "Not signed in";
      refreshCloudPage();
      return;
    }
    if (previousUid !== user.uid) {
      try {
        cloudLocalDirty = localStorage.getItem("sm-cloud-pending-v1") === user.uid;
        const savedState = JSON.parse(localStorage.getItem(`sm-cloud-state-v1-${user.uid}`) || "null");
        if (savedState && Number.isInteger(savedState.revision) && savedState.revision >= 0
            && (typeof savedState.syncId === "string" || savedState.syncId === "")) {
          cloudRevision = savedState.revision;
          cloudSyncId = savedState.syncId;
          cloudLinked = Boolean(savedState.syncId);
        } else {
          cloudRevision = 0;
          cloudSyncId = "";
          cloudLinked = false;
        }
      } catch (error) {
        cloudLocalDirty = false;
        cloudRevision = 0;
        cloudSyncId = "";
        cloudLinked = false;
      }
      cloudUnsubscribe?.();
      cloudUnsubscribe = null;
      cloudLinked = false;
      cloudDecision = null;
    }
    if (!user.emailVerified || !user.providerData?.some((provider) => provider.providerId === "google.com")) {
      cloudUnsubscribe?.();
      cloudUnsubscribe = null;
      cloudStatus = "Sign in with Google to enable cloud sync";
      refreshCloudPage();
      return;
    }
    cloudStatus = "Signed in — checking your inventory";
    startCloudInventoryListener();
  });
}

function bindCloudEvents() {
  document.querySelectorAll("[data-cloud-action]").forEach((button) => button.addEventListener("click", async () => {
    const action = button.dataset.cloudAction;
    button.disabled = true;
    try {
      if (action === "google-sign-in") {
        await window.SMCloudSync.signInWithGoogle();
      } else if (action === "sign-out") {
        await window.SMCloudSync.signOut();
      } else if (action === "use-cloud") {
        await chooseCloudInventory();
      } else if (action === "upload-local") {
        await chooseLocalInventory();
      } else if (action === "sync-now") {
        if (cloudDecision) {
          showToast("Choose which inventory to keep before syncing.");
        } else if (!cloudLinked) {
          startCloudInventoryListener();
        } else {
          markCloudDataDirty();
          await flushCloudInventory();
        }
      }
    } catch (error) {
      console.error("SM Inventory cloud action failed.", error);
      cloudStatus = error.message || "Cloud action failed";
      showToast(cloudStatus);
    } finally {
      button.disabled = false;
      refreshCloudPage();
    }
  }));
}

async function initializeStorage() {
  const isStandalonePwa = document.querySelector('meta[name="sm-pwa-client-storage"]')?.content === "true"
    || new URLSearchParams(location.search).get("pwa") === "1"
    || window.navigator.standalone === true
    || Boolean(window.matchMedia?.("(display-mode: standalone)").matches);
  if (!window.AndroidInventory && isStandalonePwa) {
    fileStorageReady = false;
    if (!hasLocalData) save();
    initializeCloudSync();
    startCloudInventoryListener();
    render();
    return;
  }
  try {
    let savedFile;
    if (window.AndroidInventory) {
      const contents = window.AndroidInventory.readData();
      savedFile = contents ? { exists: true, data: JSON.parse(contents) } : { exists: false };
      if (savedFile.data?._storageError) throw new Error(savedFile.data._storageError);
    } else {
      const response = await fetch("/api/data", { cache: "no-store" });
      if (!response.ok) throw new Error(`Data file could not be loaded (${response.status}).`);
      savedFile = await response.json();
    }
    if (savedFile.exists) {
      const fileSavedAt = Date.parse(savedFile.data._savedAt) || 0;
      if (hasLocalData && localSavedAt > fileSavedAt) {
        const latestLocal = { ...JSON.parse(JSON.stringify(data)), _savedAt: new Date(localSavedAt).toISOString() };
        await writeDataFile(latestLocal);
      } else {
        data = cleanData(savedFile.data);
        localSavedAt = fileSavedAt;
        try {
          localStorage.setItem(STORE_KEY, JSON.stringify({ ...data, ...(localSavedAt ? { _savedAt: new Date(localSavedAt).toISOString() } : {}) }));
        } catch (error) {
          console.warn("SM Inventory could not update its browser backup.", error);
        }
        const cleanedFile = { ...JSON.parse(JSON.stringify(data)), _savedAt: savedFile.data._savedAt || new Date().toISOString() };
        if (JSON.stringify(savedFile.data) !== JSON.stringify(cleanedFile)) await writeDataFile(cleanedFile);
      }
    } else {
      localSavedAt = localSavedAt || Date.now();
      const initialFile = { ...JSON.parse(JSON.stringify(data)), _savedAt: new Date(localSavedAt).toISOString() };
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(initialFile));
      } catch (error) {
        console.warn("SM Inventory could not update its browser backup.", error);
      }
      await writeDataFile(initialFile);
    }
    fileStorageReady = true;
  } catch (error) {
    console.error("SM Inventory could not load or initialize its plain-text data file.", error);
    fileStorageReady = false;
    showToast(hasLocalData
      ? "Data file unavailable. Existing browser records are loaded, but changes cannot be saved to file."
      : "Data file unavailable. Changes may only be saved in this browser.");
  }
  initializeCloudSync();
  startCloudInventoryListener();
  render();
}

function selectTheme(selectedTheme) {
  if (!allowedThemes.includes(selectedTheme)) return;
  theme = selectedTheme;
  document.body.dataset.theme = theme;
  try {
    localStorage.setItem("sm-inventory-theme", theme);
  } catch (error) {
    console.warn("SM Inventory could not save the selected theme.", error);
    showToast("Theme changed, but couldn't be saved for next time.");
  }
  render();
}

function bindEvents() {
  bindCloudEvents();
  document.querySelectorAll("[data-theme-option]").forEach((button) => button.addEventListener("click", () => selectTheme(button.dataset.themeOption)));
  document.querySelectorAll("[data-page]").forEach((button) => button.addEventListener("click", (event) => {
    event.preventDefault();
    page = button.dataset.page;
    query = "";
    categoryFilter = "";
    sizeFilter = "";
    transactionDateFilter = "";
    render();
  }));
  document.querySelectorAll("[data-action]").forEach((button) => button.addEventListener("click", (event) => {
    event.preventDefault();
    handleAction(button.dataset.action, button.dataset.id);
  }));
  document.querySelector("#backup-file-input")?.addEventListener("change", (event) => {
    const input = event.currentTarget;
    importFullBackup(input.files?.[0]);
    input.value = "";
  });
  document.querySelectorAll("#table-search").forEach((input) => input.addEventListener("input", () => {
    query = input.value;
    const position = input.selectionStart;
    render();
    const replacement = document.querySelector("#table-search");
    replacement?.focus();
    replacement?.setSelectionRange(position, position);
  }));
  document.querySelector("#category-filter")?.addEventListener("change", (event) => {
    categoryFilter = event.currentTarget.value;
    render();
  });
  document.querySelector("#size-filter")?.addEventListener("change", (event) => {
    sizeFilter = event.currentTarget.value;
    render();
  });
  document.querySelector("#transaction-date-filter")?.addEventListener("change", (event) => {
    transactionDateFilter = event.currentTarget.value;
    render();
  });
  const bindProductSearch = (selector, update) => {
    document.querySelector(selector)?.addEventListener("input", (event) => {
      const input = event.currentTarget;
      const position = input.selectionStart;
      update(input.value);
      render();
      const replacement = document.querySelector(selector);
      replacement?.focus();
      replacement?.setSelectionRange(position, position);
    });
  };
  const globalSearch = document.querySelector("#global-search");
  const searchWrap = globalSearch.closest(".global-search");
  const openMobileSearch = () => {
    if (!window.matchMedia("(max-width: 620px)").matches || searchOpen) return;
    searchOpen = true;
    render();
    document.querySelector("#global-search")?.focus();
  };
  searchWrap.addEventListener("click", openMobileSearch);
  searchWrap.addEventListener("keydown", (event) => {
    if (event.target === searchWrap && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      openMobileSearch();
    }
  });
  globalSearch.addEventListener("input", () => {
    const position = globalSearch.selectionStart;
    query = globalSearch.value;
    if (page !== "Products" && page !== "Contacts" && page !== "Sales" && page !== "Purchases") page = "Products";
    const currentPage = page;
    render();
    const replacement = document.querySelector("#global-search");
    replacement?.focus();
    replacement?.setSelectionRange(position, position);
    if (currentPage === "Products" || currentPage === "Contacts" || currentPage === "Sales" || currentPage === "Purchases") {
      const tableSearch = document.querySelector("#table-search");
      if (tableSearch) tableSearch.value = query;
    }
  });
}

function handleKeyboard(event) {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    if (window.matchMedia("(max-width: 620px)").matches && !searchOpen) {
      searchOpen = true;
      render();
    }
    document.querySelector("#global-search")?.focus();
  }
  if (event.key === "Escape") {
    const viewer = document.querySelector(".catalog-image-viewer");
    if (viewer) {
      viewer.remove();
      document.querySelector("[data-catalog-view]")?.focus();
      return;
    }
    const modal = document.querySelector("#modal-root");
    if (modal.firstElementChild) modal.innerHTML = "";
    else if (searchOpen) { searchOpen = false; query = ""; render(); }
  }
}

function handleAction(action, id) {
  if (action === "add-product") openProductForm();
  else if (action === "edit-product") openProductForm(productFor(id));
  else if (action === "add-contact") openContactForm();
  else if (action === "new-sale") openTransactionForm("Sale");
  else if (action === "sample-sale") openSampleSaleForm();
  else if (action === "new-purchase") openTransactionForm("Purchase");
  else if (action === "adjust-stock") openAdjustmentForm();
  else if (action === "restock-product") openTransactionForm("Purchase", id);
  else if (action === "export-products") exportProducts();
  else if (action === "export-report") exportReport();
  else if (action === "export-backup") exportFullBackup();
  else if (action === "import-backup") document.querySelector("#backup-file-input")?.click();
  else if (action === "export-stock") exportExcel("sm-inventory-stock-movements.xls", "Stock movements", [["Product", "Batch no.-", "Movement", "Quantity (pieces)", "Note", "Date"], ...(data.movements || []).map((item) => [productFor(item.productId)?.name || "", productFor(item.productId)?.sku || "", item.type, item.quantity, item.note, shortDate(item.date)])]);
  else if (action === "category-filter") showToast("Use search to find a product by category.");
  else if (action === "notifications") {
    const count = data.products.filter((product) => product.stock <= product.reorder).length;
    showToast(count ? `${count} product${count === 1 ? "" : "s"} at or below reorder level.` : "All products are above their reorder level.");
  } else if (action === "help") showToast("Add products, then record sales or purchases to keep stock up to date.");
  else if (action === "profile-menu") showToast("You're signed in as the Tiles Stock Management owner.");
  else if (action === "catalog-home") {
    catalogMode = true;
    catalogQuery = "";
    catalogCategory = "";
    catalogSize = "";
    render();
  }
  else if (action === "close-modal") document.querySelector("#modal-root").innerHTML = "";
  else if (action === "product-menu") showContextMenu(id, "product");
  else if (action === "contact-menu") showContextMenu(id, "contact");
  else if (action === "transaction-menu") showTransactionDetails(id);
}

function showContextMenu(id, type) {
  const item = type === "product" ? productFor(id) : contactFor(id);
  if (!item) return;
  const content = type === "product"
    ? `<div class="detail-block"><span class="detail-icon">${icon("box", 20)}</span><b>${escapeHTML(item.name)}</b><small>Batch no.- ${escapeHTML(item.sku)} · ${escapeHTML(item.category)}</small><p>${escapeHTML(item.size || "Tile size not set")}<br>Location: ${escapeHTML(item.location || "Not set")}<br>${formatStock(item.stock, item)}<br>${item.stock} pieces total · ${piecesPerBox(item)} pieces per box</p></div>`
    : `<div class="detail-block"><span class="detail-icon">${icon("users", 20)}</span><b>${escapeHTML(item.name)}</b><small>${escapeHTML(item.type)}</small></div>`;
  openModal(type === "product" ? "Product details" : "Contact details", content, "Done", () => true);
  if (type === "product") {
    const footer = document.querySelector(".modal-footer");
    footer.insertAdjacentHTML("afterbegin", `<button type="button" class="button button-danger" data-delete-product="${id}">Delete</button><button type="button" class="button button-secondary" data-edit-product="${id}">Edit product</button>`);
    footer.querySelector(`[data-edit-product="${id}"]`).addEventListener("click", () => openProductForm(productFor(id)));
    footer.querySelector(`[data-delete-product="${id}"]`).addEventListener("click", () => {
      if (!confirm(`Delete ${item.name}? Historical transactions will remain in your records.`)) return;
      data.products = data.products.filter((product) => product.id !== id);
      save(); document.querySelector("#modal-root").innerHTML = ""; render(); showToast("Product deleted.");
    });
  } else {
    const footer = document.querySelector(".modal-footer");
    footer.insertAdjacentHTML("afterbegin", `<button type="button" class="button button-danger" data-delete-contact="${id}">Delete</button>`);
    footer.querySelector(`[data-delete-contact="${id}"]`).addEventListener("click", () => {
      if (data.transactions.some((item) => item.contactId === id)) return showToast("This contact is linked to transactions and can't be deleted.");
      if (!confirm(`Delete ${item.name}?`)) return;
      data.contacts = data.contacts.filter((contact) => contact.id !== id);
      save(); document.querySelector("#modal-root").innerHTML = ""; render(); showToast("Contact deleted.");
    });
  }
}

function showTransactionDetails(id) {
  const item = data.transactions.find((transaction) => transaction.id === id);
  if (!item) return;
  const product = productFor(item.productId);
  const contact = contactFor(item.contactId);
  const transactionLabel = item.sampleSale ? "Sales Multiple" : item.kind;
  const content = `<div class="detail-block"><span class="detail-icon">${icon(item.kind === "Sale" ? "cart" : "receipt", 20)}</span><b>${escapeHTML(transactionLabel)}${product ? ` · ${escapeHTML(product.name)}` : ""}</b><small>${escapeHTML(contact?.name || "Contact not found")} · ${shortDate(item.date)}${item.kind === "Sale" && item.vehicleNumber ? ` · Vehicle ${escapeHTML(item.vehicleNumber)}` : ""}</small><p>${product?.size ? `${escapeHTML(product.size)} · ` : ""}${escapeHTML(formatStock(item.quantity, product))} (${item.quantity} pcs)</p></div>`;
  openModal("Transaction details", content, "Done", () => true);
  const footer = document.querySelector(".modal-footer");
  footer.insertAdjacentHTML("afterbegin", `<button type="button" class="button button-danger" data-delete-transaction="${escapeHTML(id)}">Delete entry</button><button type="button" class="button button-secondary" data-edit-transaction="${escapeHTML(id)}">Edit entry</button>`);
  footer.querySelector(`[data-edit-transaction="${CSS.escape(id)}"]`).addEventListener("click", () => openTransactionForm(item.kind, "", item));
  footer.querySelector(`[data-delete-transaction="${CSS.escape(id)}"]`).addEventListener("click", () => deleteTransaction(item));
}

function deleteTransaction(transaction) {
  const product = productFor(transaction.productId);
  const stockChange = transaction.kind === "Sale" ? transaction.quantity : -transaction.quantity;
  if (product && product.stock + stockChange < 0) {
    return showToast(`This purchase can't be deleted because ${product.name} no longer has enough stock.`);
  }
  const productName = product?.name || "this transaction";
  if (!confirm(`Delete this ${transaction.kind.toLowerCase()} entry for ${productName}? Stock will be corrected and the history retained.`)) return;
  if (product && stockChange !== 0) {
    product.stock += stockChange;
    addMovement(product.id, stockChange, `${transaction.kind} deleted · stock correction`, transaction.kind);
  }
  data.transactions = data.transactions.filter((item) => item.id !== transaction.id);
  save();
  document.querySelector("#modal-root").innerHTML = "";
  render();
  showToast(`${transaction.kind} deleted and stock corrected.`);
}

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch((error) => console.warn("Offline support could not be enabled.", error)));
}

document.addEventListener("keydown", handleKeyboard);
window.addEventListener("online", () => {
  retryFileSave();
  flushCloudInventory();
});
catalogMode = true;
initializeStorage();
