"""Moteur graphique avancé : OHLCV, Heikin-Ashi, indicateurs techniques complets,
profil de volume (VPVR), surcouches DCF/agenda et comparaison d'indice."""
from __future__ import annotations

import glob
import json
import math
import os
import re
import sqlite3
import time
import unicodedata
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd
import plotly.graph_objects as go
from plotly.subplots import make_subplots
import yfinance as yf

from app.engine.math_models import calculer_rsi

dossier_base = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
dossier_graphs = os.path.join(dossier_base, "graphs")
os.makedirs(dossier_graphs, exist_ok=True)

PERIODES_VALIDES = {"1d", "5d", "1mo", "3mo", "6mo", "ytd", "1y", "3y", "5y", "max"}
LABELS_PERIODES = {
    "1d": "1 jour",
    "5d": "5 jours",
    "1mo": "1 mois",
    "3mo": "3 mois",
    "6mo": "6 mois",
    "ytd": "YTD",
    "1y": "1 an",
    "3y": "3 ans",
    "5y": "5 ans",
    "max": "Maximum",
}
TAIL_PERIODES = {
    "1mo": 23,
    "3mo": 65,
    "6mo": 130,
    "1y": 252,
    "3y": 756,
    "5y": 1260,
    "max": None,
}

INDICES_BENCHMARKS = {
    "SP 500": ("^GSPC", "S&P 500"),
    "NASDAQ 100": ("^NDX", "NASDAQ 100"),
    "Dow Jones": ("^DJI", "Dow Jones"),
    "TSX 60": ("^GSPTSE", "S&P/TSX"),
    "CAC 40": ("^FCHI", "CAC 40"),
    "DAX 40": ("^GDAXI", "DAX 40"),
    "Euro Stoxx 50": ("^STOXX50E", "Euro Stoxx 50"),
    "FTSE 100": ("^FTSE", "FTSE 100"),
    "Ibex 35": ("^IBEX", "IBEX 35"),
    "FTSE MIB": ("FTSEMIB.MI", "FTSE MIB"),
    "AEX Pays-Bas": ("^AEX", "AEX"),
    "BEL 20": ("^BFX", "BEL 20"),
    "SMI Suisse": ("^SSMI", "SMI"),
    "OMXS30": ("^OMX", "OMXS30"),
    "Nikkei 225": ("^N225", "Nikkei 225"),
    "Hang Seng": ("^HSI", "Hang Seng"),
    "CSI 300": ("000300.SS", "CSI 300"),
    "ASX 200": ("^AXJO", "ASX 200"),
    "Nifty 50": ("^NSEI", "Nifty 50"),
    "Bovespa": ("^BVSP", "Bovespa"),
}

HAUSSE, BAISSE = "#1FA37A", "#D4455A"


# ---------------------------------------------------------------------------
# Résolution automatique de l'indice de référence (S&P 500, CAC 40, DAX…)
# ---------------------------------------------------------------------------
def _norm_nom(txt: Any) -> str:
    """Normalise un nom d'indice : minuscules, sans accents ni ponctuation ('S&P 500' -> 'sp500')."""
    brut = unicodedata.normalize("NFKD", str(txt or "")).encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^a-z0-9]", "", brut.lower())


_NOMS_PAR_TICKER = {tk: nom for tk, nom in INDICES_BENCHMARKS.values()}

_INDEX_NORM: Dict[str, str] = {}
for _cle, (_tk, _lbl) in INDICES_BENCHMARKS.items():
    _INDEX_NORM[_norm_nom(_cle)] = _cle
    _INDEX_NORM.setdefault(_norm_nom(_lbl), _cle)
for _alias, _cle in {
    "spx": "SP 500", "gspc": "SP 500", "standardpoors500": "SP 500",
    "nasdaq": "NASDAQ 100", "ndx": "NASDAQ 100",
    "dow": "Dow Jones", "djia": "Dow Jones",
    "tsx": "TSX 60", "cac": "CAC 40", "dax": "DAX 40", "eurostoxx": "Euro Stoxx 50",
    "ibex": "Ibex 35", "aex": "AEX Pays-Bas", "smi": "SMI Suisse", "nikkei": "Nikkei 225",
    "hangseng": "Hang Seng", "nifty": "Nifty 50", "ibovespa": "Bovespa",
}.items():
    _INDEX_NORM.setdefault(_alias, _cle)

