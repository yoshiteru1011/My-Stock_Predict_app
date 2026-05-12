const STOCKS = {
  NVDA: { name: "NVIDIA Corp.", base: 128, drift: 0.00115, vol: 0.028, sector: "AI Chips" },
  AAPL: { name: "Apple Inc.", base: 196, drift: 0.00042, vol: 0.017, sector: "Consumer Tech" },
  MSFT: { name: "Microsoft Corp.", base: 455, drift: 0.00058, vol: 0.016, sector: "Cloud AI" },
  TSLA: { name: "Tesla Inc.", base: 182, drift: 0.0003, vol: 0.034, sector: "EV" },
  SPY: { name: "S&P 500 ETF", base: 522, drift: 0.00028, vol: 0.011, sector: "Index" },
  "7203.TOK": { name: "Toyota Motor", base: 2950, drift: 0.00018, vol: 0.018, sector: "Auto" },
};

const els = {
  selectedSymbol: document.querySelector("#selectedSymbol"),
  selectedName: document.querySelector("#selectedName"),
  dataMode: document.querySelector("#dataMode"),
  currentPrice: document.querySelector("#currentPrice"),
  priceChange: document.querySelector("#priceChange"),
  forecastPrice: document.querySelector("#forecastPrice"),
  forecastChange: document.querySelector("#forecastChange"),
  confidenceScore: document.querySelector("#confidenceScore"),
  signalLabel: document.querySelector("#signalLabel"),
  trendSignal: document.querySelector("#trendSignal"),
  trendDetail: document.querySelector("#trendDetail"),
  momentumSignal: document.querySelector("#momentumSignal"),
  momentumDetail: document.querySelector("#momentumDetail"),
  riskSignal: document.querySelector("#riskSignal"),
  riskDetail: document.querySelector("#riskDetail"),
  regimeSignal: document.querySelector("#regimeSignal"),
  regimeDetail: document.querySelector("#regimeDetail"),
  insightList: document.querySelector("#insightList"),
  watchlistGrid: document.querySelector("#watchlistGrid"),
  chart: document.querySelector("#priceChart"),
  symbolInput: document.querySelector("#symbolInput"),
  addSymbolButton: document.querySelector("#addSymbolButton"),
  refreshButton: document.querySelector("#refreshButton"),
  downloadButton: document.querySelector("#downloadButton"),
  copyBriefButton: document.querySelector("#copyBriefButton"),
  drawer: document.querySelector("#drawer"),
  menuButton: document.querySelector("#menuButton"),
  settingsButton: document.querySelector("#settingsButton"),
  closeDrawerButton: document.querySelector("#closeDrawerButton"),
  saveSettingsButton: document.querySelector("#saveSettingsButton"),
  apiKeyInput: document.querySelector("#apiKeyInput"),
  contrastToggle: document.querySelector("#contrastToggle"),
  rateShock: document.querySelector("#rateShock"),
  volShock: document.querySelector("#volShock"),
  earningsShock: document.querySelector("#earningsShock"),
  rateValue: document.querySelector("#rateValue"),
  volValue: document.querySelector("#volValue"),
  earningsValue: document.querySelector("#earningsValue"),
  scenarioOutput: document.querySelector("#scenarioOutput"),
  marketClock: document.querySelector("#marketClock"),
};

const storage = {
  get(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  },
};

const state = {
  active: storage.get("qe-active", "NVDA"),
  watchlist: storage.get("qe-watchlist", ["NVDA", "AAPL", "MSFT", "TSLA"]),
  apiKey: storage.get("qe-api-key", ""),
  range: 90,
  contrast: storage.get("qe-contrast", false),
  series: new Map(),
  source: new Map(),
};

const ctx = els.chart.getContext("2d");

function seedFromSymbol(symbol) {
  return [...symbol].reduce((acc, char) => acc + char.charCodeAt(0) * 97, 11);
}

