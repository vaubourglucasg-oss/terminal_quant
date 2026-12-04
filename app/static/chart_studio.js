/* app/static/chart_studio.js — Studio graphique interactif Terminal Quant */
(function () {
    "use strict";

    const studio = document.getElementById("tv-studio");
    if (!studio) return;

    const TICKER = studio.dataset.ticker;
    let currentPeriode = studio.dataset.periode || "1y";

    const PREFS_KEY = "tq_chart_prefs_v1";
    const DRAW_KEY = "tq_chart_drawings_" + TICKER;

    const DEFAULT_PREFS = {
        chartType: "candlestick",
        logScale: false,
        pctMode: false,
        magnet: false,
        ind: {
            sma20: false,
            sma50: true,
            sma200: true,
            ema9: false,
            ema21: false,
            ema50: false,
            bollinger: true,
            ichimoku: false,
            vwap: false,
            supertrend: false,
            volume: true,
            vpvr: false,
        },
        osc: {
            rsi: true,
            macd: true,
            stoch: false,
            atr: false,
            obv: false,
            adx: false,
        },
        ovl: {
            dcf: false,
            w52: false,
            events: true,
        },
    };

    function loadPrefs() {
        try {
            const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || "null");
            if (!raw || typeof raw !== "object") return JSON.parse(JSON.stringify(DEFAULT_PREFS));
            return {
                chartType: raw.chartType || DEFAULT_PREFS.chartType,
                logScale: Boolean(raw.logScale),
                pctMode: Boolean(raw.pctMode),
                magnet: Boolean(raw.magnet),
                ind: Object.assign({}, DEFAULT_PREFS.ind, raw.ind || {}),
                osc: Object.assign({}, DEFAULT_PREFS.osc, raw.osc || {}),
                ovl: Object.assign({}, DEFAULT_PREFS.ovl, raw.ovl || {}),
            };
        } catch (e) {
            return JSON.parse(JSON.stringify(DEFAULT_PREFS));
        }
    }

    function savePrefs() {
        try {
            localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
        } catch (e) {}
    }

    function loadDrawings() {
        try {
            const arr = JSON.parse(localStorage.getItem(DRAW_KEY) || "[]");
            return Array.isArray(arr) ? arr : [];
        } catch (e) {
            return [];
        }
    }

    function saveDrawings() {
        try {
            localStorage.setItem(DRAW_KEY, JSON.stringify(drawings));
        } catch (e) {}
    }

    const prefs = loadPrefs();
    let drawings = loadDrawings();
    let chartData = null;
    let compareTicker = "";
    let activeTool = "cursor";
    let pendingPoints = [];
    let chartInitialized = false;

    const chartDiv = document.getElementById("tq-chart");
    const loaderEl = document.getElementById("tv-loader");
    const hintBar = document.getElementById("tv-hint-bar");
    const rrBar = document.getElementById("tv-rr-bar");

    // -------------------------------------------------------------------------
    // Palette & synchronisation Thème Clair / Sombre
    // -------------------------------------------------------------------------
    function isLight() {
        return document.documentElement.classList.contains("light");
    }

    function getPalette() {
        if (isLight()) {
            return {
                bg: "#ffffff",
                grid: "rgba(86, 102, 118, 0.14)",
                line: "rgba(86, 102, 118, 0.35)",
                text: "#14212C",
                muted: "#566676",
                up: "#1FA37A",
                down: "#D4455A",
                sma20: "#2b8cbe",
                sma50: "#A87510",
                sma200: "#0D5B7C",
                ema9: "#e66101",
                ema21: "#5e3c99",
                ema50: "#1b7837",
                bb: "rgba(86, 102, 118, 0.42)",
                bbFill: "rgba(86, 102, 118, 0.07)",
                vwap: "#d95f02",
                bench: "#7570b3",
                accent: "#A87510",
            };
        }
        return {
            bg: "#1a1a18",
            grid: "rgba(152, 148, 138, 0.15)",
            line: "rgba(152, 148, 138, 0.35)",
            text: "#ece8df",
            muted: "#9c988e",
            up: "#1FA37A",
            down: "#D4455A",
            sma20: "#4da3c7",
            sma50: "#d9ab55",
            sma200: "#e4dece",
            ema9: "#f48c42",
            ema21: "#b388eb",
            ema50: "#52b788",
            bb: "rgba(152, 148, 138, 0.48)",
            bbFill: "rgba(152, 148, 138, 0.09)",
            vwap: "#ff9f1c",
            bench: "#a78bfa",
            accent: "#d9ab55",
        };
    }

    window.addEventListener("message", function (e) {
        if (e.origin === location.origin && e.data && e.data.type === "quant-theme") {
            document.documentElement.classList.toggle("light", e.data.theme === "light");
            renderChart();
        }
    });

    // -------------------------------------------------------------------------
    // Helpers mathématiques & normalisation Base 100 (%)
    // -------------------------------------------------------------------------
    function firstValid(arr) {
        if (!Array.isArray(arr)) return null;
        for (let i = 0; i < arr.length; i++) {
            if (arr[i] !== null && arr[i] !== undefined && !Number.isNaN(arr[i]) && arr[i] !== 0) {
                return arr[i];
            }
        }
        return null;
    }

    function transformSeries(arr, baseVal) {
        if (!Array.isArray(arr)) return [];
        if (!prefs.pctMode || !baseVal) return arr;
        return arr.map((v) => (v === null || v === undefined ? null : Number((((v / baseVal) - 1) * 100).toFixed(3))));
    }

    function transformScalar(val, baseVal) {
        if (val === null || val === undefined || Number.isNaN(val)) return null;
        if (!prefs.pctMode || !baseVal) return val;
        return Number((((val / baseVal) - 1) * 100).toFixed(3));
    }

    function fmtNum(v, dec) {
        if (v === null || v === undefined || Number.isNaN(v)) return "—";
        const d = dec !== undefined ? dec : (Math.abs(v) >= 100 ? 2 : 3);
        return Number(v).toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d });
    }

    function fmtVol(v) {
        if (v === null || v === undefined || Number.isNaN(v)) return "—";
        if (v >= 1e9) return (v / 1e9).toFixed(2) + " Md";
        if (v >= 1e6) return (v / 1e6).toFixed(2) + " M";
        if (v >= 1e3) return (v / 1e3).toFixed(1) + " k";
        return String(Math.round(v));
    }

    // -------------------------------------------------------------------------
    // Bandeau OHLC dynamique (HUD)
    // -------------------------------------------------------------------------
    function updateHUD(idx) {
        if (!chartData || !chartData.dates || !chartData.dates.length) return;
        const i = Math.max(0, Math.min(chartData.dates.length - 1, idx));
        const ohlc = prefs.chartType === "heikin_ashi" ? chartData.heikin_ashi : chartData.ohlcv;
        const o = ohlc.open[i];
        const h = ohlc.high[i];
        const l = ohlc.low[i];
        const c = ohlc.close[i];
        const v = chartData.ohlcv.volume[i];
        const prevC = i > 0 ? ohlc.close[i - 1] : o;
        const chgPct = prevC ? ((c - prevC) / prevC) * 100 : 0;

        document.getElementById("hud-ticker").textContent = chartData.ticker;
        document.getElementById("hud-date").textContent = chartData.dates[i];
        document.getElementById("hud-o").textContent = fmtNum(o);
        document.getElementById("hud-h").textContent = fmtNum(h);
        document.getElementById("hud-l").textContent = fmtNum(l);
        document.getElementById("hud-c").textContent = fmtNum(c);
        document.getElementById("hud-v").textContent = fmtVol(v);

        const chgEl = document.getElementById("hud-chg");
        const sign = chgPct >= 0 ? "+" : "";
        chgEl.textContent = `(${sign}${chgPct.toFixed(2)} %)`;
        chgEl.className = chgPct >= 0 ? "tv-val-up" : "tv-val-down";
    }

    // -------------------------------------------------------------------------
    // Construction de la figure Plotly (sous-graphiques dynamiques + tous outils)
    // -------------------------------------------------------------------------
    function buildIchimokuTraces(dates, ind, baseClose) {
        const traces = [];
        const tenkan = transformSeries(ind.ichi_tenkan, baseClose);
        const kijun = transformSeries(ind.ichi_kijun, baseClose);
        const sa = transformSeries(ind.ichi_senkou_a, baseClose);
        const sb = transformSeries(ind.ichi_senkou_b, baseClose);
        const chikou = transformSeries(ind.ichi_chikou, baseClose);

        traces.push({
            x: dates, y: tenkan, type: "scatter", mode: "lines",
            name: "Tenkan (9)", line: { color: "#2962FF", width: 1.1 }, yaxis: "y",
        });
        traces.push({
            x: dates, y: kijun, type: "scatter", mode: "lines",
            name: "Kijun (26)", line: { color: "#B71C1C", width: 1.1 }, yaxis: "y",
        });
        traces.push({
            x: dates, y: chikou, type: "scatter", mode: "lines",
            name: "Chikou", line: { color: "rgba(156, 39, 176, 0.65)", width: 1, dash: "dot" }, yaxis: "y",
        });

        // Découpage du nuage Kumo en segments haussiers (vert) et baissiers (rouge)
        let segX = [], segA = [], segB = [], curBull = null;
        function flushCloud() {
            if (segX.length < 2) return;
            const fillCol = curBull ? "rgba(31, 163, 122, 0.16)" : "rgba(212, 69, 90, 0.16)";
            const lineCol = curBull ? "rgba(31, 163, 122, 0.45)" : "rgba(212, 69, 90, 0.45)";
            traces.push({
                x: segX.slice(), y: segA.slice(), type: "scatter", mode: "lines",
                line: { color: lineCol, width: 0.8 }, showlegend: false, hoverinfo: "skip", yaxis: "y",
            });
            traces.push({
                x: segX.slice(), y: segB.slice(), type: "scatter", mode: "lines",
                line: { color: lineCol, width: 0.8 }, fill: "tonexty", fillcolor: fillCol,
                showlegend: false, hoverinfo: "skip", yaxis: "y",
            });
        }

        for (let i = 0; i < dates.length; i++) {
            if (sa[i] === null || sb[i] === null) {
                flushCloud();
                segX = []; segA = []; segB = []; curBull = null;
                continue;
            }
            const isBull = sa[i] >= sb[i];
            if (curBull !== null && isBull !== curBull) {
                segX.push(dates[i]); segA.push(sa[i]); segB.push(sb[i]);
                flushCloud();
                segX = [dates[i]]; segA = [sa[i]]; segB = [sb[i]];
            } else {
                segX.push(dates[i]); segA.push(sa[i]); segB.push(sb[i]);
            }
            curBull = isBull;
        }
        flushCloud();
        return traces;
    }

    function buildSupertrendTraces(dates, ind, baseClose, pal) {
        const st = transformSeries(ind.supertrend, baseClose);
        const dirs = ind.supertrend_dir || [];
        const bullY = st.map((v, i) => (dirs[i] === 1 ? v : null));
        const bearY = st.map((v, i) => (dirs[i] === -1 ? v : null));
        return [
            {
                x: dates, y: bullY, type: "scatter", mode: "lines",
                name: "Supertrend +", line: { color: pal.up, width: 1.6 }, connectgaps: false, yaxis: "y",
            },
            {
                x: dates, y: bearY, type: "scatter", mode: "lines",
                name: "Supertrend -", line: { color: pal.down, width: 1.6 }, connectgaps: false, yaxis: "y",
            },
        ];
    }

    function buildDrawingShapesAndAnnotations(dates, baseClose, pal) {
        const shapes = [];
        const annotations = [];
        if (!dates.length) return { shapes, annotations };

        const xFirst = dates[0];
        const xLast = dates[dates.length - 1];

        drawings.forEach((d) => {
            if (d.type === "hline") {
                const y = transformScalar(d.y0, baseClose);
                shapes.push({
                    type: "line", xref: "x", yref: "y",
                    x0: xFirst, x1: xLast, y0: y, y1: y,
                    line: { color: pal.accent, width: 1.5, dash: "dash" },
                });
                annotations.push({
                    xref: "paper", yref: "y", x: 1, y: y, xanchor: "right", yanchor: "bottom",
                    text: ` ${fmtNum(y)}${prefs.pctMode ? "%" : ""} `,
                    showarrow: false, font: { size: 10, color: "#14212C" },
                    bgcolor: pal.accent, borderpad: 2,
                });
            } else if (d.type === "trendline") {
                const y0 = transformScalar(d.y0, baseClose);
                const y1 = transformScalar(d.y1, baseClose);
                shapes.push({
                    type: "line", xref: "x", yref: "y",
                    x0: dates[d.i0], x1: dates[d.i1], y0: y0, y1: y1,
                    line: { color: pal.accent, width: 2 },
                });
            } else if (d.type === "channel") {
                const y0 = transformScalar(d.y0, baseClose);
                const y1 = transformScalar(d.y1, baseClose);
                const y2 = transformScalar(d.y2, baseClose);
                const y3 = transformScalar(d.y3, baseClose);
                shapes.push({
                    type: "line", xref: "x", yref: "y",
                    x0: dates[d.i0], x1: dates[d.i1], y0: y0, y1: y1,
                    line: { color: pal.accent, width: 1.8 },
                });
                shapes.push({
                    type: "line", xref: "x", yref: "y",
                    x0: dates[d.i0], x1: dates[d.i1], y0: y2, y1: y3,
                    line: { color: pal.accent, width: 1.8 },
                });
                // Remplissage léger entre les deux droites
                shapes.push({
                    type: "line", xref: "x", yref: "y",
                    x0: dates[d.i0], x1: dates[d.i0], y0: y0, y1: y2,
                    line: { color: pal.accent, width: 1, dash: "dot" },
                });
                shapes.push({
                    type: "line", xref: "x", yref: "y",
                    x0: dates[d.i1], x1: dates[d.i1], y0: y1, y1: y3,
                    line: { color: pal.accent, width: 1, dash: "dot" },
                });
            } else if (d.type === "fib") {
                const levels = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
                const colors = ["#9c988e", "#e66101", "#d9ab55", "#1FA37A", "#4da3c7", "#b388eb", "#9c988e"];
                const iStart = Math.min(d.i0, d.i1);
                const iEnd = Math.max(d.i0, d.i1);
                const yStart = transformScalar(d.y0, baseClose);
                const yEnd = transformScalar(d.y1, baseClose);
                const diff = yEnd - yStart;

                levels.forEach((lvl, k) => {
                    const yLvl = yEnd - diff * lvl;
                    shapes.push({
                        type: "line", xref: "x", yref: "y",
                        x0: dates[iStart], x1: dates[iEnd], y0: yLvl, y1: yLvl,
                        line: { color: colors[k], width: 1.1, dash: lvl === 0 || lvl === 1 ? "solid" : "dot" },
                    });
                    annotations.push({
                        xref: "x", yref: "y", x: dates[iStart], y: yLvl,
                        xanchor: "left", yanchor: "bottom",
                        text: `${(lvl * 100).toFixed(1)}% (${fmtNum(yLvl)})`,
                        showarrow: false, font: { size: 9.5, color: colors[k] },
                    });
                });
            } else if (d.type === "measure") {
                const iStart = Math.min(d.i0, d.i1);
                const iEnd = Math.max(d.i0, d.i1);
                const y0 = transformScalar(d.y0, baseClose);
                const y1 = transformScalar(d.y1, baseClose);
                const isUp = d.y1 >= d.y0;
                const col = isUp ? pal.up : pal.down;
                const fill = isUp ? "rgba(31, 163, 122, 0.16)" : "rgba(212, 69, 90, 0.16)";
                const pct = d.y0 ? ((d.y1 - d.y0) / d.y0) * 100 : 0;
                const delta = d.y1 - d.y0;
                const bars = Math.abs(d.i1 - d.i0);

                let volSum = 0;
                for (let k = iStart; k <= iEnd; k++) {
                    volSum += chartData.ohlcv.volume[k] || 0;
                }

                shapes.push({
                    type: "rect", xref: "x", yref: "y",
                    x0: dates[iStart], x1: dates[iEnd], y0: y0, y1: y1,
                    fillcolor: fill, line: { color: col, width: 1.3 },
                });
                annotations.push({
                    xref: "x", yref: "y",
                    x: dates[Math.round((iStart + iEnd) / 2)],
                    y: Math.max(y0, y1),
                    xanchor: "center", yanchor: "bottom",
                    text: ` ${delta >= 0 ? "+" : ""}${fmtNum(delta)} (${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%) | ${bars} barres | Vol ${fmtVol(volSum)} `,
                    showarrow: false, font: { size: 10.5, color: "#ffffff" },
                    bgcolor: col, borderpad: 3,
                });
            } else if (d.type === "long" || d.type === "short") {
                const isLong = d.type === "long";
                const entry = d.y0;
                const slPct = (d.slPct || 3) / 100;
                const tpPct = (d.tpPct || 6) / 100;
                const slPrice = isLong ? entry * (1 - slPct) : entry * (1 + slPct);
                const tpPrice = isLong ? entry * (1 + tpPct) : entry * (1 - tpPct);
                const rr = (tpPct / slPct).toFixed(2);

                const iStart = d.i0;
                const iEnd = Math.min(dates.length - 1, d.i0 + Math.max(12, Math.round(dates.length * 0.12)));

                const yEntry = transformScalar(entry, baseClose);
                const ySl = transformScalar(slPrice, baseClose);
                const yTp = transformScalar(tpPrice, baseClose);

                shapes.push({
                    type: "rect", xref: "x", yref: "y",
                    x0: dates[iStart], x1: dates[iEnd], y0: yEntry, y1: yTp,
                    fillcolor: "rgba(31, 163, 122, 0.22)", line: { color: pal.up, width: 1 },
                });
                shapes.push({
                    type: "rect", xref: "x", yref: "y",
                    x0: dates[iStart], x1: dates[iEnd], y0: yEntry, y1: ySl,
                    fillcolor: "rgba(212, 69, 90, 0.22)", line: { color: pal.down, width: 1 },
                });
                annotations.push({
                    xref: "x", yref: "y", x: dates[iStart], y: yTp,
                    xanchor: "left", yanchor: isLong ? "bottom" : "top",
                    text: ` ${isLong ? "LONG" : "SHORT"} R/R ${rr} | TP ${fmtNum(yTp)} | SL ${fmtNum(ySl)} `,
                    showarrow: false, font: { size: 10, color: "#ffffff" },
                    bgcolor: pal.up, borderpad: 2,
                });
            }
        });

        return { shapes, annotations };
    }

    function renderChart() {
        if (!chartData || !chartData.dates || !chartData.dates.length) return;
        const pal = getPalette();
        const dates = chartData.dates;
        const ohlcSrc = prefs.chartType === "heikin_ashi" ? chartData.heikin_ashi : chartData.ohlcv;
        const baseClose = firstValid(chartData.ohlcv.close);

        const o = transformSeries(ohlcSrc.open, baseClose);
        const h = transformSeries(ohlcSrc.high, baseClose);
        const l = transformSeries(ohlcSrc.low, baseClose);
        const c = transformSeries(ohlcSrc.close, baseClose);

        const traces = [];
        const shapes = [];
        const annotations = [];

        // 1. Tracé principal du prix
        if (prefs.chartType === "candlestick" || prefs.chartType === "heikin_ashi") {
            traces.push({
                x: dates, open: o, high: h, low: l, close: c,
                type: "candlestick",
                name: prefs.chartType === "heikin_ashi" ? "Heikin-Ashi" : chartData.ticker,
                increasing: { line: { color: pal.up, width: 1 }, fillcolor: pal.up },
                decreasing: { line: { color: pal.down, width: 1 }, fillcolor: pal.down },
                yaxis: "y",
            });
        } else if (prefs.chartType === "ohlc") {
            traces.push({
                x: dates, open: o, high: h, low: l, close: c,
                type: "ohlc", name: chartData.ticker,
                increasing: { line: { color: pal.up, width: 1.3 } },
                decreasing: { line: { color: pal.down, width: 1.3 } },
                yaxis: "y",
            });
        } else if (prefs.chartType === "area") {
            traces.push({
                x: dates, y: c, type: "scatter", mode: "lines", name: chartData.ticker,
                line: { color: pal.accent, width: 2 },
                fill: prefs.logScale ? "none" : "tozeroy",
                fillcolor: isLight() ? "rgba(13, 91, 124, 0.12)" : "rgba(217, 171, 85, 0.14)",
                yaxis: "y",
            });
        } else {
            traces.push({
                x: dates, y: c, type: "scatter", mode: "lines", name: chartData.ticker,
                line: { color: pal.accent, width: 2 }, yaxis: "y",
            });
        }

        // 2. Indicateurs de tendance sur le prix
        const ind = chartData.indicateurs || {};
        const maConfigs = [
            ["sma20", ind.sma20, "SMA 20", pal.sma20, 1.3],
            ["sma50", ind.sma50, "SMA 50", pal.sma50, 1.5],
            ["sma200", ind.sma200, "SMA 200", pal.sma200, 1.6],
            ["ema9", ind.ema9, "EMA 9", pal.ema9, 1.2],
            ["ema21", ind.ema21, "EMA 21", pal.ema21, 1.3],
            ["ema50", ind.ema50, "EMA 50", pal.ema50, 1.4],
        ];
        maConfigs.forEach(([key, serie, label, col, width]) => {
            if (prefs.ind[key] && Array.isArray(serie) && serie.some((v) => v !== null)) {
                traces.push({
                    x: dates, y: transformSeries(serie, baseClose),
                    type: "scatter", mode: "lines", name: label,
                    line: { color: col, width: width }, yaxis: "y",
                });
            }
        });

        // Golden Cross / Death Cross quand SMA50 et SMA200 sont actives
        if (prefs.ind.sma50 && prefs.ind.sma200 && Array.isArray(ind.crosses) && ind.crosses.length) {
            const gx = [], gy = [], gtxt = [], dx = [], dy = [], dtxt = [];
            ind.crosses.forEach((cr) => {
                const idx = cr.idx;
                const val = transformScalar(ind.sma50[idx], baseClose);
                if (val === null) return;
                if (cr.type === "golden") {
                    gx.push(dates[idx]); gy.push(val); gtxt.push(cr.label);
                } else {
                    dx.push(dates[idx]); dy.push(val); dtxt.push(cr.label);
                }
            });
            if (gx.length) {
                traces.push({
                    x: gx, y: gy, text: gtxt, type: "scatter", mode: "markers",
                    name: "Golden Cross", marker: { symbol: "triangle-up", size: 11, color: pal.up }, yaxis: "y",
                });
            }
            if (dx.length) {
                traces.push({
                    x: dx, y: dy, text: dtxt, type: "scatter", mode: "markers",
                    name: "Death Cross", marker: { symbol: "triangle-down", size: 11, color: pal.down }, yaxis: "y",
                });
            }
        }

        // Bandes de Bollinger
        if (prefs.ind.bollinger && Array.isArray(ind.bb_upper)) {
            traces.push({
                x: dates, y: transformSeries(ind.bb_upper, baseClose),
                type: "scatter", mode: "lines", name: "Bollinger Haut",
                line: { color: pal.bb, width: 1 }, showlegend: false, yaxis: "y",
            });
            traces.push({
                x: dates, y: transformSeries(ind.bb_lower, baseClose),
                type: "scatter", mode: "lines", name: "Bollinger Bas",
                line: { color: pal.bb, width: 1 }, fill: "tonexty", fillcolor: pal.bbFill,
                showlegend: false, yaxis: "y",
            });
        }

        // Nuage Ichimoku
        if (prefs.ind.ichimoku) {
            traces.push(...buildIchimokuTraces(dates, ind, baseClose));
        }

        // VWAP
        if (prefs.ind.vwap && Array.isArray(ind.vwap)) {
            traces.push({
                x: dates, y: transformSeries(ind.vwap, baseClose),
                type: "scatter", mode: "lines", name: "VWAP",
                line: { color: pal.vwap, width: 1.5, dash: "dashdot" }, yaxis: "y",
            });
        }

        // Supertrend
        if (prefs.ind.supertrend && Array.isArray(ind.supertrend)) {
            traces.push(...buildSupertrendTraces(dates, ind, baseClose, pal));
        }

        // 3. Comparaison Indice ou Concurrent
        if (chartData.benchmark && Array.isArray(chartData.benchmark.close)) {
            const bRaw = chartData.benchmark.close;
            const bBase = firstValid(bRaw);
            if (bBase && baseClose) {
                const bAligned = bRaw.map((v) => {
                    if (v === null) return null;
                    if (prefs.pctMode) return Number((((v / bBase) - 1) * 100).toFixed(3));
                    return Number(((v / bBase) * baseClose).toFixed(4));
                });
                traces.push({
                    x: dates, y: bAligned, type: "scatter", mode: "lines",
                    name: `Comp. ${chartData.benchmark.nom || chartData.benchmark.ticker}`,
                    line: { color: pal.bench, width: 1.8 }, yaxis: "y",
                });
            }
        }

        // 4. Surcouches quantitatives (DCF, 52 sem., Agenda R/D)
        const niv = chartData.niveaux || {};
        if (prefs.ovl.dcf) {
            [
                ["DCF Bear", niv.valo_bear, pal.down],
                ["DCF Base", niv.valo_base, pal.accent],
                ["DCF Bull", niv.valo_bull, pal.up],
            ].forEach(([lbl, val, col]) => {
                if (val !== null && val !== undefined && !Number.isNaN(Number(val))) {
                    const yv = transformScalar(Number(val), baseClose);
                    shapes.push({
                        type: "line", xref: "paper", yref: "y", x0: 0, x1: 1, y0: yv, y1: yv,
                        line: { color: col, width: 1.2, dash: "dash" },
                    });
                    annotations.push({
                        xref: "paper", yref: "y", x: 0.01, y: yv, xanchor: "left", yanchor: "bottom",
                        text: `${lbl}: ${fmtNum(yv)}`, showarrow: false, font: { size: 10, color: col },
                    });
                }
            });
        }

        if (prefs.ovl.w52) {
            [
                ["Plus Haut 52s", niv.high_52w, pal.up],
                ["Plus Bas 52s", niv.low_52w, pal.down],
            ].forEach(([lbl, val, col]) => {
                if (val !== null && val !== undefined) {
                    const yv = transformScalar(Number(val), baseClose);
                    shapes.push({
                        type: "line", xref: "paper", yref: "y", x0: 0, x1: 1, y0: yv, y1: yv,
                        line: { color: col, width: 1, dash: "dot" },
                    });
                    annotations.push({
                        xref: "paper", yref: "y", x: 0.99, y: yv, xanchor: "right", yanchor: "bottom",
                        text: `${lbl}: ${fmtNum(yv)}`, showarrow: false, font: { size: 9.5, color: col },
                    });
                }
            });
        }

        if (prefs.ovl.events && Array.isArray(chartData.evenements)) {
            const evX = [], evY = [], evTxt = [], evCol = [], evHover = [];
            chartData.evenements.forEach((ev) => {
                const dPrefix = String(ev.date || "").slice(0, 10);
                let idx = dates.findIndex((dt) => dt.startsWith(dPrefix));
                if (idx === -1 && ev.futur) idx = dates.length - 1;
                if (idx >= 0) {
                    evX.push(dates[idx]);
                    evY.push(l[idx] !== null ? l[idx] : c[idx]);
                    evTxt.push(ev.type || "E");
                    evCol.push(ev.type === "R" ? "#4da3c7" : "#d9ab55");
                    evHover.push(`${ev.date} — ${ev.label}`);
                }
            });
            if (evX.length) {
                traces.push({
                    x: evX, y: evY, text: evTxt, customdata: evHover,
                    hovertemplate: "%{customdata}<extra></extra>",
                    type: "scatter", mode: "markers+text", name: "Agenda (R/D)",
                    textposition: "middle center", textfont: { size: 9, color: "#14212C", family: "IBM Plex Sans" },
                    marker: { size: 17, color: evCol, line: { color: pal.bg, width: 1 } },
                    yaxis: "y",
                });
            }
        }

        // 5. Profil de Volume Horizontal (VPVR)
        let maxVpvr = 0;
        if (prefs.ind.vpvr && chartData.vpvr && Array.isArray(chartData.vpvr.bins) && chartData.vpvr.bins.length) {
            const bins = chartData.vpvr.bins;
            const yBins = bins.map((b) => transformScalar(b.prix_milieu, baseClose));
            const vUp = bins.map((b) => b.vol_hausse);
            const vDown = bins.map((b) => b.vol_baisse);
            maxVpvr = Math.max(...bins.map((b) => b.vol_total), 1);

            traces.push({
                x: vUp, y: yBins, type: "bar", orientation: "h", name: "VPVR Achat",
                xaxis: "x99", yaxis: "y", showlegend: false, hoverinfo: "skip",
                marker: { color: "rgba(31, 163, 122, 0.28)" },
            });
            traces.push({
                x: vDown, y: yBins, type: "bar", orientation: "h", name: "VPVR Vente",
                xaxis: "x99", yaxis: "y", showlegend: false, hoverinfo: "skip",
                marker: { color: "rgba(212, 69, 90, 0.28)" },
            });

            if (chartData.vpvr.poc !== null && chartData.vpvr.poc !== undefined) {
                const pocY = transformScalar(chartData.vpvr.poc, baseClose);
                shapes.push({
                    type: "line", xref: "paper", yref: "y", x0: 0.75, x1: 1, y0: pocY, y1: pocY,
                    line: { color: pal.accent, width: 1.6 },
                });
                annotations.push({
                    xref: "paper", yref: "y", x: 0.99, y: pocY, xanchor: "right", yanchor: "bottom",
                    text: `POC ${fmtNum(pocY)}`, showarrow: false, font: { size: 9.5, color: pal.accent },
                });
            }
        }

        // 6. Calcul dynamique des domaines verticaux (Prix + Volume + Oscillateurs actifs)
        const activeSubpanels = [];
        if (prefs.ind.volume) activeSubpanels.push("volume");
        ["rsi", "macd", "stoch", "atr", "obv", "adx"].forEach((k) => {
            if (prefs.osc[k]) activeSubpanels.push(k);
        });

        const nSub = activeSubpanels.length;
        const gap = 0.022;
        const subHeight = nSub === 0 ? 0 : Math.min(0.14, 0.46 / nSub);
        const totalSubSpace = nSub * (subHeight + gap);
        const mainBottom = Math.max(0.38, totalSubSpace);

        const layout = {
            paper_bgcolor: pal.bg,
            plot_bgcolor: pal.bg,
            font: { family: "IBM Plex Sans, sans-serif", size: 11, color: pal.text },
            margin: { l: 48, r: 54, t: 34, b: 28 },
            barmode: "stack",
            dragmode: activeTool === "cursor" ? "pan" : false,
            hovermode: "x unified",
            hoverlabel: { bgcolor: pal.bg, bordercolor: pal.line, font: { size: 11, color: pal.text } },
            legend: { orientation: "h", x: 0, y: 1.03, font: { size: 10.5 } },
            xaxis: {
                type: "category",
                domain: [0, 1],
                rangeslider: { visible: false },
                gridcolor: pal.grid,
                linecolor: pal.line,
                showticklabels: nSub === 0,
                nticks: 10,
                showspikes: true,
                spikemode: "across",
                spikesnap: "cursor",
                spikecolor: pal.muted,
                spikethickness: 1,
                spikedash: "dot",
            },
            yaxis: {
                domain: [mainBottom, 1],
                side: "right",
                type: prefs.logScale && !prefs.pctMode ? "log" : "linear",
                gridcolor: pal.grid,
                linecolor: pal.line,
                ticksuffix: prefs.pctMode ? " %" : "",
                showspikes: true,
                spikemode: "across",
                spikecolor: pal.muted,
                spikethickness: 1,
                spikedash: "dot",
            },
        };

        if (maxVpvr > 0) {
            layout.xaxis99 = {
                overlaying: "x",
                side: "top",
                range: [maxVpvr * 4.5, 0],
                showgrid: false,
                showticklabels: false,
                zeroline: false,
                fixedrange: true,
            };
        }

        const oscData = chartData.oscillateurs || {};
        activeSubpanels.forEach((panelKey, idx) => {
            const axisNum = idx + 2;
            const yKey = "yaxis" + axisNum;
            const yRef = "y" + axisNum;
            const top = mainBottom - gap - idx * (subHeight + gap);
            const bottom = Math.max(0, top - subHeight);
            const isBottomAxis = idx === nSub - 1;

            layout[yKey] = {
                domain: [bottom, top],
                side: "right",
                gridcolor: pal.grid,
                linecolor: pal.line,
                nticks: 3,
                zeroline: false,
            };

            if (isBottomAxis) {
                layout.xaxis.showticklabels = true;
            }

            if (panelKey === "volume") {
                const volColors = chartData.ohlcv.close.map((cl, k) =>
                    cl >= chartData.ohlcv.open[k] ? pal.up : pal.down
                );
                traces.push({
                    x: dates, y: chartData.ohlcv.volume, type: "bar", name: "Volume",
                    marker: { color: volColors }, yaxis: yRef, showlegend: false,
                });
                traces.push({
                    x: dates, y: chartData.ohlcv.vol_ma20, type: "scatter", mode: "lines",
                    name: "Vol MM20", line: { color: pal.accent, width: 1.1 }, yaxis: yRef, showlegend: false,
                });
            } else if (panelKey === "rsi") {
                layout[yKey].range = [0, 100];
                traces.push({
                    x: dates, y: oscData.rsi, type: "scatter", mode: "lines",
                    name: "RSI (14)", line: { color: pal.sma200, width: 1.4 }, yaxis: yRef, showlegend: false,
                });
                [30, 70].forEach((lvl) => {
                    shapes.push({
                        type: "line", xref: "paper", yref: yRef, x0: 0, x1: 1, y0: lvl, y1: lvl,
                        line: { color: pal.line, width: 1, dash: "dot" },
                    });
                });
            } else if (panelKey === "macd") {
                const histColors = (oscData.macd_hist || []).map((v) => (v >= 0 ? pal.up : pal.down));
                traces.push({
                    x: dates, y: oscData.macd_hist, type: "bar", name: "MACD Hist",
                    marker: { color: histColors }, yaxis: yRef, showlegend: false,
                });
                traces.push({
                    x: dates, y: oscData.macd, type: "scatter", mode: "lines",
                    name: "MACD", line: { color: pal.sma200, width: 1.3 }, yaxis: yRef, showlegend: false,
                });
                traces.push({
                    x: dates, y: oscData.macd_signal, type: "scatter", mode: "lines",
                    name: "Signal", line: { color: pal.sma50, width: 1.3 }, yaxis: yRef, showlegend: false,
                });
            } else if (panelKey === "stoch") {
                layout[yKey].range = [0, 100];
                traces.push({
                    x: dates, y: oscData.stoch_k, type: "scatter", mode: "lines",
                    name: "Stoch %K", line: { color: pal.sma20, width: 1.3 }, yaxis: yRef, showlegend: false,
                });
                traces.push({
                    x: dates, y: oscData.stoch_d, type: "scatter", mode: "lines",
                    name: "Stoch %D", line: { color: pal.ema9, width: 1.2 }, yaxis: yRef, showlegend: false,
                });
                [20, 80].forEach((lvl) => {
                    shapes.push({
                        type: "line", xref: "paper", yref: yRef, x0: 0, x1: 1, y0: lvl, y1: lvl,
                        line: { color: pal.line, width: 1, dash: "dot" },
                    });
                });
            } else if (panelKey === "atr") {
                traces.push({
                    x: dates, y: oscData.atr, type: "scatter", mode: "lines",
                    name: "ATR (14)", line: { color: pal.ema21, width: 1.4 }, yaxis: yRef, showlegend: false,
                });
            } else if (panelKey === "obv") {
                traces.push({
                    x: dates, y: oscData.obv, type: "scatter", mode: "lines",
                    name: "OBV", line: { color: pal.sma20, width: 1.4 }, yaxis: yRef, showlegend: false,
                });
            } else if (panelKey === "adx") {
                traces.push({
                    x: dates, y: oscData.adx, type: "scatter", mode: "lines",
                    name: "ADX", line: { color: pal.accent, width: 1.5 }, yaxis: yRef, showlegend: false,
                });
                traces.push({
                    x: dates, y: oscData.plus_di, type: "scatter", mode: "lines",
                    name: "+DI", line: { color: pal.up, width: 1.1 }, yaxis: yRef, showlegend: false,
                });
                traces.push({
                    x: dates, y: oscData.minus_di, type: "scatter", mode: "lines",
                    name: "-DI", line: { color: pal.down, width: 1.1 }, yaxis: yRef, showlegend: false,
                });
                shapes.push({
                    type: "line", xref: "paper", yref: yRef, x0: 0, x1: 1, y0: 25, y1: 25,
                    line: { color: pal.line, width: 1, dash: "dot" },
                });
            }
        });

        // 7. Ajout des dessins utilisateur sauvegardés
        const userShapes = buildDrawingShapesAndAnnotations(dates, baseClose, pal);
        layout.shapes = shapes.concat(userShapes.shapes);
        layout.annotations = annotations.concat(userShapes.annotations);

        const config = {
            responsive: true,
            displayModeBar: false,
            scrollZoom: true,
            doubleClick: "reset+autosize",
        };

        Plotly.react(chartDiv, traces, layout, config).then(() => {
            if (!chartInitialized) {
                chartInitialized = true;
                attachPlotlyEvents();
            }
            updateHUD(dates.length - 1);
        });
    }

    // -------------------------------------------------------------------------
    // Conversion clic souris -> coordonnées de données + Mode Aimant
    // -------------------------------------------------------------------------
    function getDataCoordsFromMouse(evt) {
        if (!chartDiv || !chartDiv._fullLayout || !chartData) return null;
        const xaxis = chartDiv._fullLayout.xaxis;
        const yaxis = chartDiv._fullLayout.yaxis;
        if (!xaxis || !yaxis) return null;

        const rect = chartDiv.getBoundingClientRect();
        const px = evt.clientX - rect.left - xaxis._offset;
        const py = evt.clientY - rect.top - yaxis._offset;

        if (px < 0 || px > xaxis._length || py < 0 || py > yaxis._length) return null;

        const rawX = xaxis.p2d(px);
        const idx = Math.max(0, Math.min(chartData.dates.length - 1, Math.round(rawX)));
        const rawY = yaxis.p2d(py);
        let yDisplay = yaxis.type === "log" ? Math.pow(10, rawY) : rawY;

        // Conversion inverse si mode % actif pour stocker le prix brut réel
        const baseClose = firstValid(chartData.ohlcv.close);
        let yPrice = prefs.pctMode && baseClose ? baseClose * (1 + yDisplay / 100) : yDisplay;
        
        // Aimant aux extrêmes de la bougie
        if (prefs.magnet) {
            const ohlc = prefs.chartType === "heikin_ashi" ? chartData.heikin_ashi : chartData.ohlcv;
            const candidates = [ohlc.open[idx], ohlc.high[idx], ohlc.low[idx], ohlc.close[idx]].filter(
                (v) => v !== null && v !== undefined
            );
            if (candidates.length) {
                let best = candidates[0];
                let bestDist = Math.abs(yPrice - best);
                candidates.forEach((cand) => {
                    const dist = Math.abs(yPrice - cand);
                    if (dist < bestDist) {
                        best = cand;
                        bestDist = dist;
                    }
                });
                yPrice = best;
            }
        }

        return { idx, yPrice };
    }

    function setActiveTool(tool) {
        activeTool = tool;
        pendingPoints = [];
        document.querySelectorAll("#tv-draw-tools [data-tool]").forEach((btn) => {
            btn.classList.toggle("actif", btn.dataset.tool === tool);
        });

        rrBar.style.display = tool === "long" || tool === "short" ? "flex" : "none";
        if (tool === "long" || tool === "short") {
            document.getElementById("rr-mode-lbl").textContent =
                tool === "long" ? "Position Longue" : "Position Courte";
            document.getElementById("rr-mode-lbl").style.color = tool === "long" ? "var(--up)" : "var(--down)";
        }

        const hints = {
            trendline: "Droite de tendance : cliquez sur le 1er point d'ancrage (Échap pour annuler)",
            channel: "Canal oblique : cliquez sur le 1er point de la ligne de base",
            hline: "Niveau horizontal : cliquez sur le prix souhaité",
            fib: "Fibonacci : cliquez sur le point bas (ou haut) de départ",
            measure: "Règle de mesure : cliquez sur la bougie de départ",
        };
        if (hints[tool]) {
            hintBar.textContent = hints[tool];
            hintBar.style.display = "block";
        } else {
            hintBar.style.display = "none";
        }

        if (chartDiv && chartDiv._fullLayout) {
            Plotly.relayout(chartDiv, { dragmode: tool === "cursor" ? "pan" : false });
        }
    }

    function attachPlotlyEvents() {
        chartDiv.on("plotly_hover", function (ev) {
            if (ev && ev.points && ev.points.length) {
                const pt = ev.points[0];
                const idx = typeof pt.pointIndex === "number" ? pt.pointIndex : chartData.dates.indexOf(pt.x);
                if (idx >= 0) updateHUD(idx);
            }
        });

        chartDiv.on("plotly_unhover", function () {
            if (chartData && chartData.dates) updateHUD(chartData.dates.length - 1);
        });

        chartDiv.addEventListener("click", function (evt) {
            const toolToUse = evt.shiftKey ? "measure" : activeTool;
            if (toolToUse === "cursor") return;

            const pt = getDataCoordsFromMouse(evt);
            if (!pt) return;

            if (toolToUse === "hline") {
                drawings.push({ type: "hline", y0: pt.yPrice });
                saveDrawings();
                setActiveTool("cursor");
                renderChart();
            } else if (toolToUse === "long" || toolToUse === "short") {
                const slPct = parseFloat(document.getElementById("inp-rr-sl").value) || 3;
                const tpPct = parseFloat(document.getElementById("inp-rr-tp").value) || 6;
                drawings.push({ type: toolToUse, i0: pt.idx, y0: pt.yPrice, slPct, tpPct });
                saveDrawings();
                setActiveTool("cursor");
                renderChart();
            } else if (toolToUse === "trendline" || toolToUse === "fib" || toolToUse === "measure") {
                pendingPoints.push(pt);
                if (pendingPoints.length === 1) {
                    hintBar.textContent = "Cliquez sur le 2e point pour terminer le tracé";
                } else if (pendingPoints.length >= 2) {
                    drawings.push({
                        type: toolToUse,
                        i0: pendingPoints[0].idx,
                        y0: pendingPoints[0].yPrice,
                        i1: pendingPoints[1].idx,
                        y1: pendingPoints[1].yPrice,
                    });
                    saveDrawings();
                    setActiveTool("cursor");
                    renderChart();
                }
            } else if (toolToUse === "channel") {
                pendingPoints.push(pt);
                if (pendingPoints.length === 1) {
                    hintBar.textContent = "Canal (2/3) : cliquez sur le 2e point de la droite principale";
                } else if (pendingPoints.length === 2) {
                    hintBar.textContent = "Canal (3/3) : cliquez pour fixer la largeur du canal parallèle";
                } else if (pendingPoints.length >= 3) {
                    const p0 = pendingPoints[0], p1 = pendingPoints[1], p2 = pendingPoints[2];
                    const slope = p1.idx !== p0.idx ? (p1.yPrice - p0.yPrice) / (p1.idx - p0.idx) : 0;
                    const baseAtP2 = p0.yPrice + slope * (p2.idx - p0.idx);
                    const dy = p2.yPrice - baseAtP2;
                    drawings.push({
                        type: "channel",
                        i0: p0.idx, y0: p0.yPrice,
                        i1: p1.idx, y1: p1.yPrice,
                        y2: p0.yPrice + dy, y3: p1.yPrice + dy,
                    });
                    saveDrawings();
                    setActiveTool("cursor");
                    renderChart();
                }
            }
        });
    }

    // -------------------------------------------------------------------------
    // Chargement des données depuis l'API
    // -------------------------------------------------------------------------
    async function loadChartData(periode, cmpTicker) {
        loaderEl.style.display = "flex";
        try {
            const params = new URLSearchParams({ periode: periode || currentPeriode });
            if (cmpTicker) params.set("compare", cmpTicker);
            const resp = await fetch(`/api/graph-data/${encodeURIComponent(TICKER)}?${params.toString()}`);
            if (!resp.ok) throw new Error("Données graphiques indisponibles");
            chartData = await resp.json();
            currentPeriode = chartData.periode || periode;

            // Mise à jour du libellé du bouton Benchmark par défaut
            const benchBtn = document.getElementById("btn-cmp-bench");
            if (benchBtn && chartData.benchmark_defaut) {
                benchBtn.textContent = `Comparer : ${chartData.benchmark_defaut.nom}`;
                benchBtn.classList.toggle("actif", compareTicker === chartData.benchmark_defaut.ticker);
            }

            renderChart();
        } catch (err) {
            loaderEl.innerHTML = `<span style="color:var(--down)">${err.message}</span>`;
            return;
        }
        loaderEl.style.display = "none";
    }

    // -------------------------------------------------------------------------
    // Initialisation des événements UI & raccourcis clavier
    // -------------------------------------------------------------------------
    function syncUIWithPrefs() {
        document.querySelectorAll("#tv-chart-types [data-type]").forEach((btn) => {
            btn.classList.toggle("actif", btn.dataset.type === prefs.chartType);
        });
        document.querySelectorAll("[data-ind]").forEach((cb) => {
            cb.checked = Boolean(prefs.ind[cb.dataset.ind]);
        });
        document.querySelectorAll("[data-osc]").forEach((cb) => {
            cb.checked = Boolean(prefs.osc[cb.dataset.osc]);
        });
        document.querySelectorAll("[data-ovl]").forEach((cb) => {
            cb.checked = Boolean(prefs.ovl[cb.dataset.ovl]);
        });
        document.getElementById("btn-scale-log").classList.toggle("actif", prefs.logScale);
        document.getElementById("btn-mode-pct").classList.toggle("actif", prefs.pctMode);
        document.getElementById("btn-magnet").classList.toggle("actif", prefs.magnet);
    }

    // Menus déroulants
    document.querySelectorAll("[data-dd-toggle]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            const targetId = btn.dataset.ddToggle;
            document.querySelectorAll(".tv-dropdown").forEach((dd) => {
                if (dd.id === targetId) dd.classList.toggle("ouvert");
                else dd.classList.remove("ouvert");
            });
        });
    });
    document.addEventListener("click", (e) => {
        if (!e.target.closest(".tv-dropdown")) {
            document.querySelectorAll(".tv-dropdown").forEach((dd) => dd.classList.remove("ouvert"));
        }
    });

    // Changement de période
    document.querySelectorAll("#tv-periodes [data-periode]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const p = btn.dataset.periode;
            document.querySelectorAll("#tv-periodes [data-periode]").forEach((b) => b.classList.remove("actif"));
            btn.classList.add("actif");
            loadChartData(p, compareTicker);
        });
    });

    // Type de représentation
    document.querySelectorAll("#tv-chart-types [data-type]").forEach((btn) => {
        btn.addEventListener("click", () => {
            prefs.chartType = btn.dataset.type;
            savePrefs();
            syncUIWithPrefs();
            renderChart();
        });
    });

    // Checkboxes Indicateurs / Oscillateurs / Surcouches
    document.querySelectorAll("[data-ind]").forEach((cb) => {
        cb.addEventListener("change", () => {
            prefs.ind[cb.dataset.ind] = cb.checked;
            savePrefs();
            renderChart();
        });
    });
    document.querySelectorAll("[data-osc]").forEach((cb) => {
        cb.addEventListener("change", () => {
            prefs.osc[cb.dataset.osc] = cb.checked;
            savePrefs();
            renderChart();
        });
    });
    document.querySelectorAll("[data-ovl]").forEach((cb) => {
        cb.addEventListener("change", () => {
            prefs.ovl[cb.dataset.ovl] = cb.checked;
            savePrefs();
            renderChart();
        });
    });

    // Comparaison Indice / Concurrent
    document.getElementById("btn-cmp-bench").addEventListener("click", () => {
        if (!chartData || !chartData.benchmark_defaut) return;
        const bTk = chartData.benchmark_defaut.ticker;
        compareTicker = compareTicker === bTk ? "" : bTk;
        document.getElementById("inp-cmp-ticker").value = compareTicker;
        loadChartData(currentPeriode, compareTicker);
    });
    document.getElementById("btn-cmp-apply").addEventListener("click", () => {
        compareTicker = document.getElementById("inp-cmp-ticker").value.trim().toUpperCase();
        loadChartData(currentPeriode, compareTicker);
    });
    document.getElementById("inp-cmp-ticker").addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
            compareTicker = e.target.value.trim().toUpperCase();
            loadChartData(currentPeriode, compareTicker);
        }
    });
    document.getElementById("btn-cmp-clear").addEventListener("click", () => {
        compareTicker = "";
        document.getElementById("inp-cmp-ticker").value = "";
        loadChartData(currentPeriode, "");
    });

    // Échelle Log, Mode %, Reset Zoom, Plein écran
    document.getElementById("btn-scale-log").addEventListener("click", () => {
        prefs.logScale = !prefs.logScale;
        if (prefs.logScale) prefs.pctMode = false;
        savePrefs();
        syncUIWithPrefs();
        renderChart();
    });
    document.getElementById("btn-mode-pct").addEventListener("click", () => {
        prefs.pctMode = !prefs.pctMode;
        if (prefs.pctMode) prefs.logScale = false;
        savePrefs();
        syncUIWithPrefs();
        renderChart();
    });
    document.getElementById("btn-reset-zoom").addEventListener("click", () => {
        if (chartDiv) Plotly.relayout(chartDiv, { "xaxis.autorange": true, "yaxis.autorange": true });
    });
    document.getElementById("btn-fullscreen").addEventListener("click", () => {
        try {
            if (document.fullscreenElement) {
                document.exitFullscreen();
            } else if (window.frameElement && window.frameElement.requestFullscreen) {
                window.frameElement.requestFullscreen();
            } else if (document.documentElement.requestFullscreen) {
                document.documentElement.requestFullscreen();
            }
        } catch (e) {}
    });

    // Outils de dessin & Aimant
    document.querySelectorAll("#tv-draw-tools [data-tool]").forEach((btn) => {
        btn.addEventListener("click", () => setActiveTool(btn.dataset.tool));
    });
    document.getElementById("btn-magnet").addEventListener("click", () => {
        prefs.magnet = !prefs.magnet;
        savePrefs();
        syncUIWithPrefs();
    });
    document.getElementById("btn-undo-draw").addEventListener("click", () => {
        if (drawings.length) {
            drawings.pop();
            saveDrawings();
            renderChart();
        }
    });
    document.getElementById("btn-clear-draw").addEventListener("click", () => {
        drawings = [];
        saveDrawings();
        renderChart();
    });

    // Mise à jour en direct du ratio R/R dans la barre Position Longue/Courte
    function updateRRPreview() {
        const sl = parseFloat(document.getElementById("inp-rr-sl").value) || 3;
        const tp = parseFloat(document.getElementById("inp-rr-tp").value) || 6;
        document.getElementById("rr-ratio-lbl").textContent = `R/R ${(tp / sl).toFixed(2)}`;
    }
    document.getElementById("inp-rr-sl").addEventListener("input", updateRRPreview);
    document.getElementById("inp-rr-tp").addEventListener("input", updateRRPreview);

    // Raccourcis clavier (Échap annule le tracé en cours, Ctrl+Z annule le dernier dessin)
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
            setActiveTool("cursor");
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
            if (document.activeElement && document.activeElement.tagName === "INPUT") return;
            e.preventDefault();
            if (drawings.length) {
                drawings.pop();
                saveDrawings();
                renderChart();
            }
        }
    });

    // Démarrage
    syncUIWithPrefs();
    loadChartData(currentPeriode, "");
})();