# Repli quand l'indice d'appartenance est inconnu : on déduit la place boursière du suffixe Yahoo
_SUFFIXES_INDICE = {
    ".PA": "CAC 40", ".DE": "DAX 40", ".L": "FTSE 100", ".MI": "FTSE MIB", ".AS": "AEX Pays-Bas",
    ".BR": "BEL 20", ".MC": "Ibex 35", ".SW": "SMI Suisse", ".ST": "OMXS30", ".T": "Nikkei 225",
    ".HK": "Hang Seng", ".SS": "CSI 300", ".SZ": "CSI 300", ".AX": "ASX 200", ".NS": "Nifty 50",
    ".BO": "Nifty 50", ".SA": "Bovespa", ".TO": "TSX 60", ".V": "TSX 60",
}


def _cle_indice(indice_nom: str) -> Optional[str]:
    n = _norm_nom(indice_nom)
    if not n:
        return None
    if n in _INDEX_NORM:
        return _INDEX_NORM[n]
    meilleur: Optional[Tuple[str, str]] = None
    for cle_norm, cle in _INDEX_NORM.items():
        if len(cle_norm) >= 4 and cle_norm in n and (meilleur is None or len(cle_norm) > len(meilleur[0])):
            meilleur = (cle_norm, cle)
    return meilleur[1] if meilleur else None


def _resoudre_benchmark(indice_nom: str, ticker_symbol: str) -> Tuple[str, str]:
    """Indice de référence du titre : d'abord l'indice d'où il vient, sinon sa place boursière, sinon le S&P 500."""
    cle = _cle_indice(indice_nom)
    if not cle:
        tk = (ticker_symbol or "").upper()
        for suffixe, k in _SUFFIXES_INDICE.items():
            if tk.endswith(suffixe):
                cle = k
                break
    return INDICES_BENCHMARKS.get(cle or "SP 500", INDICES_BENCHMARKS["SP 500"])


def _fichier(ticker_symbol: str, periode: str = "1y") -> str:
    safe_ticker = ticker_symbol.replace("/", "_")
    return os.path.join(dossier_graphs, f"graph_{safe_ticker}_{periode}.html")


def _fichier_json(ticker_symbol: str, periode: str = "1y", compare: str = "") -> str:
    safe_ticker = ticker_symbol.replace("/", "_")
    safe_cmp = compare.replace("/", "_") if compare else "none"
    return os.path.join(dossier_graphs, f"data2_{safe_ticker}_{periode}_{safe_cmp}.json")


def _serie_propre(s: pd.Series, dec: int = 4) -> List[Optional[float]]:
    out: List[Optional[float]] = []
    for v in s.tolist():
        if v is None or isinstance(v, bool):
            out.append(None)
        else:
            try:
                f = float(v)
                out.append(None if (math.isnan(f) or math.isinf(f)) else round(f, dec))
            except (TypeError, ValueError):
                out.append(None)
    return out


def _lire_infos_cache_sqlite(ticker_symbol: str) -> Dict[str, Any]:
    """Récupère les métadonnées fondamentales (DCF Bear/Base/Bull, calendrier, indice) depuis SQLite."""
    tk_cible = ticker_symbol.upper().strip()
    candidats_db = []
    for motif in ("*.db", "**/*.db"):
        candidats_db.extend(glob.glob(motif, recursive=True))

    for chemin_db in sorted(set(candidats_db)):
        if not os.path.isfile(chemin_db):
            continue
        try:
            con = sqlite3.connect(chemin_db)
            cur = con.cursor()
            tables = [
                r[0]
                for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
            ]
            for tbl in tables:
                cols_info = cur.execute(f'PRAGMA table_info("{tbl}")').fetchall()
                cols_txt = [
                    c[1]
                    for c in cols_info
                    if not c[2] or any(t in str(c[2]).upper() for t in ("TEXT", "CHAR", "CLOB"))
                ]
                for col in cols_txt:
                    rows = cur.execute(
                        f'SELECT "{col}" FROM "{tbl}" WHERE "{col}" LIKE ? LIMIT 5',
                        (f'%"{tk_cible}"%',),
                    ).fetchall()
                    for (brut,) in rows:
                        if not isinstance(brut, str) or not brut.startswith("{"):
                            continue
                        try:
                            obj = json.loads(brut)
                            if isinstance(obj, dict) and str(obj.get("ticker", "")).upper() == tk_cible:
                                con.close()
                                return obj
                        except json.JSONDecodeError:
                            continue
            con.close()
        except sqlite3.Error:
            continue
    return {}


