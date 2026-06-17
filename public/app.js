const STORAGE_KEY = "flight-radar-auto-v1";

const DEFAULT_SETTINGS = {
  origins: "GVA,ZRH,BSL,LYS,CDG,ORY",
  maxPrice: 900,
  duration: "",
  verifyLimit: 10,
  nonStop: false,
};

const state = loadState();

const els = {
  scanBtn: document.querySelector("#scanBtn"),
  exportBtn: document.querySelector("#exportBtn"),
  clearBtn: document.querySelector("#clearBtn"),
  sortSelect: document.querySelector("#sortSelect"),
  settingsForm: document.querySelector("#settingsForm"),
  originsInput: document.querySelector("#originsInput"),
  maxPriceInput: document.querySelector("#maxPriceInput"),
  durationInput: document.querySelector("#durationInput"),
  verifyLimitInput: document.querySelector("#verifyLimitInput"),
  nonStopInput: document.querySelector("#nonStopInput"),
  dealsList: document.querySelector("#dealsList"),
  logList: document.querySelector("#logList"),
  dealTemplate: document.querySelector("#dealTemplate"),
  bestPrice: document.querySelector("#bestPrice"),
  dealCount: document.querySelector("#dealCount"),
  verifiedCount: document.querySelector("#verifiedCount"),
  lastScan: document.querySelector("#lastScan"),
  statusPill: document.querySelector("#statusPill"),
  setupNotice: document.querySelector("#setupNotice"),
};

hydrateSettingsForm();
render();
animateRadar();

els.scanBtn.addEventListener("click", () => runAutoScan(true));
els.exportBtn.addEventListener("click", exportData);
els.clearBtn.addEventListener("click", clearData);
els.sortSelect.addEventListener("change", render);
els.settingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  state.settings = readSettingsForm();
  saveState();
  runAutoScan(true);
});

runAutoScan(false);

