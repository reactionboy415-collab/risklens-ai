# RiskLens AI

> **Test your portfolio. Know the real risk.**  
> An educational 3D portfolio backtest & honest risk explorer built for the **AI in Finance: Investing & Financial Decisions** hackathon.

![Status](https://img.shields.io/badge/status-educational%20only-amber)
![License](https://img.shields.io/badge/license-MIT-blue)
![Deploy](https://img.shields.io/badge/deploy-Vercel-black)

---

## Overview

Many retail investors and students focus only on headline returns while overlooking volatility, drawdowns, and fair baseline comparisons. **RiskLens AI** pairs a **deterministic financial math engine** with an **AI risk explainer** inside a responsive, scroll-driven **3D Three.js** interface.

> **Disclaimer:** RiskLens AI is strictly an **educational tool**. It does **not** provide personalized investment advice, promise future returns, or execute trades.

---

## Key Features

- **Deterministic Math First:** Computes Final Value, CAGR, Volatility, **pure-index Max Drawdown** (unaffected by SIP inflows), and Sharpe Ratio (`6%` risk-free rate) on the server before generating any AI narrative—preventing hallucinated numbers.
- **Fair Baseline Comparison:** Evaluates every custom allocation side-by-side against **100% Equity Index** or **100% Fixed Deposit** over the same 3–10 year horizon and monthly SIP schedule.
- **3 One-Click Presets:** Instant testing for judges via **Conservative (20/30/50)**, **Balanced (60/20/20)**, and **Aggressive (90/10/0)**.
- **Interactive 3D Visualization:** Scroll-driven Three.js gyroscopic core whose **Indigo (Equity)**, **Amber (Gold)**, and **Emerald (FD)** rings physically resize to reflect live allocation sliders.
- **Honest AI Risk Explainer:** Hardened, env-driven proxy (`api/analyze.js`) with a concurrency semaphore queue (`max 3`), in-flight deduplication, 10-minute result caching, per-IP burst limiting, signed `HttpOnly` quota cookies, response sanitization, and a deterministic fallback report.
- **Reproducible Export:** One-click **Download CSV** button to audit and reproduce yearly portfolio vs. baseline figures locally.

---

## Sample Evaluation (vs. Baseline)

Backtest configuration: **₹1,00,000 initial**, **₹5,000/month SIP**, **10-year horizon (2016–2025)**, total invested **₹7,00,000**.

| Metric | Balanced Portfolio (60% Eq / 20% Gold / 20% FD) | Baseline (100% Equity Index) | Difference |
| :--- | :---: | :---: | :---: |
| **Final Value** | ₹13,92,491 | ₹14,00,651 | -₹8,160 |
| **Annualized Return (CAGR)** | 7.12% | 7.18% | -0.06% |
| **Volatility (Std Dev)** | **6.99%** | 11.77% | -4.78% |
| **Max Drawdown (Pure Index)** | **-1.5%** | -9.0% | +7.5% safer |
| **Sharpe Ratio (6% RF)** | **0.71** | 0.47 | +0.24 |

**Takeaway:** Over this synthetic 10-year dataset, the balanced mix captured nearly the same final wealth as 100% Equity while reducing volatility by almost half and limiting maximum drawdown to `-1.5%` vs `-9.0%`.

---

## Data Sources & Assumptions

- **Dataset:** `data/historical_returns.json` — Synthetic/approximate annual total returns (`2016–2025`) in `INR` created for reproducible educational backtesting (includes realistic equity drawdowns in 2018 and 2022).
- **Risk-Free Rate:** Fixed at `6.0%` for Sharpe ratio calculations.
- **Rebalancing:** Annual implicit weighting across the selected allocation mix.

---

## Limitations & Risks (Where This Model Can Fail)

- **Excluded Costs:** Taxes (STCG/LTCG), brokerage fees, expense ratios, exit loads, and slippage are **not** included.
- **Inflation Omitted:** All values are nominal INR; real purchasing power will be lower after inflation.
- **Synthetic Annual Data:** Annual return series smooth out intra-year crashes and cannot capture liquidity crises or sudden black-swan events.
- **Past ≠ Future:** Historical or synthetic backtest outcomes never guarantee future performance.
- **What Users Should Verify:** Always verify tax rules, inflation-adjusted goals, asset liquidity, and consult a licensed financial advisor before investing real money.

---

## Project Structure

    risklens-ai/
    ├── api/
    │   └── analyze.js              # Stage 1: Math Engine + Stage 2: Hardened AI Proxy
    ├── data/
    │   └── historical_returns.json # Transparent 10-year synthetic reference dataset
    ├── public/
    │   └── index.html              # Responsive 3D WebGL UI + Chart.js + CSV Export
    ├── package.json
    ├── vercel.json
    └── README.md

---

## Local Setup & Deployment

### 1. Clone the repository

    git clone [https://github.com/reactionboy415-collab/risklens-ai.git](https://github.com/reactionboy415-collab/risklens-ai.git)
    cd risklens-ai

### 2. Configure Environment Variables

Add these in your local `.env` or **Vercel Dashboard → Settings → Environment Variables** (never commit secrets to Git):

    KRAYA_API_URL=your_ai_endpoint_url
    KRAYA_BEARER_TOKEN=your_bearer_token
    KRAYA_ORG_SLUG=your_org_slug
    COOKIE_SECRET=any_random_32_char_string
    DAILY_LIMIT=25

> *Note:* If the upstream AI variables are omitted or temporarily unavailable, the app automatically switches to its built-in **deterministic-fallback** risk explainer so all calculations remain runnable.

### 3. Run Locally

    npm i -g vercel
    vercel dev

Open `http://localhost:3000` in your browser.

---

## Attribution & Built With

- **Frontend:** HTML5, CSS3, Vanilla JavaScript
- **3D Engine:** [Three.js](https://threejs.org/) (`r128`)
- **Charts:** [Chart.js](https://www.chartjs.org/) (`v4.4.7`)
- **Typography:** Google Fonts (`Space Grotesk`, `Instrument Serif`, `Inter`)
- **Backend & Hosting:** Node.js & Vercel Serverless Functions

---

## Author

Built by **Chirag Rathi**  
- Portfolio: [chiragrathi.is-a.dev](https://chiragrathi.is-a.dev/)  
- GitHub: [@reactionboy415-collab](https://github.com/reactionboy415-collab)
