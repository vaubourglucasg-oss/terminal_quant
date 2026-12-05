/* app/static/chart_studio.js — Studio graphique interactif Terminal Quant */
(function () {
    "use strict";

    const studio = document.getElementById("tv-studio");
    if (!studio) return;

    const TICKER = studio.dataset.ticker;
    let currentPeriode = studio.dataset.periode || "1y";

    const PREFS_KEY = "tq_chart_prefs_v2";
    const DRAW_KEY = "tq_chart_drawings_" + TICKER;

    const DEFAULT_PREFS = {
        chartType: "candlestick",
        logScale: false,
        pctMode: false,
        magnet: false,
        showBench: true,
        showReading: true,
        autoY: true,
        ind: {
            sma20: false,
            sma50: true,
            sma200: true,
            ema9: false,
            ema21: false,
            ema50: false,
            bollinger: false,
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
                showBench: raw.showBench === undefined ? DEFAULT_PREFS.showBench : Boolean(raw.showBench),
                showReading: raw.showReading === undefined ? DEFAULT_PREFS.showReading : Boolean(raw.showReading),
                autoY: raw.autoY === undefined ? DEFAULT_PREFS.autoY : Boolean(raw.autoY),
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
    // "AUTO" = indice d'appartenance du titre (résolu côté serveur : S&P 500, CAC 40, DAX…)
    let compareTicker = prefs.showBench ? "AUTO" : "";
    let viewRange = null;      // zone visible (indices de barres) après zoom / déplacement
    let fitSeries = [];        // séries utilisées pour ajuster l'axe des prix à la zone visible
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
    // Helpers de lecture (dernières valeurs, pourcentages, axe du temps en français)
    // -------------------------------------------------------------------------
    const MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

    function isNum(v) {
        return v !== null && v !== undefined && typeof v === "number" && !Number.isNaN(v);
    }

    function lastIndexValid(arr) {
        if (!Array.isArray(arr)) return -1;
        for (let i = arr.length - 1; i >= 0; i--) if (isNum(arr[i])) return i;
        return -1;
    }

    function lastValid(arr) {
        const i = lastIndexValid(arr);
        return i >= 0 ? arr[i] : null;
    }

    function firstValidIn(arr, i0, i1) {
        for (let i = i0; i <= i1; i++) if (isNum(arr[i]) && arr[i] !== 0) return arr[i];
        return null;
    }

    function lastValidIn(arr, i0, i1) {
        for (let i = i1; i >= i0; i--) if (isNum(arr[i]) && arr[i] !== 0) return arr[i];
        return null;
    }

    function fmtPct(v, dec) {
        if (!isNum(v)) return "—";
        const d = dec === undefined ? 1 : dec;
        return (v >= 0 ? "+" : "−") + Math.abs(v).toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }) + " %";
    }

    function fmtTickLabel(dateStr, prevStr, mode) {
        const y = dateStr.slice(0, 4), m = parseInt(dateStr.slice(5, 7), 10), d = parseInt(dateStr.slice(8, 10), 10);
        const mois = MOIS[m - 1] || "";
        if (mode === "intraday") {
            const hm = dateStr.slice(11, 16);
            return !prevStr || prevStr.slice(0, 10) !== dateStr.slice(0, 10) ? `${hm}<br>${d} ${mois}` : hm;
        }
        if (mode === "mois") return `${mois}<br>${y}`;
        const nouvelleAnnee = !prevStr || prevStr.slice(0, 4) !== y;
        return nouvelleAnnee ? `${d} ${mois}<br>${y}` : `${d} ${mois}`;
    }

    // Graduations de l'axe du temps : peu nombreuses, en français, adaptées à la zone visible
    function buildXTicks(a, b) {
        const dts = (chartData && chartData.dates) || [];
        const n = dts.length;
        if (!n) return { vals: [], txt: [] };
        const i0 = Math.max(0, Math.floor(a));
        const i1 = Math.min(n - 1, Math.ceil(b));
        const span = Math.max(1, i1 - i0);
        const w = (chartDiv && chartDiv.clientWidth) || 900;
        const cible = Math.max(4, Math.min(12, Math.floor(w / 115)));
        const step = Math.max(1, Math.round(span / cible));
        const intraday = /\d{2}:\d{2}$/.test(dts[0]);
        const mode = intraday ? "intraday" : (span > 300 && step >= 18 ? "mois" : "jour");
        const vals = [], txt = [];
        let prev = null;
        for (let i = i0; i <= i1; i += step) {
            vals.push(dts[i]);
            txt.push(fmtTickLabel(dts[i], prev, mode));
            prev = dts[i];
        }
        return { vals, txt };
    }

    // Ajuste l'axe des prix à ce qui est visible (comme TradingView en mode « auto »)
    function fitYRange(a, b, series) {
        const n = chartData && chartData.dates ? chartData.dates.length : 0;
        if (!n) return null;
        const i0 = Math.max(0, Math.ceil(a));
        const i1 = Math.min(n - 1, Math.floor(b));
        let lo = Infinity, hi = -Infinity;
        series.forEach((arr) => {
            if (!Array.isArray(arr)) return;
            for (let i = i0; i <= i1; i++) {
                const v = arr[i];
                if (isNum(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
            }
        });
        if (!isFinite(lo) || !isFinite(hi)) return null;
        if (prefs.logScale && !prefs.pctMode) {
            if (lo <= 0) return null;
            const pad = (Math.log10(hi) - Math.log10(lo)) * 0.06 || 0.02;
            return [Math.log10(lo) - pad, Math.log10(hi) + pad];
        }
        const pad = (hi - lo) * 0.06 || Math.abs(hi) * 0.02 || 1;
        return [lo - pad, hi + pad];
    }

    // Titre explicatif de chaque panneau sous le prix (valeur actuelle + interprétation en clair)
    function panelInfo(key, osc, pal) {
        const o = chartData.ohlcv;
        if (key === "volume") {
            const v = lastValid(o.volume), m = lastValid(o.vol_ma20);
            let t = `<b>Volume</b> · ${fmtVol(v)}`;
            if (isNum(m)) t += ` (moyenne 20 : ${fmtVol(m)})`;
            return { text: t, color: pal.muted };
        }
        if (key === "rsi") {
            const r = lastValid(osc.rsi);
            if (!isNum(r)) return { text: "<b>RSI (14)</b>", color: pal.muted };
            if (r >= 70) return { text: `<b>RSI (14)</b> · ${r.toFixed(0)} · surachat : forte hausse récente, risque de repli`, color: pal.accent };
            if (r <= 30) return { text: `<b>RSI (14)</b> · ${r.toFixed(0)} · survente : forte baisse récente, rebond possible`, color: pal.accent };
            return { text: `<b>RSI (14)</b> · ${r.toFixed(0)} · zone neutre (entre 30 et 70)`, color: pal.muted };
        }
        if (key === "macd") {
            const h = lastValid(osc.macd_hist);
            if (!isNum(h)) return { text: "<b>MACD (12, 26, 9)</b>", color: pal.muted };
            return h >= 0
                ? { text: "<b>MACD</b> · au-dessus de son signal : élan haussier", color: pal.up }
                : { text: "<b>MACD</b> · sous son signal : élan baissier", color: pal.down };
        }
        if (key === "stoch") {
            const k = lastValid(osc.stoch_k);
            if (!isNum(k)) return { text: "<b>Stochastique</b>", color: pal.muted };
            if (k >= 80) return { text: `<b>Stochastique</b> · ${k.toFixed(0)} · le cours est en haut de sa fourchette récente`, color: pal.accent };
            if (k <= 20) return { text: `<b>Stochastique</b> · ${k.toFixed(0)} · le cours est en bas de sa fourchette récente`, color: pal.accent };
            return { text: `<b>Stochastique</b> · ${k.toFixed(0)} · zone neutre`, color: pal.muted };
        }
        if (key === "atr") {
            const a = lastValid(osc.atr), c = lastValid(o.close);
            if (!isNum(a) || !isNum(c) || !c) return { text: "<b>ATR (14)</b> · volatilité", color: pal.muted };
            return { text: `<b>ATR (14)</b> · amplitude moyenne ${fmtNum(a)} par période (${(a / c * 100).toFixed(1)} % du prix)`, color: pal.muted };
        }
        if (key === "obv") {
            const i = lastIndexValid(osc.obv);
            if (i < 0) return { text: "<b>OBV</b>", color: pal.muted };
            const ref = osc.obv[Math.max(0, i - 20)];
            if (!isNum(ref)) return { text: "<b>OBV</b>", color: pal.muted };
            return osc.obv[i] >= ref
                ? { text: "<b>OBV</b> · en hausse sur 20 périodes : les volumes d'achat dominent", color: pal.up }
                : { text: "<b>OBV</b> · en baisse sur 20 périodes : les volumes de vente dominent", color: pal.down };
        }
        if (key === "adx") {
            const a = lastValid(osc.adx), p = lastValid(osc.plus_di), m = lastValid(osc.minus_di);
            if (!isNum(a)) return { text: "<b>ADX (14)</b>", color: pal.muted };
            if (a < 20) return { text: `<b>ADX (14)</b> · ${a.toFixed(0)} · pas de tendance nette`, color: pal.muted };
            const haussier = isNum(p) && isNum(m) ? p >= m : true;
            const force = a >= 25 ? "installée" : "naissante";
            return haussier
                ? { text: `<b>ADX (14)</b> · ${a.toFixed(0)} · tendance haussière ${force}`, color: pal.up }
                : { text: `<b>ADX (14)</b> · ${a.toFixed(0)} · tendance baissière ${force}`, color: pal.down };
        }
        return { text: key, color: pal.muted };
    }

    // -------------------------------------------------------------------------
    // Bande de performance (titre vs indice) et « Lecture rapide » en langage simple
    // -------------------------------------------------------------------------
    function perfChip(nom, valeur, couleur, tip, suffixe) {
        const c = document.createElement("span");
        c.className = "tv-perf-chip";
        c.title = tip;
        if (couleur) {
            const sw = document.createElement("span");
            sw.className = "sw";
            sw.style.background = couleur;
            c.appendChild(sw);
        }
        const t = document.createElement("span");
        t.textContent = nom + " ";
        c.appendChild(t);
        const b = document.createElement("b");
        b.textContent = suffixe ? fmtPct(valeur) .replace(" %", " " + suffixe) : fmtPct(valeur);
        b.className = valeur >= 0 ? "tv-val-up" : "tv-val-down";
        c.appendChild(b);
        return c;
    }

    function updatePerf() {
        const el = document.getElementById("tv-perf");
        if (!el || !chartData || !Array.isArray(chartData.dates) || !chartData.dates.length) return;
        el.textContent = "";
        const pal = getPalette();
        const n = chartData.dates.length;
        let i0 = 0, i1 = n - 1;
        if (viewRange) {
            i0 = Math.max(0, Math.ceil(viewRange[0]));
            i1 = Math.min(n - 1, Math.floor(viewRange[1]));
            if (i1 - i0 < 1) { i0 = 0; i1 = n - 1; }
        }
        const perf = (arr) => {
            if (!Array.isArray(arr)) return null;
            const a = firstValidIn(arr, i0, i1), b = lastValidIn(arr, i0, i1);
            return a && b ? (b / a - 1) * 100 : null;
        };
        const pS = perf(chartData.ohlcv.close);
        if (pS === null) return;

        const lbl = document.createElement("span");
        lbl.className = "tv-perf-lbl";
        lbl.textContent = viewRange ? "Zone affichée" : (chartData.label_periode || "Période");
        el.appendChild(lbl);
        el.appendChild(perfChip(chartData.ticker, pS, pal.accent, "Performance du titre : du premier au dernier cours de la zone affichée."));

        const bench = chartData.benchmark && Array.isArray(chartData.benchmark.close) ? chartData.benchmark : null;
        const pB = bench ? perf(bench.close) : null;
        if (pB !== null) {
            const nomB = bench.nom || bench.ticker;
            el.appendChild(perfChip(nomB, pB, pal.bench, `Performance de ${nomB} sur la même zone.`));
            const ecart = pS - pB;
            el.appendChild(perfChip(
                "Écart", ecart, null,
                ecart >= 0
                    ? `Le titre fait mieux que ${nomB} de ${Math.abs(ecart).toFixed(1)} points de pourcentage sur la zone affichée.`
                    : `Le titre fait moins bien que ${nomB} de ${Math.abs(ecart).toFixed(1)} points de pourcentage sur la zone affichée.`,
                "pts"
            ));
        }
    }

    function readingChip(box, tone, label, value, tip) {
        const c = document.createElement("span");
        c.className = "tv-chip" + (tone ? " " + tone : "");
        c.title = tip;
        const l = document.createElement("span");
        l.style.color = "var(--muted)";
        l.textContent = label;
        c.appendChild(l);
        const b = document.createElement("b");
        b.textContent = value;
        c.appendChild(b);
        box.appendChild(c);
    }

    function renderReading() {
        const box = document.getElementById("tv-reading");
        if (!box) return;
        box.classList.toggle("cache", !prefs.showReading);
        box.textContent = "";
        if (!chartData || !chartData.ohlcv) return;

        const ind = chartData.indicateurs || {};
        const osc = chartData.oscillateurs || {};
        const niv = chartData.niveaux || {};
        const close = lastValid(chartData.ohlcv.close);
        if (!isNum(close)) return;

        const s200 = lastValid(ind.sma200), s50 = lastValid(ind.sma50);
        if (isNum(s200) && s200) {
            const ecart = (close / s200 - 1) * 100;
            readingChip(box, ecart >= 0 ? "up" : "down", "Tendance de fond : ",
                ecart >= 0 ? `haussière (${fmtPct(ecart)} vs MM200)` : `baissière (${fmtPct(ecart)} vs MM200)`,
                "Compare le cours à sa moyenne des 200 dernières périodes. Au-dessus : la tendance de fond est plutôt haussière. En dessous : plutôt baissière.");
        }
        if (isNum(s50) && isNum(s200)) {
            readingChip(box, s50 >= s200 ? "up" : "down", "MM50 / MM200 : ",
                s50 >= s200 ? "MM50 au-dessus (configuration haussière)" : "MM50 en dessous (configuration baissière)",
                "Quand la moyenne 50 est au-dessus de la moyenne 200, la tendance récente est plus forte que la tendance longue (Golden Cross). L'inverse s'appelle un Death Cross.");
        }
        const rsi = lastValid(osc.rsi);
        if (isNum(rsi)) {
            const tone = rsi >= 70 || rsi <= 30 ? "warn" : "";
            const txt = rsi >= 70 ? `${rsi.toFixed(0)} · surachat` : rsi <= 30 ? `${rsi.toFixed(0)} · survente` : `${rsi.toFixed(0)} · neutre`;
            readingChip(box, tone, "Élan (RSI) : ", txt,
                "Le RSI mesure la vigueur des dernières hausses et baisses, de 0 à 100. Au-dessus de 70, le titre a beaucoup monté (risque de repli). Sous 30, il a beaucoup baissé (rebond possible).");
        }
        const mh = lastValid(osc.macd_hist);
        if (isNum(mh)) {
            readingChip(box, mh >= 0 ? "up" : "down", "MACD : ", mh >= 0 ? "élan haussier" : "élan baissier",
                "Le MACD compare deux moyennes exponentielles. Quand il est au-dessus de sa ligne signal, l'élan est haussier ; en dessous, baissier.");
        }
        const hi = niv.high_52w, lo = niv.low_52w;
        if (isNum(hi) && isNum(lo) && hi && lo) {
            const dHi = (close / hi - 1) * 100, dLo = (close / lo - 1) * 100;
            readingChip(box, dHi > -5 ? "up" : (dHi < -30 ? "down" : ""), "52 semaines : ",
                `${fmtPct(dHi, 0)} du plus haut · ${fmtPct(dLo, 0)} du plus bas`,
                "Distance du cours actuel au plus haut et au plus bas des 52 dernières semaines.");
        }
        const v = lastValid(chartData.ohlcv.volume), vm = lastValid(chartData.ohlcv.vol_ma20);
        if (isNum(v) && isNum(vm) && vm > 0) {
            const ratio = v / vm;
            if (ratio >= 1.5) {
                readingChip(box, "warn", "Volume : ", `×${ratio.toFixed(1)} la moyenne (activité forte)`,
                    "Le dernier volume échangé est nettement supérieur à sa moyenne sur 20 périodes : le marché s'intéresse davantage au titre.");
            } else if (ratio >= 0.6) {
                readingChip(box, "", "Volume : ", "dans la moyenne",
                    "Le dernier volume échangé est proche de sa moyenne sur 20 périodes.");
            }
        }
        const dcf = Number(niv.valo_base);
        if (isNum(dcf) && dcf > 0) {
            const pot = (dcf / close - 1) * 100;
            readingChip(box, pot >= 10 ? "up" : (pot <= -10 ? "down" : ""), "Valeur estimée (DCF) : ",
                `${fmtNum(dcf)} · potentiel ${fmtPct(pot, 0)}`,
                "Scénario central de valorisation par les flux de trésorerie actualisés. Un potentiel positif signifie que le cours est inférieur à cette estimation. C'est une estimation, pas une certitude.");
        }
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
            ["sma20", ind.sma20, "SMA 20 (court terme)", pal.sma20, 1.3],
            ["sma50", ind.sma50, "SMA 50 (moyen terme)", pal.sma50, 1.5],
            ["sma200", ind.sma200, "SMA 200 (tendance de fond)", pal.sma200, 1.6],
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
                type: "scatter", mode: "lines", name: "Bandes de Bollinger (volatilité)",
                legendgroup: "bollinger", line: { color: pal.bb, width: 1 }, showlegend: true, yaxis: "y",
            });
            traces.push({
                x: dates, y: transformSeries(ind.bb_lower, baseClose),
                type: "scatter", mode: "lines", name: "Bollinger Bas", legendgroup: "bollinger",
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

        // 3. Comparaison Indice ou Concurrent (ramené au même point de départ que le titre)
        let benchSeries = null;
        if (chartData.benchmark && Array.isArray(chartData.benchmark.close)) {
            const bRaw = chartData.benchmark.close;
            const bBase = firstValid(bRaw);
            if (bBase && baseClose) {
                const bAligned = bRaw.map((v) => {
                    if (v === null) return null;
                    if (prefs.pctMode) return Number((((v / bBase) - 1) * 100).toFixed(3));
                    return Number(((v / bBase) * baseClose).toFixed(4));
                });
                benchSeries = bAligned;
                const nomB = chartData.benchmark.nom || chartData.benchmark.ticker;
                traces.push({
                    x: dates, y: bAligned, type: "scatter", mode: "lines",
                    name: `${nomB} (indice, même point de départ)`,
                    line: { color: pal.bench, width: 2, dash: "dot" }, yaxis: "y",
                });
                const iEnd = lastIndexValid(bAligned);
                if (iEnd >= 0) {
                    annotations.push({
                        xref: "x", yref: "y", x: dates[iEnd], y: bAligned[iEnd],
                        xanchor: "right", yanchor: "bottom", yshift: 6,
                        text: ` ${nomB} `, showarrow: false,
                        font: { size: 10, color: "#ffffff" }, bgcolor: pal.bench, borderpad: 2,
                    });
                }
            }
        }
        fitSeries = [h, l].concat(benchSeries ? [benchSeries] : []);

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
                    type: "scatter", mode: "markers+text", name: "Agenda (R = résultats, D = dividende)",
                    textposition: "middle center", textfont: { size: 9, color: "#14212C", family: "IBM Plex Sans" },
                    marker: { size: 17, color: evCol, line: { color: pal.bg, width: 1 } },
                    yaxis: "y",
                });
            }
        }

        // Dernier cours (étiquette dans la marge) et ligne de base 0 % en mode performance
        const iLast = lastIndexValid(chartData.ohlcv.close);
        if (iLast >= 0) {
            const rawLast = chartData.ohlcv.close[iLast];
            const rawPrev = iLast > 0 ? chartData.ohlcv.close[iLast - 1] : chartData.ohlcv.open[iLast];
            const colLast = rawLast >= rawPrev ? pal.up : pal.down;
            const yLast = transformScalar(rawLast, baseClose);
            shapes.push({
                type: "line", xref: "paper", yref: "y", x0: 0, x1: 1, y0: yLast, y1: yLast,
                line: { color: colLast, width: 1, dash: "dot" },
            });
            annotations.push({
                xref: "paper", yref: "y", x: 1, y: yLast, xanchor: "left", yanchor: "middle",
                text: ` ${fmtNum(yLast)}${prefs.pctMode ? " %" : ""} `, showarrow: false,
                font: { size: 10.5, color: "#ffffff" }, bgcolor: colLast, borderpad: 2,
            });
        }
        if (prefs.pctMode) {
            shapes.push({
                type: "line", xref: "paper", yref: "y", x0: 0, x1: 1, y0: 0, y1: 0,
                line: { color: pal.line, width: 1 },
            });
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
        const gap = 0.028;
        const bottomSpace = nSub === 0 ? 0 : Math.min(0.58, 0.15 * nSub + 0.03);
        const subHeight = nSub === 0 ? 0 : Math.max(0.04, bottomSpace / nSub - gap);
        const mainBottom = bottomSpace;
        const panelBg = isLight() ? "rgba(255, 255, 255, 0.80)" : "rgba(26, 26, 24, 0.80)";

        const layout = {
            paper_bgcolor: pal.bg,
            plot_bgcolor: pal.bg,
            font: { family: "IBM Plex Sans, sans-serif", size: 11, color: pal.text },
            margin: { l: 14, r: 68, t: 32, b: 38 },
            barmode: "stack",
            dragmode: activeTool === "cursor" ? "pan" : false,
            hovermode: "x unified",
            hoverlabel: { bgcolor: pal.bg, bordercolor: pal.line, font: { size: 11, color: pal.text } },
            legend: { orientation: "h", x: 0, y: 1, yanchor: "bottom", font: { size: 11 }, itemsizing: "constant" },
            xaxis: {
                type: "category",
                domain: [0, 1],
                rangeslider: { visible: false },
                gridcolor: pal.grid,
                linecolor: pal.line,
                showticklabels: true,
                ticks: "outside",
                tickangle: 0,
                tickfont: { size: 10.5, color: pal.muted },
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
                hoverformat: ",.2f",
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

            // L'axe des dates se place sous le dernier panneau (et non au milieu du graphique)
            if (isBottomAxis) {
                layout.xaxis.anchor = yRef;
            }

            // Titre du panneau avec lecture de la valeur actuelle en clair
            const info = panelInfo(panelKey, oscData, pal);
            annotations.push({
                xref: "paper", yref: "paper", x: 0.004, y: top, xanchor: "left", yanchor: "top",
                text: info.text, showarrow: false, align: "left",
                font: { size: 10.5, color: info.color }, bgcolor: panelBg, borderpad: 2,
            });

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
                layout[yKey].tickvals = [30, 50, 70];
                shapes.push({
                    type: "rect", xref: "paper", yref: yRef, x0: 0, x1: 1, y0: 70, y1: 100,
                    fillcolor: "rgba(212, 69, 90, 0.09)", line: { width: 0 }, layer: "below",
                });
                shapes.push({
                    type: "rect", xref: "paper", yref: yRef, x0: 0, x1: 1, y0: 0, y1: 30,
                    fillcolor: "rgba(31, 163, 122, 0.09)", line: { width: 0 }, layer: "below",
                });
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
                shapes.push({
                    type: "line", xref: "paper", yref: yRef, x0: 0, x1: 1, y0: 0, y1: 0,
                    line: { color: pal.line, width: 1 },
                });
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
                layout[yKey].tickvals = [20, 50, 80];
                shapes.push({
                    type: "rect", xref: "paper", yref: yRef, x0: 0, x1: 1, y0: 80, y1: 100,
                    fillcolor: "rgba(212, 69, 90, 0.09)", line: { width: 0 }, layer: "below",
                });
                shapes.push({
                    type: "rect", xref: "paper", yref: yRef, x0: 0, x1: 1, y0: 0, y1: 20,
                    fillcolor: "rgba(31, 163, 122, 0.09)", line: { width: 0 }, layer: "below",
                });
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

        // Sur un axe logarithmique, Plotly attend le log10 pour positionner les annotations
        if (layout.yaxis.type === "log") {
            layout.annotations.forEach((a) => {
                if (a.yref === "y" && typeof a.y === "number" && a.y > 0) a.y = Math.log10(a.y);
            });
        }

        // Axe du temps lisible (graduations en français) + zone visible conservée
        const rangeX = viewRange || [0, dates.length - 1];
        const tk = buildXTicks(rangeX[0], rangeX[1]);
        layout.xaxis.tickmode = "array";
        layout.xaxis.tickvals = tk.vals;
        layout.xaxis.ticktext = tk.txt;
        if (viewRange) {
            layout.xaxis.range = viewRange.slice();
            if (prefs.autoY) {
                const fr = fitYRange(viewRange[0], viewRange[1], fitSeries);
                if (fr) layout.yaxis.range = fr;
            }
        }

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
            updatePerf();
            renderReading();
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

    // Après un zoom ou un déplacement : graduations du temps, axe des prix et performances recalculés
    function applyView() {
        if (!chartData || !chartData.dates || !chartData.dates.length) return;
        const r = viewRange || [0, chartData.dates.length - 1];
        const tk = buildXTicks(r[0], r[1]);
        const upd = { "xaxis.tickvals": tk.vals, "xaxis.ticktext": tk.txt };
        if (viewRange && prefs.autoY) {
            const fr = fitYRange(viewRange[0], viewRange[1], fitSeries);
            if (fr) upd["yaxis.range"] = fr;
        }
        Plotly.relayout(chartDiv, upd);
        updatePerf();
    }

    function attachPlotlyEvents() {
        chartDiv.on("plotly_relayout", function (ev) {
            if (!ev || !chartData) return;
            if (ev["xaxis.autorange"] === true) {
                viewRange = null;
                applyView();
                return;
            }
            let a = ev["xaxis.range[0]"], b = ev["xaxis.range[1]"];
            if (a === undefined && Array.isArray(ev["xaxis.range"])) {
                a = ev["xaxis.range"][0];
                b = ev["xaxis.range"][1];
            }
            if (a === undefined || b === undefined) return;
            viewRange = [Number(a), Number(b)];
            applyView();
        });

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
        if (periode && periode !== currentPeriode) viewRange = null;
        try {
            const params = new URLSearchParams({ periode: periode || currentPeriode });
            if (cmpTicker) params.set("compare", cmpTicker);
            const resp = await fetch(`/api/graph-data/${encodeURIComponent(TICKER)}?${params.toString()}`);
            if (!resp.ok) throw new Error("Données graphiques indisponibles");
            chartData = await resp.json();
            currentPeriode = chartData.periode || periode;

            syncBenchUI();

            renderChart();
        } catch (err) {
            loaderEl.innerHTML = `<span style="color:var(--down)">${err.message}</span>`;
            return;
        }
        loaderEl.style.display = "none";
    }

    // Bouton « indice de référence » + liste des autres indices
    function benchActive() {
        const bd = chartData && chartData.benchmark_defaut;
        return Boolean(compareTicker) && (compareTicker === "AUTO" || (bd && compareTicker === bd.ticker));
    }

    function syncBenchUI() {
        const bd = chartData && chartData.benchmark_defaut;
        const benchBtn = document.getElementById("btn-cmp-bench");
        if (benchBtn && bd) {
            const on = benchActive();
            const indispo = on && !chartData.benchmark;
            benchBtn.textContent = on
                ? `${bd.nom} affiché${indispo ? " (données indisponibles)" : ""} · retirer`
                : `Comparer à l'indice du titre : ${bd.nom}`;
            benchBtn.classList.toggle("actif", on);
            benchBtn.title = "Superpose la courbe de l'indice dont fait partie le titre, ramenée au même point de départ.";
        }
        const sel = document.getElementById("sel-cmp-index");
        if (sel && Array.isArray(chartData.benchmarks_dispo) && sel.options.length <= 1) {
            chartData.benchmarks_dispo.forEach((b) => {
                const opt = document.createElement("option");
                opt.value = b.ticker;
                opt.textContent = b.nom;
                sel.appendChild(opt);
            });
        }
        if (sel) {
            const match = Array.from(sel.options).some((o) => o.value === compareTicker);
            sel.value = match ? compareTicker : "";
        }
        const inp = document.getElementById("inp-cmp-ticker");
        if (inp && compareTicker !== "AUTO" && !Array.from(sel ? sel.options : []).some((o) => o.value === compareTicker)) {
            inp.value = compareTicker;
        }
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
        document.getElementById("btn-auto-y").classList.toggle("actif", prefs.autoY);
        document.getElementById("btn-reading").classList.toggle("actif", prefs.showReading);
        const readingBox = document.getElementById("tv-reading");
        if (readingBox) readingBox.classList.toggle("cache", !prefs.showReading);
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
        if (benchActive()) {
            compareTicker = "";
            prefs.showBench = false;
        } else {
            compareTicker = "AUTO";
            prefs.showBench = true;
        }
        savePrefs();
        document.getElementById("inp-cmp-ticker").value = "";
        loadChartData(currentPeriode, compareTicker);
    });
    function appliquerComparaisonSaisie(valeur) {
        compareTicker = valeur.trim().toUpperCase();
        prefs.showBench = compareTicker !== "";
        savePrefs();
        loadChartData(currentPeriode, compareTicker);
    }
    document.getElementById("btn-cmp-apply").addEventListener("click", () => {
        appliquerComparaisonSaisie(document.getElementById("inp-cmp-ticker").value);
    });
    document.getElementById("inp-cmp-ticker").addEventListener("keydown", (e) => {
        if (e.key === "Enter") appliquerComparaisonSaisie(e.target.value);
    });
    document.getElementById("sel-cmp-index").addEventListener("change", (e) => {
        if (!e.target.value) return;
        document.getElementById("inp-cmp-ticker").value = "";
        appliquerComparaisonSaisie(e.target.value);
    });
    document.getElementById("btn-cmp-clear").addEventListener("click", () => {
        compareTicker = "";
        prefs.showBench = false;
        savePrefs();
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
        viewRange = null;
        if (chartDiv) Plotly.relayout(chartDiv, { "xaxis.autorange": true, "yaxis.autorange": true });
    });
    document.getElementById("btn-auto-y").addEventListener("click", () => {
        prefs.autoY = !prefs.autoY;
        savePrefs();
        syncUIWithPrefs();
        if (prefs.autoY && viewRange) applyView();
    });
    document.getElementById("btn-reading").addEventListener("click", () => {
        prefs.showReading = !prefs.showReading;
        savePrefs();
        syncUIWithPrefs();
        renderReading();
        setTimeout(() => { try { Plotly.Plots.resize(chartDiv); } catch (e) {} }, 30);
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

    // Le graphique suit la taille de son conteneur (les puces de lecture peuvent passer sur 2 lignes)
    if (typeof ResizeObserver !== "undefined") {
        let resizeTimer = null;
        new ResizeObserver(() => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => {
                if (chartInitialized) {
                    try { Plotly.Plots.resize(chartDiv); } catch (e) {}
                    if (chartData) applyView();
                }
            }, 120);
        }).observe(chartDiv);
    }

    // Démarrage
    syncUIWithPrefs();
    loadChartData(currentPeriode, compareTicker);
})();