async function runAutoScan(manual) {
  const settings = state.settings || DEFAULT_SETTINGS;
  setBusy("Scan auto en cours");
  els.setupNotice.classList.remove("show");

  try {
    const params = new URLSearchParams({
      origins: settings.origins,
      maxPrice: String(settings.maxPrice || ""),
      duration: settings.duration || "",
      verifyLimit: String(settings.verifyLimit ?? 10),
      nonStop: settings.nonStop ? "true" : "false",
      currency: "EUR",
    });

    const res = await fetch(`/.netlify/functions/auto-scan?${params.toString()}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.message || body.error || "Scan impossible");

    state.deals = body.deals || [];
    state.meta = body.meta || {};
    state.lastScanAt = new Date().toISOString();
    addLog(`${state.deals.length} destination(s), ${state.deals.filter((d) => d.verified).length} prix verifie(s)`);
    saveState();
    render();
    setReady("Scan termine");
  } catch (error) {
    const message = String(error.message || error);
    if (message.includes("AMADEUS_CLIENT")) els.setupNotice.classList.add("show");
    addLog(message);
    saveState();
    render();
    setError("Erreur");
    if (!manual && state.deals.length) setReady("Derniers resultats");
  }
}

function render() {
  renderStats();
  renderDeals();
  renderLogs();
}

function renderStats() {
  const deals = state.deals || [];
  const best = deals.reduce((min, deal) => Math.min(min, deal.price || Number.POSITIVE_INFINITY), Number.POSITIVE_INFINITY);
  els.bestPrice.textContent = Number.isFinite(best) ? `${Math.round(best)} EUR` : "-";
  els.dealCount.textContent = String(deals.length);
  els.verifiedCount.textContent = String(deals.filter((deal) => deal.verified).length);
  els.lastScan.textContent = state.lastScanAt ? formatTime(state.lastScanAt) : "-";
}

function renderDeals() {
  els.dealsList.innerHTML = "";
  const deals = sortDeals(state.deals || []);

  if (!deals.length) {
    els.dealsList.innerHTML = `<div class="empty">Le radar va charger les destinations automatiquement.</div>`;
    return;
  }

  for (const deal of deals) {
    const node = els.dealTemplate.content.firstElementChild.cloneNode(true);
    node.classList.toggle("verified", Boolean(deal.verified));
    node.querySelector(".route").textContent = `${deal.origin} -> ${deal.destination} · ${deal.source || "Amadeus"}`;
    node.querySelector("h4").textContent = deal.destinationName || deal.destination;
    node.querySelector(".price").textContent = `${Math.round(deal.price)} ${deal.currency || "EUR"}`;
    const kind = node.querySelector(".kind");
    kind.textContent = deal.verified ? "Prix temps reel" : "Prix cache Amadeus";
    kind.classList.toggle("verified", Boolean(deal.verified));
    node.querySelector(".dates").textContent = formatTripDates(deal);
    node.querySelector(".trip").textContent = deal.tripDays ? `${deal.tripDays} jours` : "Duree variable";
    node.querySelector(".airline").textContent = deal.airline || "Compagnie non precisee";
    node.querySelector(".google").href = googleFlightsUrl(deal);
    const source = node.querySelector(".source");
    source.href = deal.flightOffersLink || googleFlightsUrl(deal);
    source.style.display = deal.flightOffersLink ? "" : "none";
    els.dealsList.appendChild(node);
  }
}

function renderLogs() {
  els.logList.innerHTML = "";
  if (!state.logs.length) {
    els.logList.innerHTML = `<div class="empty">Aucune activite.</div>`;
    return;
  }
  for (const log of state.logs.slice(0, 8)) {
    const row = document.createElement("div");
    row.className = "log-row";
    row.textContent = `${formatTime(log.at)} · ${log.text}`;
    els.logList.appendChild(row);
  }
}

function sortDeals(deals) {
  const mode = els.sortSelect.value;
  return [...deals].sort((a, b) => {
    if (mode === "verified") return Number(b.verified) - Number(a.verified) || a.price - b.price;
    if (mode === "origin") return `${a.origin}${a.destination}`.localeCompare(`${b.origin}${b.destination}`);
    if (mode === "date") return String(a.departureDate || "").localeCompare(String(b.departureDate || ""));
    return a.price - b.price;
  });
}

function hydrateSettingsForm() {
  const settings = state.settings || DEFAULT_SETTINGS;
  els.originsInput.value = settings.origins;
  els.maxPriceInput.value = settings.maxPrice;
  els.durationInput.value = settings.duration || "";
  els.verifyLimitInput.value = settings.verifyLimit ?? 10;
  els.nonStopInput.checked = Boolean(settings.nonStop);
}

function readSettingsForm() {
  return {
    origins: els.originsInput.value.trim() || DEFAULT_SETTINGS.origins,
    maxPrice: Number(els.maxPriceInput.value || DEFAULT_SETTINGS.maxPrice),
    duration: els.durationInput.value,
    verifyLimit: Number(els.verifyLimitInput.value || 0),
    nonStop: els.nonStopInput.checked,
  };
}

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && Array.isArray(saved.deals)) return saved;
  } catch {}
  return { settings: DEFAULT_SETTINGS, deals: [], logs: [] };
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function addLog(text) {
  state.logs.unshift({ at: new Date().toISOString(), text });
  state.logs = state.logs.slice(0, 40);
}

function setBusy(text) {
  els.statusPill.className = "status-pill busy";
  els.statusPill.lastChild.textContent = ` ${text}`;
}

function setReady(text) {
  els.statusPill.className = "status-pill";
  els.statusPill.lastChild.textContent = ` ${text}`;
}

function setError(text) {
  els.statusPill.className = "status-pill error";
  els.statusPill.lastChild.textContent = " " + text;
}

function exportData() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `flight-radar-auto-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
}

function clearData() {
  if (!confirm("Effacer les resultats locaux ?")) return;
  state.deals = [];
  state.logs = [];
  state.lastScanAt = null;
  saveState();
  render();
}

function googleFlightsUrl(deal) {
  const query = encodeURIComponent(`Flights ${deal.origin} to ${deal.destination} ${deal.departureDate || ""}`);
  return `https://www.google.com/travel/flights?q=${query}`;
}

function formatTripDates(deal) {
  if (!deal.departureDate) return "Dates flexibles";
  const dep = formatDate(deal.departureDate);
  if (!deal.returnDate) return dep;
  return `${dep} - ${formatDate(deal.returnDate)}`;
}

function formatDate(value) {
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short" }).format(new Date(value));
}

function formatTime(value) {
  return new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function animateRadar() {
  const canvas = document.querySelector("#radarCanvas");
  const ctx = canvas.getContext("2d");
  let angle = 0;

  function draw() {
    const size = canvas.width;
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = "rgba(54, 212, 191, 0.35)";
    ctx.lineWidth = 1;
    [18, 30, 42].forEach((radius) => {
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, radius, 0, Math.PI * 2);
      ctx.stroke();
    });
    ctx.beginPath();
    ctx.moveTo(size / 2, 8);
    ctx.lineTo(size / 2, size - 8);
    ctx.moveTo(8, size / 2);
    ctx.lineTo(size - 8, size / 2);
    ctx.stroke();

    const x = size / 2 + Math.cos(angle) * 41;
    const y = size / 2 + Math.sin(angle) * 41;
    const gradient = ctx.createLinearGradient(size / 2, size / 2, x, y);
    gradient.addColorStop(0, "rgba(54, 212, 191, 0.9)");
    gradient.addColorStop(1, "rgba(54, 212, 191, 0)");
    ctx.strokeStyle = gradient;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(size / 2, size / 2);
    ctx.lineTo(x, y);
    ctx.stroke();

    [[30, 28], [64, 38], [43, 68]].forEach(([dotX, dotY]) => {
      ctx.fillStyle = "rgba(167, 239, 114, 0.8)";
      ctx.beginPath();
      ctx.arc(dotX, dotY, 2.5, 0, Math.PI * 2);
      ctx.fill();
    });
    angle += 0.025;
    requestAnimationFrame(draw);
  }
  draw();
}