def _telecharger_historique(ticker_symbol: str, periode: str) -> Optional[pd.DataFrame]:
    """Télécharge l'historique adapté à la période (intraday pour 1d/5d, journalier avec marge MA200 sinon)."""
    tk = yf.Ticker(ticker_symbol)
    if periode == "1d":
        df = tk.history(period="5d", interval="5m")
        if df is None or df.empty:
            df = tk.history(period="1d", interval="5m")
    elif periode == "5d":
        df = tk.history(period="5d", interval="15m")
    elif periode in ("1mo", "3mo", "6mo", "ytd", "1y"):
        df = tk.history(period="2y", interval="1d")
    elif periode == "3y":
        df = tk.history(period="5y", interval="1d")
    elif periode == "5y":
        df = tk.history(period="10y", interval="1d")
    else:
        df = tk.history(period="max", interval="1d")

    if df is None or df.empty:
        return None
    df = df.dropna(subset=["Open", "High", "Low", "Close"]).copy()
    if "Volume" not in df.columns:
        df["Volume"] = 0.0
    df["Volume"] = df["Volume"].fillna(0.0)
    return df if len(df) >= 5 else None


def _calculer_heikin_ashi(df: pd.DataFrame) -> pd.DataFrame:
    ha_close = (df["Open"] + df["High"] + df["Low"] + df["Close"]) / 4.0
    ha_open = np.zeros(len(df), dtype=float)
    o_vals = df["Open"].to_numpy(dtype=float)
    c_vals = df["Close"].to_numpy(dtype=float)
    hc_vals = ha_close.to_numpy(dtype=float)

    ha_open[0] = (o_vals[0] + c_vals[0]) / 2.0
    for i in range(1, len(df)):
        ha_open[i] = (ha_open[i - 1] + hc_vals[i - 1]) / 2.0

    ha_open_s = pd.Series(ha_open, index=df.index)
    ha_high = pd.concat([df["High"], ha_open_s, ha_close], axis=1).max(axis=1)
    ha_low = pd.concat([df["Low"], ha_open_s, ha_close], axis=1).min(axis=1)
    return pd.DataFrame(
        {"HA_Open": ha_open_s, "HA_High": ha_high, "HA_Low": ha_low, "HA_Close": ha_close},
        index=df.index,
    )


def _calculer_supertrend(df: pd.DataFrame, periode: int = 10, mult: float = 3.0) -> Tuple[pd.Series, pd.Series]:
    high = df["High"].to_numpy(dtype=float)
    low = df["Low"].to_numpy(dtype=float)
    close = df["Close"].to_numpy(dtype=float)
    n = len(df)

    tr = np.zeros(n, dtype=float)
    tr[0] = high[0] - low[0]
    for i in range(1, n):
        tr[i] = max(high[i] - low[i], abs(high[i] - close[i - 1]), abs(low[i] - close[i - 1]))

    atr = pd.Series(tr).ewm(alpha=1.0 / periode, adjust=False).mean().to_numpy(dtype=float)
    hl2 = (high + low) / 2.0
    basic_ub = hl2 + mult * atr
    basic_lb = hl2 - mult * atr

    final_ub = np.copy(basic_ub)
    final_lb = np.copy(basic_lb)
    st = np.full(n, np.nan, dtype=float)
    direction = np.ones(n, dtype=int)

    for i in range(1, n):
        final_ub[i] = basic_ub[i] if (basic_ub[i] < final_ub[i - 1] or close[i - 1] > final_ub[i - 1]) else final_ub[i - 1]
        final_lb[i] = basic_lb[i] if (basic_lb[i] > final_lb[i - 1] or close[i - 1] < final_lb[i - 1]) else final_lb[i - 1]

        if direction[i - 1] == 1:
            if close[i] < final_lb[i]:
                direction[i] = -1
                st[i] = final_ub[i]
            else:
                direction[i] = 1
                st[i] = final_lb[i]
        else:
            if close[i] > final_ub[i]:
                direction[i] = 1
                st[i] = final_lb[i]
            else:
                direction[i] = -1
                st[i] = final_ub[i]

    return pd.Series(st, index=df.index), pd.Series(direction, index=df.index)


