import crypto from "crypto";
import fs from "fs";
import path from "path";

// --- 100% Environment-Driven Config ---
const KRAYA_URL = process.env.KRAYA_API_URL || "";
const KRAYA_TOKEN = process.env.KRAYA_BEARER_TOKEN || "";
const KRAYA_ORG_SLUG = process.env.KRAYA_ORG_SLUG || "";
const KRAYA_PIPELINE_ID = Number(process.env.KRAYA_PIPELINE_ID || 10664);
const KRAYA_STAGE_ID = Number(process.env.KRAYA_STAGE_ID || 165060);

const COOKIE_NAME = "rl_quota";
const COOKIE_SECRET = process.env.COOKIE_SECRET || "risklens-dev-secret-change-in-vercel";
const DAILY_LIMIT = Number(process.env.DAILY_LIMIT || 25);
const MAX_PER_MIN = 10;

// --- Load Balancing / Concurrency Queue ---
const MAX_CONCURRENT = 3;
let activeCount = 0;
const waitQueue = [];

// Deduplication + Cache (10 min TTL)
const inFlight = new Map();
const resultCache = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000;
const ipMap = new Map();

let DATASET = null;
function getDataset() {
  if (DATASET) return DATASET;
  const p = path.join(process.cwd(), "data", "historical_returns.json");
  DATASET = JSON.parse(fs.readFileSync(p, "utf8"));
  return DATASET;
}

function getIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (fwd) return (Array.isArray(fwd) ? fwd[0] : fwd.split(",")[0]).trim();
  return req.socket?.remoteAddress || "unknown";
}

function checkIpBurst(ip) {
  const now = Date.now();
  let arr = (ipMap.get(ip) || []).filter((t) => now - t < 60_000);
  if (arr.length >= MAX_PER_MIN) return false;
  arr.push(now);
  ipMap.set(ip, arr);
  return true;
}

function readQuota(req) {
  const raw = req.headers.cookie || "";
  const match = raw.match(new RegExp(`${COOKIE_NAME}=([^;]+)`));
  const today = new Date().toISOString().slice(0, 10);
  if (!match) return { count: 0, day: today };
  try {
    const [payload, sig] = match[1].split(".");
    const expected = crypto.createHmac("sha256", COOKIE_SECRET).update(payload).digest("base64url");
    if (sig !== expected) return { count: 0, day: today };
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return data.day === today ? data : { count: 0, day: today };
  } catch {
    return { count: 0, day: today };
  }
}