function mulberry32(seed) {
  return function random() {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rand) {
  const u = Math.max(rand(), 0.0001);
  const v = Math.max(rand(), 0.0001);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function profileFor(symbol) {
  if (STOCKS[symbol]) return STOCKS[symbol];
  const seed = seedFromSymbol(symbol);
  return {
    name: `${symbol} Equity`,
    base: 70 + (seed % 280),
    drift: 0.00016 + (seed % 18) / 100000,
    vol: 0.014 + (seed % 20) / 1000,
    sector: "Custom",
  };
}

function generateDemoSeries(symbol) {
  const profile = profileFor(symbol);
  const rand = mulberry32(seedFromSymbol(symbol));
  const points = [];
  let price = profile.base * (0.78 + rand() * 0.28);
  const today = new Date();

  for (let i = 430; i >= 0; i -= 1) {
    const date = new Date(today);
    date.setDate(today.getDate() - i);
    const weekday = date.getDay();
    if (weekday === 0 || weekday === 6) continue;

    const cycle = Math.sin((points.length / 31) + rand() * 0.25) * profile.vol * 0.38;
    const shock = normal(rand) * profile.vol;
    const eventPulse = points.length % 77 === 0 ? normal(rand) * profile.vol * 1.8 : 0;
    price = Math.max(2, price * (1 + profile.drift + cycle + shock + eventPulse));
    const volume = Math.round((2_000_000 + rand() * 11_000_000) * (1 + Math.abs(shock) * 12));
    points.push({ date: date.toISOString().slice(0, 10), close: price, volume });
  }

  return points;
}

async function fetchSeries(symbol, force = false) {
  if (!force && state.series.has(symbol)) return state.series.get(symbol);

  if (state.apiKey) {
    try {
      const url = new URL("https://www.alphavantage.co/query");
      url.searchParams.set("function", "TIME_SERIES_DAILY_ADJUSTED");
      url.searchParams.set("symbol", symbol);
      url.searchParams.set("outputsize", "full");
      url.searchParams.set("apikey", state.apiKey);
      const response = await fetch(url);
      const payload = await response.json();
      const raw = payload["Time Series (Daily)"];

      if (!raw) throw new Error(payload.Note || payload.Information || "No daily data returned");

      const series = Object.entries(raw)
        .map(([date, row]) => ({
          date,
          close: Number(row["5. adjusted close"] || row["4. close"]),
          volume: Number(row["6. volume"] || row["5. volume"] || 0),
        }))
        .filter((point) => Number.isFinite(point.close))
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(-430);

      if (series.length < 60) throw new Error("Not enough data");
      state.series.set(symbol, series);
      state.source.set(symbol, "Alpha Vantage");
      return series;
    } catch (error) {
      console.warn(`Falling back to demo data for ${symbol}:`, error);
    }
  }

  const demo = generateDemoSeries(symbol);
  state.series.set(symbol, demo);
  state.source.set(symbol, "Demo Market");
  return demo;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function mean(values) {
  return values.reduce((acc, value) => acc + value, 0) / Math.max(values.length, 1);
}

function std(values) {
  const avg = mean(values);
  return Math.sqrt(mean(values.map((value) => (value - avg) ** 2)));
}

function ema(values, span) {
  const k = 2 / (span + 1);
  return values.reduce((prev, value, index) => (index === 0 ? value : value * k + prev * (1 - k)));
}

function formatPrice(value, symbol = state.active) {
  const currency = symbol.includes(".TOK") ? "JPY" : "USD";
  return new Intl.NumberFormat("ja-JP", {
    style: "currency",
    currency,
    maximumFractionDigits: currency === "JPY" ? 0 : 2,
  }).format(value);
}

function formatPercent(value, signed = true) {
  const sign = signed && value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}%`;
}

function shocks() {
  return {
    rate: Number(els.rateShock.value),
    vol: Number(els.volShock.value),
    earnings: Number(els.earningsShock.value),
  };
}

function analyze(series, symbol = state.active, scenario = shocks()) {
  const closes = series.map((point) => point.close);
  const volumes = series.map((point) => point.volume || 0);
  const last = closes.at(-1);
  const previous = closes.at(-2) || last;
  const returns = closes.slice(1).map((value, index) => value / closes[index] - 1);
  const recentReturns = returns.slice(-60);
  const momentum20 = last / closes.at(-21) - 1;
  const momentum60 = last / closes.at(-61) - 1;
  const ema20 = ema(closes.slice(-90), 20);
  const ema50 = ema(closes.slice(-120), 50);
  const avgReturn = mean(recentReturns);
  const realizedVol = std(recentReturns) * Math.sqrt(252);
  const volumeImpulse = mean(volumes.slice(-10)) / Math.max(mean(volumes.slice(-60)), 1) - 1;
  const trendScore = clamp(((ema20 / ema50 - 1) * 15 + momentum60 * 2.2) * 100, -100, 100);
  const momentumScore = clamp((momentum20 * 320 + volumeImpulse * 55), -100, 100);
  const riskScore = clamp(100 - realizedVol * 210 - Math.max(0, -momentum60) * 90, 0, 100);
  const scenarioDrag = scenario.rate * -1.35 + (scenario.vol - 20) * -0.018 + scenario.earnings * 0.46;
  const expectedMove = clamp(
    momentum20 * 0.42 + (ema20 / ema50 - 1) * 1.6 + avgReturn * 18 + scenarioDrag / 100,
    -0.28,
    0.32,
  );
  const forecastPrice = last * (1 + expectedMove);
  const confidence = Math.round(
    clamp(46 + Math.abs(trendScore) * 0.2 + riskScore * 0.22 + Math.min(18, Math.abs(momentumScore) * 0.12), 18, 96),
  );
  const aggregate = trendScore * 0.38 + momentumScore * 0.34 + (riskScore - 50) * 0.28;
  const signal =
    aggregate > 45 ? "Strong Buy" : aggregate > 14 ? "Buy" : aggregate < -32 ? "Sell" : aggregate < -10 ? "Reduce" : "Hold";
  const band = last * clamp(realizedVol / Math.sqrt(12), 0.035, 0.2);

  const forecast = Array.from({ length: 31 }, (_, index) => {
    const t = index / 30;
    const pathNoise = Math.sin(index / 4) * band * 0.08;
    return {
      date: `F+${index}`,
      close: last + (forecastPrice - last) * t + pathNoise,
      upper: last + (forecastPrice + band - last) * t,
      lower: last + (forecastPrice - band - last) * t,
    };
  });

  return {
    symbol,
    profile: profileFor(symbol),
    last,
    previous,
    dayChange: (last / previous - 1) * 100,
    forecastPrice,
    forecastChange: expectedMove * 100,
    confidence,
    signal,
    trendScore,
    momentumScore,
    riskScore,
    realizedVol,
    volumeImpulse,
    forecast,
    insights: [
      `20日モメンタムは${formatPercent(momentum20 * 100)}、60日モメンタムは${formatPercent(momentum60 * 100)}です。短期と中期の方向がそろうほど予測の確度を高く見ます。`,
      `実現ボラティリティは${formatPercent(realizedVol * 100, false)}。リスク帯はこの水準をもとに30日先まで拡張しています。`,
      `出来高インパルスは${formatPercent(volumeImpulse * 100)}。価格上昇と出来高増加が同時に出る場合は買い圧力を強めに評価します。`,
      `シナリオ入力により30日予測へ${formatPercent(scenarioDrag)}相当の調整を加えています。`,
    ],
  };
}

function classifyScore(score, positiveLabel, negativeLabel) {
  if (score > 34) return positiveLabel;
  if (score < -24) return negativeLabel;
  return "Neutral";
}

function setChangeClass(element, value) {
  element.classList.toggle("positive", value > 0.05);
  element.classList.toggle("negative", value < -0.05);
  element.classList.toggle("neutral", Math.abs(value) <= 0.05);
}

function resizeCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(320, Math.round(rect.width * dpr));
  const height = Math.max(220, Math.round(rect.height * dpr));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  return { width, height, dpr };
}

function drawChart(series, metrics) {
  const { width, height } = resizeCanvas(els.chart);
  const pad = { top: 22, right: 18, bottom: 32, left: 48 };
  const view = series.slice(-state.range);
  const forecast = metrics.forecast;
  const values = [
    ...view.map((point) => point.close),
    ...forecast.flatMap((point) => [point.close, point.upper, point.lower]),
  ];
  const min = Math.min(...values) * 0.985;
  const max = Math.max(...values) * 1.015;
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const xActual = (index) => pad.left + (index / Math.max(view.length - 1, 1)) * plotW * 0.78;
  const xForecast = (index) => pad.left + plotW * 0.78 + (index / Math.max(forecast.length - 1, 1)) * plotW * 0.22;
  const y = (value) => pad.top + (1 - (value - min) / (max - min)) * plotH;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#091215";
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1;
  ctx.fillStyle = "rgba(146,167,162,0.86)";
  ctx.font = `${12 * (window.devicePixelRatio || 1)}px Inter, sans-serif`;
  for (let i = 0; i <= 4; i += 1) {
    const gy = pad.top + (plotH / 4) * i;
    const label = max - ((max - min) / 4) * i;
    ctx.beginPath();
    ctx.moveTo(pad.left, gy);
    ctx.lineTo(width - pad.right, gy);
    ctx.stroke();
    ctx.fillText(formatCompact(label), 8, gy + 4);
  }

  ctx.strokeStyle = "rgba(120,167,255,0.18)";
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(xForecast(0), pad.top);
  ctx.lineTo(xForecast(0), height - pad.bottom);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = "rgba(120,167,255,0.16)";
  ctx.beginPath();
  forecast.forEach((point, index) => {
    const x = xForecast(index);
    const yy = y(point.upper);
    if (index === 0) ctx.moveTo(x, yy);
    else ctx.lineTo(x, yy);
  });
  [...forecast].reverse().forEach((point, index) => {
    ctx.lineTo(xForecast(forecast.length - 1 - index), y(point.lower));
  });
  ctx.closePath();
  ctx.fill();

  drawLine(view.map((point, index) => [xActual(index), y(point.close)]), "#35d2b3", 3);
  drawLine(forecast.map((point, index) => [xForecast(index), y(point.close)]), "#f4b94a", 3, [8, 8]);

  const lastX = xActual(view.length - 1);
  const lastY = y(view.at(-1).close);
  ctx.fillStyle = "#35d2b3";
  ctx.beginPath();
  ctx.arc(lastX, lastY, 5 * (window.devicePixelRatio || 1), 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#f4b94a";
  ctx.beginPath();
  ctx.arc(xForecast(forecast.length - 1), y(forecast.at(-1).close), 5 * (window.devicePixelRatio || 1), 0, Math.PI * 2);
  ctx.fill();
}

function drawLine(points, color, width = 2, dash = []) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width * (window.devicePixelRatio || 1);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.setLineDash(dash.map((value) => value * (window.devicePixelRatio || 1)));
  ctx.beginPath();
  points.forEach(([x, y], index) => {
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.setLineDash([]);
}

function formatCompact(value) {
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return value.toFixed(value > 20 ? 0 : 2);
}

function signalClass(signal) {
  if (signal.includes("Buy")) return "positive";
  if (signal === "Sell" || signal === "Reduce") return "negative";
  return "neutral";
}

async function render() {
  const symbol = state.active;
  const series = await fetchSeries(symbol);
  const metrics = analyze(series, symbol);

  storage.set("qe-active", state.active);
  storage.set("qe-watchlist", state.watchlist);

  els.selectedSymbol.textContent = symbol;
  els.selectedName.textContent = metrics.profile.name;
  els.dataMode.textContent = state.source.get(symbol) || "Demo Market";
  els.currentPrice.textContent = formatPrice(metrics.last, symbol);
  els.priceChange.textContent = formatPercent(metrics.dayChange);
  setChangeClass(els.priceChange, metrics.dayChange);
  els.forecastPrice.textContent = formatPrice(metrics.forecastPrice, symbol);
  els.forecastChange.textContent = formatPercent(metrics.forecastChange);
  setChangeClass(els.forecastChange, metrics.forecastChange);
  els.confidenceScore.textContent = `${metrics.confidence}`;
  els.signalLabel.textContent = metrics.signal;
  els.signalLabel.className = `signal-pill ${signalClass(metrics.signal)}`;
  els.trendSignal.textContent = classifyScore(metrics.trendScore, "Bullish", "Bearish");
  els.trendDetail.textContent = `Score ${Math.round(metrics.trendScore)}`;
  els.momentumSignal.textContent = classifyScore(metrics.momentumScore, "Accumulation", "Distribution");
  els.momentumDetail.textContent = `Impulse ${Math.round(metrics.momentumScore)}`;
  els.riskSignal.textContent = metrics.riskScore > 64 ? "Controlled" : metrics.riskScore < 38 ? "Elevated" : "Normal";
  els.riskDetail.textContent = `Vol ${formatPercent(metrics.realizedVol * 100, false)}`;
  els.regimeSignal.textContent = metrics.forecastChange > 4 ? "Expansion" : metrics.forecastChange < -4 ? "Defensive" : "Balanced";
  els.regimeDetail.textContent = `${profileFor(symbol).sector} regime`;
  els.insightList.innerHTML = metrics.insights.map((item) => `<li>${item}</li>`).join("");

  drawChart(series, metrics);
  await renderWatchlist();
  updateScenarioLabels(metrics);
  renderIcons();
}

async function renderWatchlist() {
  const cards = await Promise.all(
    state.watchlist.map(async (symbol) => {
      const series = await fetchSeries(symbol);
      const metrics = analyze(series, symbol);
      return { symbol, series, metrics };
    }),
  );

  els.watchlistGrid.innerHTML = cards
    .map(({ symbol, metrics }) => {
      const active = symbol === state.active ? "active" : "";
      return `
        <button class="watch-card ${active}" data-symbol="${symbol}">
          <header>
            <div>
              <h3>${symbol}</h3>
              <p>${metrics.profile.name}</p>
            </div>
            <span class="change ${metrics.forecastChange >= 0 ? "positive" : "negative"}">${formatPercent(metrics.forecastChange)}</span>
          </header>
          <strong>${formatPrice(metrics.last, symbol)}</strong>
          <canvas class="mini-spark" width="240" height="54" aria-hidden="true"></canvas>
        </button>
      `;
    })
    .join("");

  els.watchlistGrid.querySelectorAll(".watch-card").forEach((card, index) => {
    card.addEventListener("click", () => {
      state.active = card.dataset.symbol;
      render();
    });
    drawSpark(card.querySelector("canvas"), cards[index].series, cards[index].metrics.forecastChange >= 0);
  });
}

function drawSpark(canvas, series, positive) {
  const context = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.max(180, Math.round(rect.width * dpr));
  canvas.height = Math.max(42, Math.round(rect.height * dpr));
  const values = series.slice(-44).map((point) => point.close);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const x = (index) => (index / Math.max(values.length - 1, 1)) * canvas.width;
  const y = (value) => canvas.height - ((value - min) / Math.max(max - min, 1)) * (canvas.height - 8) - 4;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = positive ? "#35d2b3" : "#ff6b6b";
  context.lineWidth = 2 * dpr;
  context.beginPath();
  values.forEach((value, index) => {
    if (index === 0) context.moveTo(x(index), y(value));
    else context.lineTo(x(index), y(value));
  });
  context.stroke();
}

function updateScenarioLabels(metrics) {
  const scenario = shocks();
  els.rateValue.textContent = `${scenario.rate.toFixed(2)}%`;
  els.volValue.textContent = `${scenario.vol}%`;
  els.earningsValue.textContent = `${scenario.earnings > 0 ? "+" : ""}${scenario.earnings}%`;
  els.scenarioOutput.textContent = `${metrics.signal} / ${formatPercent(metrics.forecastChange)}`;
}

function openDrawer() {
  els.drawer.classList.add("open");
  els.drawer.setAttribute("aria-hidden", "false");
}

function closeDrawer() {
  els.drawer.classList.remove("open");
  els.drawer.setAttribute("aria-hidden", "true");
}

function normalizeSymbol(value) {
  return value.trim().toUpperCase().replace(/\s+/g, "");
}

async function addSymbol() {
  const symbol = normalizeSymbol(els.symbolInput.value);
  if (!symbol) return;
  if (!state.watchlist.includes(symbol)) state.watchlist.unshift(symbol);
  state.active = symbol;
  els.symbolInput.value = "";
  await render();
}

function marketClock() {
  const now = new Date();
  els.marketClock.textContent = new Intl.DateTimeFormat("ja-JP", {
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(now);
}

function buildBrief() {
  const series = state.series.get(state.active) || generateDemoSeries(state.active);
  const metrics = analyze(series, state.active);
  return [
    `QuantEdge AI Brief`,
    `Symbol: ${state.active} (${metrics.profile.name})`,
    `Current: ${formatPrice(metrics.last, state.active)} / 30D Forecast: ${formatPrice(metrics.forecastPrice, state.active)} (${formatPercent(metrics.forecastChange)})`,
    `Signal: ${metrics.signal} / Confidence: ${metrics.confidence}`,
    `Trend: ${Math.round(metrics.trendScore)} / Momentum: ${Math.round(metrics.momentumScore)} / Risk: ${Math.round(metrics.riskScore)}`,
    `Note: This is analytical output, not financial advice.`,
  ].join("\n");
}

function downloadBrief() {
  const blob = new Blob([buildBrief()], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `quantedge-${state.active}-brief.txt`;
  anchor.click();
  URL.revokeObjectURL(url);
}

async function copyBrief() {
  try {
    await navigator.clipboard.writeText(buildBrief());
    els.copyBriefButton.lastChild.textContent = "Copied";
    setTimeout(() => {
      els.copyBriefButton.lastChild.textContent = "Brief";
    }, 1200);
  } catch {
    downloadBrief();
  }
}

function renderIcons() {
  if (window.lucide) window.lucide.createIcons();
}

function bindEvents() {
  els.menuButton.addEventListener("click", openDrawer);
  els.settingsButton.addEventListener("click", openDrawer);
  els.closeDrawerButton.addEventListener("click", closeDrawer);
  els.drawer.addEventListener("click", (event) => {
    if (event.target === els.drawer) closeDrawer();
  });
  els.addSymbolButton.addEventListener("click", addSymbol);
  els.symbolInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") addSymbol();
  });
  els.refreshButton.addEventListener("click", async () => {
    state.series.delete(state.active);
    await render();
  });
  els.downloadButton.addEventListener("click", downloadBrief);
  els.copyBriefButton.addEventListener("click", copyBrief);
  els.saveSettingsButton.addEventListener("click", async () => {
    state.apiKey = els.apiKeyInput.value.trim();
    state.contrast = els.contrastToggle.checked;
    storage.set("qe-api-key", state.apiKey);
    storage.set("qe-contrast", state.contrast);
    document.body.classList.toggle("high-contrast", state.contrast);
    state.series.clear();
    closeDrawer();
    await render();
  });

  [els.rateShock, els.volShock, els.earningsShock].forEach((input) => input.addEventListener("input", render));

  document.querySelectorAll(".segmented button").forEach((button) => {
    button.addEventListener("click", () => {
      document.querySelectorAll(".segmented button").forEach((item) => {
        item.classList.toggle("active", item === button);
        item.setAttribute("aria-selected", item === button ? "true" : "false");
      });
      state.range = Number(button.dataset.range);
      render();
    });
  });

  window.addEventListener("resize", () => render());
}

async function boot() {
  els.apiKeyInput.value = state.apiKey;
  els.contrastToggle.checked = state.contrast;
  document.body.classList.toggle("high-contrast", state.contrast);
  bindEvents();
  marketClock();
  setInterval(marketClock, 30_000);
  await render();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

boot();