def _calculer_adx(df: pd.DataFrame, periode: int = 14) -> Tuple[pd.Series, pd.Series, pd.Series]:
    high = df["High"]
    low = df["Low"]
    close = df["Close"]

    up_move = high.diff()
    down_move = -low.diff()
    plus_dm = np.where((up_move > down_move) & (up_move > 0), up_move, 0.0)
    minus_dm = np.where((down_move > up_move) & (down_move > 0), down_move, 0.0)

    tr = pd.concat(
        [high - low, (high - close.shift(1)).abs(), (low - close.shift(1)).abs()],
        axis=1,
    ).max(axis=1)
    atr = tr.ewm(alpha=1.0 / periode, adjust=False).mean()

    plus_di = 100.0 * pd.Series(plus_dm, index=df.index).ewm(alpha=1.0 / periode, adjust=False).mean() / atr.replace(0, np.nan)
    minus_di = 100.0 * pd.Series(minus_dm, index=df.index).ewm(alpha=1.0 / periode, adjust=False).mean() / atr.replace(0, np.nan)
    dx = 100.0 * (plus_di - minus_di).abs() / (plus_di + minus_di).replace(0, np.nan)
    adx = dx.ewm(alpha=1.0 / periode, adjust=False).mean()
    return adx, plus_di, minus_di


def _calculer_vpvr(d: pd.DataFrame, nb_bins: int = 28) -> Dict[str, Any]:
    """Profil de volume horizontal (VPVR) + Point of Control (POC)."""
    p_min = float(d["Low"].min())
    p_max = float(d["High"].max())
    if p_max <= p_min or d["Volume"].sum() <= 0:
        return {"bins": [], "poc": None}

    edges = np.linspace(p_min, p_max, nb_bins + 1)
    vol_hausse = np.zeros(nb_bins, dtype=float)
    vol_baisse = np.zeros(nb_bins, dtype=float)

    typical = ((d["High"] + d["Low"] + d["Close"]) / 3.0).to_numpy(dtype=float)
    vols = d["Volume"].to_numpy(dtype=float)
    is_up = (d["Close"] >= d["Open"]).to_numpy(dtype=bool)

    idx_bins = np.clip(np.digitize(typical, edges) - 1, 0, nb_bins - 1)
    for b, v, up in zip(idx_bins, vols, is_up):
        if up:
            vol_hausse[b] += v
        else:
            vol_baisse[b] += v

    totaux = vol_hausse + vol_baisse
    poc_idx = int(np.argmax(totaux))
    poc_prix = round(float((edges[poc_idx] + edges[poc_idx + 1]) / 2.0), 4)

    bins = []
    for i in range(nb_bins):
        bins.append({
            "prix_bas": round(float(edges[i]), 4),
            "prix_haut": round(float(edges[i + 1]), 4),
            "prix_milieu": round(float((edges[i] + edges[i + 1]) / 2.0), 4),
            "vol_hausse": round(float(vol_hausse[i]), 0),
            "vol_baisse": round(float(vol_baisse[i]), 0),
            "vol_total": round(float(totaux[i]), 0),
        })
    return {"bins": bins, "poc": poc_prix}


def _recuperer_benchmark(bench_ticker: str, periode: str, index_cible: pd.DatetimeIndex) -> Optional[Dict[str, Any]]:
    """Aligne un indice de référence ou un concurrent sur les dates exactes du titre principal."""
    try:
        df_b = _telecharger_historique(bench_ticker, periode)
        if df_b is None or df_b.empty:
            return None
        s_b = df_b["Close"].copy()
        if getattr(s_b.index, "tz", None) is not None:
            s_b.index = s_b.index.tz_localize(None)
        idx_norm = index_cible.tz_localize(None) if getattr(index_cible, "tz", None) is not None else index_cible

        # Réindexation par date (ffill pour absorber les jours fériés différents entre places)
        s_b = s_b[~s_b.index.duplicated(keep="last")]
        alignee = s_b.reindex(idx_norm, method="ffill").bfill()
        if alignee.isna().all():
            return None
        return {
            "ticker": bench_ticker,
            "close": _serie_propre(alignee, 4),
        }
    except Exception:
        return None