function setQuotaCookie(res, data) {
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  const sig = crypto.createHmac("sha256", COOKIE_SECRET).update(payload).digest("base64url");
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=${payload}.${sig}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400${process.env.VERCEL ? "; Secure" : ""}`
  );
}

function acquireSlot() {
  if (activeCount < MAX_CONCURRENT) {
    activeCount += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => waitQueue.push(resolve));
}

function releaseSlot() {
  activeCount = Math.max(0, activeCount - 1);
  if (waitQueue.length > 0 && activeCount < MAX_CONCURRENT) {
    activeCount += 1;
    waitQueue.shift()();
  }
}

// --- Stage 1: Deterministic Financial Math Engine ---
function simulateSeries(annualReturns, initial, monthlySip) {
  let value = initial;
  let totalInvested = initial;
  const yearlyValues = [];

  // Pure index tracking so SIP inflows do not mask market drawdowns
  let indexVal = 100;
  let indexPeak = 100;
  let maxDrawdown = 0;

  for (const r of annualReturns) {
    const yearlySip = monthlySip * 12;
    value = (value + yearlySip) * (1 + r);
    totalInvested += yearlySip;
    yearlyValues.push(Math.round(value));

    indexVal *= (1 + r);
    if (indexVal > indexPeak) indexPeak = indexVal;
    const dd = (indexVal - indexPeak) / indexPeak;
    if (dd < maxDrawdown) maxDrawdown = dd;
  }

  const n = annualReturns.length;
  const mean = annualReturns.reduce((a, b) => a + b, 0) / n;
  const variance = annualReturns.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
  const stdDev = Math.sqrt(variance);
  const cagr = totalInvested > 0 ? Math.pow(value / totalInvested, 1 / n) - 1 : 0;
  const sharpe = stdDev > 0 ? (mean - 0.06) / stdDev : 0;

  return {
    finalValue: Math.round(value),
    totalInvested: Math.round(totalInvested),
    cagrPct: Number((cagr * 100).toFixed(2)),
    volatilityPct: Number((stdDev * 100).toFixed(2)),
    maxDrawdownPct: Number((maxDrawdown * 100).toFixed(2)),
    sharpeRatio: Number(sharpe.toFixed(2)),
    yearlyValues
  };
}

function runBacktest({ initial, monthlySip, years, wEquity, wGold, wFd, baselineType }) {
  const ds = getDataset();
  const sliceLen = Math.min(Math.max(Number(years) || 10, 3), ds.years.length);
  const startIdx = ds.years.length - sliceLen;
  const labels = ds.years.slice(startIdx);

  const eq = ds.assets.equity.slice(startIdx);
  const gd = ds.assets.gold.slice(startIdx);
  const fd = ds.assets.fd.slice(startIdx);

  const portReturns = labels.map((_, i) => (wEquity * eq[i]) + (wGold * gd[i]) + (wFd * fd[i]));
  const baseReturns = baselineType === "fd" ? fd : eq;

  const portfolio = simulateSeries(portReturns, initial, monthlySip);
  const baseline = simulateSeries(baseReturns, initial, monthlySip);

  return {
    labels,
    allocation: {
      equityPct: Math.round(wEquity * 100),
      goldPct: Math.round(wGold * 100),
      fdPct: Math.round(wFd * 100)
    },
    baselineLabel: baselineType === "fd" ? "100% Fixed Deposit" : "100% Equity Index",
    portfolio,
    baseline,
    diffValue: portfolio.finalValue - baseline.finalValue,
    dataSource: ds.source
  };
}

// --- Stage 2: Smart Prompting for Kraya AI ---
function buildSmartPrompt(bt) {
  const { allocation, portfolio, baseline, baselineLabel, diffValue } = bt;
  return [
    `ACT AS A STRICT EDUCATIONAL FINANCIAL RISK ANALYST.`,
    `Do NOT say "our team will share details", do NOT sell anything, do NOT promise future profits.`,
    `Summarize the following backtest in 4 short plain-English sentences focusing ONLY on risk, comparison vs baseline, and limitations:`,
    `- Portfolio Mix: ${allocation.equityPct}% Equity, ${allocation.goldPct}% Gold, ${allocation.fdPct}% FD`,
    `- Final Value: ₹${portfolio.finalValue.toLocaleString("en-IN")} vs Baseline (${baselineLabel}): ₹${baseline.finalValue.toLocaleString("en-IN")} (Difference: ₹${diffValue.toLocaleString("en-IN")})`,
    `- CAGR: ${portfolio.cagrPct}% vs Baseline ${baseline.cagrPct}%`,
    `- Volatility: ${portfolio.volatilityPct}% vs Baseline ${baseline.volatilityPct}%`,
    `- Worst Drawdown: ${portfolio.maxDrawdownPct}%, Sharpe Ratio: ${portfolio.sharpeRatio}`,
    `Always mention one key risk or limitation (inflation, taxes, or past returns do not guarantee future returns).`
  ].join("\n");
}

function buildFallbackExplanation(bt) {
  const { allocation, portfolio, baseline, baselineLabel } = bt;
  const safer = portfolio.volatilityPct < baseline.volatilityPct;
  const diffDir = portfolio.finalValue >= baseline.finalValue ? "outperformed" : "trailed";
  return [
    `With a ${allocation.equityPct}% Equity / ${allocation.goldPct}% Gold / ${allocation.fdPct}% FD mix, your portfolio achieved a ${portfolio.cagrPct}% annualized return (₹${portfolio.finalValue.toLocaleString("en-IN")}) and ${diffDir} the ${baselineLabel} baseline (₹${baseline.finalValue.toLocaleString("en-IN")}).`,
    `It showed ${safer ? "lower" : "higher"} volatility (${portfolio.volatilityPct}% vs ${baseline.volatilityPct}%) with a worst historical drawdown of ${portfolio.maxDrawdownPct}% and a Sharpe ratio of ${portfolio.sharpeRatio}.`,
    `Key Limitation: This educational backtest excludes taxes, brokerage/slippage, and inflation, and historical returns do not guarantee future performance.`
  ].join(" ");
}

function sanitizeKrayaReply(text, bt) {
  if (!text || text.length < 40) return buildFallbackExplanation(bt);
  const badSalesPattern = /hamari team|confirm karke|exact details|bataungi|sales|call back/i;
  if (badSalesPattern.test(text)) return buildFallbackExplanation(bt);
  return text.trim();
}

async function callKrayaAI(promptText) {
  if (!KRAYA_URL || !KRAYA_TOKEN) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const resp = await fetch(KRAYA_URL, {
      method: "POST",
      headers: {
        "Accept": "application/json",
        "Content-Type": "application/json",
        "Authorization": `Bearer ${KRAYA_TOKEN}`,
        "Origin": new URL(KRAYA_URL).origin.replace("api.", ""),
        "Referer": new URL(KRAYA_URL).origin.replace("api.", "") + "/",
        "User-Agent": "Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/158.0 Mobile Safari/537.36"
      },
      body: JSON.stringify({
        org_slug: KRAYA_ORG_SLUG,
        chat: [{ from: "other", message: promptText, timestamp: Date.now() }],
        lead: {
          name: "RiskLens Analyst",
          pipeline_id: KRAYA_PIPELINE_ID,
          stage_id: KRAYA_STAGE_ID,
          notes: "Strictly return a concise educational risk summary with no sales filler.",
          attributes: { Course: "" }
        },
        channel: ""
      }),
      signal: controller.signal
    });
    clearTimeout(timer);
    if (!resp.ok) throw new Error(`Kraya HTTP ${resp.status}`);
    const data = await resp.json();
    return data?.reply || data?.reply_view?.body || null;
  } catch (err) {
    clearTimeout(timer);
    console.error("[RiskLens Kraya Error]", err.message);
    return null;
  }
}

export default async function handler(req, res) {
  if (req.method === "GET") {
    const quota = readQuota(req);
    return res.status(200).json({
      ok: true,
      dailyLimit: DAILY_LIMIT,
      remaining: Math.max(0, DAILY_LIMIT - quota.count),
      queue: { active: activeCount, waiting: waitQueue.length, maxConcurrent: MAX_CONCURRENT }
    });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const startedAt = Date.now();
  try {
    const ip = getIp(req);
    if (!checkIpBurst(ip)) {
      return res.status(429).json({ ok: false, error: "Too many requests. Please wait a few seconds." });
    }

    const quota = readQuota(req);
    if (quota.count >= DAILY_LIMIT) {
      return res.status(429).json({ ok: false, error: `Daily limit of ${DAILY_LIMIT} analyses reached.` });
    }

    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const initial = Math.max(1000, Number(body.initial || 100000));
    const monthlySip = Math.max(0, Number(body.monthlySip || 5000));
    const years = Math.min(10, Math.max(3, Number(body.years || 10)));
    const baselineType = body.baseline === "fd" ? "fd" : "equity";

    const eqRaw = Math.max(0, Number(body.equity ?? 60));
    const gdRaw = Math.max(0, Number(body.gold ?? 20));
    const fdRaw = Math.max(0, Number(body.fd ?? 20));
    const sum = eqRaw + gdRaw + fdRaw || 100;
    const wEquity = eqRaw / sum;
    const wGold = gdRaw / sum;
    const wFd = fdRaw / sum;

    const backtest = runBacktest({ initial, monthlySip, years, wEquity, wGold, wFd, baselineType });
    const cacheKey = crypto
      .createHash("sha256")
      .update(JSON.stringify({ initial, monthlySip, years, wEquity, wGold, wFd, baselineType }))
      .digest("hex");

    const cached = resultCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      const nextQuota = { count: quota.count + 1, day: quota.day };
      setQuotaCookie(res, nextQuota);
      return res.status(200).json({
        ok: true,
        mode: `${cached.mode} + cached`,
        backtest,
        aiSummary: cached.aiSummary,
        rawAiPreview: cached.rawAiPreview,
        meta: { ms: Date.now() - startedAt, remaining: Math.max(0, DAILY_LIMIT - nextQuota.count), cached: true }
      });
    }

    let workPromise = inFlight.get(cacheKey);
    if (!workPromise) {
      workPromise = (async () => {
        await acquireSlot();
        try {
          const promptText = buildSmartPrompt(backtest);
          const rawAi = await callKrayaAI(promptText);
          const aiSummary = sanitizeKrayaReply(rawAi, backtest);
          const mode = rawAi && aiSummary === rawAi.trim() ? "kraya-ai" : "deterministic-fallback";
          const rawAiPreview = rawAi ? rawAi.slice(0, 160) : null;
          resultCache.set(cacheKey, { aiSummary, mode, rawAiPreview, ts: Date.now() });
          return { aiSummary, mode, rawAiPreview };
        } finally {
          releaseSlot();
          inFlight.delete(cacheKey);
        }
      })();
      inFlight.set(cacheKey, workPromise);
    }

    const { aiSummary, mode, rawAiPreview } = await workPromise;
    const nextQuota = { count: quota.count + 1, day: quota.day };
    setQuotaCookie(res, nextQuota);

    return res.status(200).json({
      ok: true,
      mode,
      backtest,
      aiSummary,
      rawAiPreview,
      meta: { ms: Date.now() - startedAt, remaining: Math.max(0, DAILY_LIMIT - nextQuota.count), cached: false }
    });
  } catch (err) {
    console.error("[RiskLens API Error]", err);
    return res.status(500).json({ ok: false, error: "Internal server error." });
  }
}