def obtenir_donnees_graphique(
    ticker_symbol: str,
    periode: str = "1y",
    compare_ticker: str = "",
) -> Optional[Dict[str, Any]]:
    """Calcule et met en cache toutes les séries OHLCV, indicateurs, VPVR et repères DCF/agenda."""
    if periode not in PERIODES_VALIDES:
        periode = "1y"

    compare_clean = (compare_ticker or "").strip().upper()
    ttl = 900 if periode in ("1d", "5d") else 6 * 3600
    chemin_cache = _fichier_json(ticker_symbol, periode, compare_clean)

    if os.path.exists(chemin_cache) and (time.time() - os.path.getmtime(chemin_cache) < ttl):
        try:
            with open(chemin_cache, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass

    df = _telecharger_historique(ticker_symbol, periode)
    if df is None or df.empty:
        return None

    c = df["Close"]
    h = df["High"]
    l = df["Low"]
    v = df["Volume"]

    # Indicateurs calculés sur l'historique étendu avant découpage
    df["SMA20"] = c.rolling(20).mean()
    df["SMA50"] = c.rolling(50).mean()
    df["SMA200"] = c.rolling(200).mean()
    df["EMA9"] = c.ewm(span=9, adjust=False).mean()
    df["EMA21"] = c.ewm(span=21, adjust=False).mean()
    df["EMA50"] = c.ewm(span=50, adjust=False).mean()
    df["VOL_MA20"] = v.rolling(20).mean()

    sd20 = c.rolling(20).std()
    df["BB_UPPER"] = df["SMA20"] + 2.0 * sd20
    df["BB_LOWER"] = df["SMA20"] - 2.0 * sd20

    # Ichimoku
    tenkan = (h.rolling(9).max() + l.rolling(9).min()) / 2.0
    kijun = (h.rolling(26).max() + l.rolling(26).min()) / 2.0
    df["ICHI_TENKAN"] = tenkan
    df["ICHI_KIJUN"] = kijun
    df["ICHI_SENKOU_A"] = ((tenkan + kijun) / 2.0).shift(26)
    df["ICHI_SENKOU_B"] = ((h.rolling(52).max() + l.rolling(52).min()) / 2.0).shift(26)
    df["ICHI_CHIKOU"] = c.shift(-26)

    # Supertrend
    df["SUPERTREND"], df["SUPERTREND_DIR"] = _calculer_supertrend(df, 10, 3.0)

    # Oscillateurs
    df["RSI"] = calculer_rsi(c)
    macd = c.ewm(span=12, adjust=False).mean() - c.ewm(span=26, adjust=False).mean()
    df["MACD"] = macd
    df["MACD_SIGNAL"] = macd.ewm(span=9, adjust=False).mean()
    df["MACD_HIST"] = df["MACD"] - df["MACD_SIGNAL"]

    low14 = l.rolling(14).min()
    high14 = h.rolling(14).max()
    stoch_k = 100.0 * (c - low14) / (high14 - low14).replace(0, np.nan)
    df["STOCH_K"] = stoch_k
    df["STOCH_D"] = stoch_k.rolling(3).mean()

    tr = pd.concat([h - l, (h - c.shift(1)).abs(), (l - c.shift(1)).abs()], axis=1).max(axis=1)
    df["ATR"] = tr.ewm(alpha=1.0 / 14.0, adjust=False).mean()

    signe_cl = np.sign(c.diff().fillna(0.0))
    df["OBV"] = (signe_cl * v).cumsum()

    df["ADX"], df["PLUS_DI"], df["MINUS_DI"] = _calculer_adx(df, 14)

    # Plus haut / plus bas 52 semaines (252 séances)
    df_1y = df.tail(252) if periode not in ("1d", "5d") else df
    high_52w = round(float(df_1y["High"].max()), 4)
    low_52w = round(float(df_1y["Low"].min()), 4)

    # Découpage sur la période d'affichage demandée
    if periode == "1d":
        dernier_jour = df.index[-1].date()
        d = df[df.index.date == dernier_jour].copy()
        if len(d) < 5:
            d = df.tail(78).copy()
    elif periode == "ytd":
        annee_courante = df.index[-1].year
        d = df[df.index.year == annee_courante].copy()
        if len(d) < 5:
            d = df.tail(60).copy()
    else:
        tail_n = TAIL_PERIODES.get(periode)
        d = df.tail(tail_n).copy() if tail_n else df.copy()

    # Heikin-Ashi & VWAP calculés sur la fenêtre affichée
    ha_df = _calculer_heikin_ashi(d)
    tp = (d["High"] + d["Low"] + d["Close"]) / 3.0
    cum_vol = d["Volume"].cumsum().replace(0, np.nan)
    vwap = (tp * d["Volume"]).cumsum() / cum_vol

    # Détection des croisements Golden Cross / Death Cross sur la fenêtre
    crosses: List[Dict[str, Any]] = []
    if d["SMA50"].notna().any() and d["SMA200"].notna().any():
        diff_ma = d["SMA50"] - d["SMA200"]
        prev_diff = diff_ma.shift(1)
        for i, (dt_idx, cur_v, prv_v) in enumerate(zip(d.index, diff_ma, prev_diff)):
            if pd.notna(cur_v) and pd.notna(prv_v):
                if prv_v <= 0 and cur_v > 0:
                    crosses.append({"idx": i, "type": "golden", "label": "Golden Cross (MM50 > MM200)"})
                elif prv_v >= 0 and cur_v < 0:
                    crosses.append({"idx": i, "type": "death", "label": "Death Cross (MM50 < MM200)"})

    # Formatage des dates
    fmt_date = "%Y-%m-%d %H:%M" if periode in ("1d", "5d") else "%Y-%m-%d"
    dates_str = [ts.strftime(fmt_date) for ts in d.index]

    # Données fondamentales & calendrier depuis SQLite
    meta_cache = _lire_infos_cache_sqlite(ticker_symbol)
    indice_nom = str(meta_cache.get("indice") or "")
    bench_defaut = _resoudre_benchmark(indice_nom, ticker_symbol)
    # "AUTO" = indice d'appartenance du titre (S&P 500 pour un titre du S&P 500, CAC 40 pour le CAC 40…)
    compare_resolu = bench_defaut[0] if compare_clean in ("AUTO", "__AUTO__") else compare_clean

    # Événements calendrier (historique dividendes yfinance + prochaines dates SQLite)
    evenements: List[Dict[str, Any]] = []
    if "Dividends" in d.columns:
        divs = d[d["Dividends"] > 0]
        for dt_idx, val_div in divs["Dividends"].items():
            evenements.append({
                "date": dt_idx.strftime(fmt_date),
                "type": "D",
                "label": f"Dividende : {val_div:.2f}",
                "futur": False,
            })

    cal_cache = meta_cache.get("calendrier") or {}
    if cal_cache.get("resultat_date"):
        evenements.append({
            "date": str(cal_cache["resultat_date"])[:10],
            "type": "R",
            "label": "Publication résultats",
            "futur": True,
        })
    if cal_cache.get("div_date"):
        evenements.append({
            "date": str(cal_cache["div_date"])[:10],
            "type": "D",
            "label": "Prochain dividende",
            "futur": True,
        })

    # Comparaison indice / concurrent si demandée
    bench_data = None
    if compare_resolu and compare_resolu != ticker_symbol.upper():
        bench_data = _recuperer_benchmark(compare_resolu, periode, d.index)
        if bench_data:
            bench_data["nom"] = _NOMS_PAR_TICKER.get(compare_resolu, compare_resolu)

    payload: Dict[str, Any] = {
        "ticker": ticker_symbol.upper(),
        "nom": meta_cache.get("nom") or ticker_symbol.upper(),
        "devise": meta_cache.get("devise") or "",
        "periode": periode,
        "label_periode": LABELS_PERIODES.get(periode, periode),
        "benchmark_defaut": {"ticker": bench_defaut[0], "nom": bench_defaut[1]},
        "benchmarks_dispo": [{"ticker": tk, "nom": nom} for tk, nom in INDICES_BENCHMARKS.values()],
        "indice_nom": indice_nom,
        "benchmark": bench_data,
        "dates": dates_str,
        "ohlcv": {
            "open": _serie_propre(d["Open"], 4),
            "high": _serie_propre(d["High"], 4),
            "low": _serie_propre(d["Low"], 4),
            "close": _serie_propre(d["Close"], 4),
            "volume": _serie_propre(d["Volume"], 0),
            "vol_ma20": _serie_propre(d["VOL_MA20"], 0),
        },
        "heikin_ashi": {
            "open": _serie_propre(ha_df["HA_Open"], 4),
            "high": _serie_propre(ha_df["HA_High"], 4),
            "low": _serie_propre(ha_df["HA_Low"], 4),
            "close": _serie_propre(ha_df["HA_Close"], 4),
        },
        "indicateurs": {
            "sma20": _serie_propre(d["SMA20"], 4),
            "sma50": _serie_propre(d["SMA50"], 4),
            "sma200": _serie_propre(d["SMA200"], 4),
            "ema9": _serie_propre(d["EMA9"], 4),
            "ema21": _serie_propre(d["EMA21"], 4),
            "ema50": _serie_propre(d["EMA50"], 4),
            "bb_upper": _serie_propre(d["BB_UPPER"], 4),
            "bb_lower": _serie_propre(d["BB_LOWER"], 4),
            "ichi_tenkan": _serie_propre(d["ICHI_TENKAN"], 4),
            "ichi_kijun": _serie_propre(d["ICHI_KIJUN"], 4),
            "ichi_senkou_a": _serie_propre(d["ICHI_SENKOU_A"], 4),
            "ichi_senkou_b": _serie_propre(d["ICHI_SENKOU_B"], 4),
            "ichi_chikou": _serie_propre(d["ICHI_CHIKOU"], 4),
            "vwap": _serie_propre(vwap, 4),
            "supertrend": _serie_propre(d["SUPERTREND"], 4),
            "supertrend_dir": [int(x) for x in d["SUPERTREND_DIR"].tolist()],
            "crosses": crosses,
        },
        "oscillateurs": {
            "rsi": _serie_propre(d["RSI"], 2),
            "macd": _serie_propre(d["MACD"], 4),
            "macd_signal": _serie_propre(d["MACD_SIGNAL"], 4),
            "macd_hist": _serie_propre(d["MACD_HIST"], 4),
            "stoch_k": _serie_propre(d["STOCH_K"], 2),
            "stoch_d": _serie_propre(d["STOCH_D"], 2),
            "atr": _serie_propre(d["ATR"], 4),
            "obv": _serie_propre(d["OBV"], 0),
            "adx": _serie_propre(d["ADX"], 2),
            "plus_di": _serie_propre(d["PLUS_DI"], 2),
            "minus_di": _serie_propre(d["MINUS_DI"], 2),
        },
        "vpvr": _calculer_vpvr(d, 28),
        "niveaux": {
            "high_52w": high_52w,
            "low_52w": low_52w,
            "valo_bear": meta_cache.get("valo_bear"),
            "valo_base": meta_cache.get("valo_base"),
            "valo_bull": meta_cache.get("valo_bull"),
        },
        "evenements": evenements,
    }

    try:
        with open(chemin_cache, "w", encoding="utf-8") as f:
            json.dump(payload, f)
    except Exception:
        pass

    return payload


def generer_graphique(ticker_symbol: str, periode: str = "1y", validite_secondes: int = 6 * 3600):
    """Compatibilité ascendante : génère le fichier HTML de secours si appelé directement."""
    if periode not in PERIODES_VALIDES:
        periode = "1y"
    chemin = _fichier(ticker_symbol, periode)
    if os.path.exists(chemin) and time.time() - os.path.getmtime(chemin) < validite_secondes:
        return chemin
    data = obtenir_donnees_graphique(ticker_symbol, periode)
    if not data:
        return None
    fig = make_subplots(rows=1, cols=1)
    fig.add_trace(
        go.Candlestick(
            x=data["dates"],
            open=data["ohlcv"]["open"],
            high=data["ohlcv"]["high"],
            low=data["ohlcv"]["low"],
            close=data["ohlcv"]["close"],
            name=ticker_symbol,
        )
    )
    fig.write_html(chemin, include_plotlyjs="cdn")
    return chemin