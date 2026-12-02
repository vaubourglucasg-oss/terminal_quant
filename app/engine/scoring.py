"""
Scoring RELATIF. Les anciens scores partaient de 50 puis ajoutaient/retiraient des points selon des seuils
absolus (PER < 18, ROIC...) : ils saturaient à 0/100, ne tenaient pas compte du secteur ni du marché
(un PER de 18 n'a pas le même sens à Tokyo, dans la tech ou dans les banques) et mélangeaient les unités.

Ici chaque métrique est transformée en percentile (0-100) :
  • dans le secteur (si au moins 8 titres du secteur ont la donnée) pondéré 60 %
  • dans tout l'univers analysé, pondéré 40 %
puis moyennée par facteur. Les données manquantes sont ignorées (pas remplacées par un 50 neutre) et la
couverture est exposée. Le score final est le rang percentile du score composite : c'est un classement
relatif à l'indice choisi, pas une valeur absolue.

En complément du score composite global (`score`), deux scores indépendants sont calculés :
  • `score_lt` : horizon Long Terme (2 à 5 ans) — qualité, valorisation, croissance durable, bilan.
  • `score_ct` : horizon Court Terme (1 à 6 mois) — momentum, tendance MM200, RSI non linéaire, Sortino/vol.
"""
from datetime import datetime, timezone
import numpy as np
import pandas as pd

POIDS = {"valo": 0.35, "qual": 0.25, "crois": 0.15, "risq": 0.10, "mom": 0.15}

# (colonne, sens) — sens +1 : plus haut = mieux ; −1 : plus bas = mieux
METRIQUES = {
    "std": {
        "valo": [("fcf_yield", 1), ("earn_yield", 1), ("ebitda_yield", 1), ("marge_secu", 1)],
        "qual": [("roic", 1), ("spread", 1), ("pio_ratio", 1), ("marge_op", 1)],
        "crois": [("cagr_ca", 1), ("cagr_fcf", 1)],
        "risq": [("nd_ebitda", -1), ("vol", -1), ("mdd_abs", -1), ("beta", -1), ("altman_niv", 1)],
        "mom": [("mom_12_1", 1), ("dist_ma200", 1), ("dist_ma50", 1)],
    },
    "fin": {   # banques / assurances : FCF, EBITDA et dette nette n'ont pas de sens
        "valo": [("earn_yield", 1), ("marge_secu", 1), ("div_yield", 1)],
        "qual": [("roe", 1), ("roa", 1)],
        "crois": [("cagr_ca", 1)],
        "risq": [("vol", -1), ("mdd_abs", -1), ("beta", -1)],
        "mom": [("mom_12_1", 1), ("dist_ma200", 1), ("dist_ma50", 1)],
    },
}

# Définitions dédiées aux scores Long Terme (LT) et Court Terme (CT) — n'influent jamais sur `score`
POIDS_LT = {"qual": 0.38, "valo": 0.32, "crois": 0.18, "sol": 0.12}
METRIQUES_LT = {
    "std": {
        "qual": [("roic", 1), ("spread", 1), ("pio_ratio", 1), ("marge_op", 1)],
        "valo": [("marge_secu", 1), ("fcf_yield", 1), ("earn_yield", 1), ("ebitda_yield", 1),
                 ("per_ecart_5a", -1), ("pb_ecart_5a", -1), ("ps_ecart_5a", -1)],
        "crois": [("cagr_ca", 1), ("cagr_fcf", 1)],
        "sol": [("altman", 1), ("nd_ebitda", -1), ("de", -1)],
    },
    "fin": {
        "qual": [("roe", 1), ("roa", 1)],
        "valo": [("marge_secu", 1), ("earn_yield", 1), ("div_yield", 1), ("pb_ecart_5a", -1)],
        "crois": [("cagr_ca", 1)],
        "sol": [],
    },
}

POIDS_CT = {"mom": 0.48, "timing": 0.22, "risq_ct": 0.18, "cata": 0.12}
METRIQUES_CT = [
    ("mom_12_1", 1),
    ("dist_ma200", 1),
    ("dist_ma50", 1),
    ("dist_52w", 1),
    ("rsi_qual", 1),
    ("sortino", 1),
    ("sharpe", 1),
    ("vol", -1),
    ("pos_cours_5a", 1),
]

TOUTES = sorted(
    {c for t in METRIQUES.values() for f in t.values() for c, _ in f}
    | {c for t in METRIQUES_LT.values() for f in t.values() for c, _ in f}
    | {c for c, _ in METRIQUES_CT}
)
SEUIL_SECTEUR = 8
SEUIL_MIN_DONNEES = 5
REGLAGES_DEFAUT = {"achat_fort": 90, "achat": 75, "vente": 20, "couverture_min": 50, "poids_secteur": 60}


def _borne(x, lo, hi, defaut):
    try:
        x = float(x)
    except (TypeError, ValueError):
        return defaut
    return defaut if x != x else min(hi, max(lo, x))


def normaliser_reglages(brut=None):
    """Réglages saisis dans l'interface (pondérations et seuils en %/points) -> valeurs bornées et cohérentes :
    pondérations ramenées à une somme de 1, achat fort >= achat > vente. À n'appliquer qu'UNE fois sur les
    réglages bruts ; calculer_scores attend le résultat."""
    brut = brut if isinstance(brut, dict) else {}
    pb = brut.get("poids") if isinstance(brut.get("poids"), dict) else {}
    poids = {k: _borne(pb.get(k), 0, 100, POIDS[k] * 100) for k in POIDS}
    total = sum(poids.values())
    poids = {k: (v / total if total > 0 else POIDS[k]) for k, v in poids.items()}
    achat = int(_borne(brut.get("achat"), 50, 99, REGLAGES_DEFAUT["achat"]))
    return {"poids": poids, "achat": achat,
            "achat_fort": int(max(achat, _borne(brut.get("achat_fort"), 50, 100, REGLAGES_DEFAUT["achat_fort"]))),
            "vente": int(min(achat - 1, _borne(brut.get("vente"), 1, 60, REGLAGES_DEFAUT["vente"]))),
            "couverture_min": _borne(brut.get("couverture_min"), 0, 100, REGLAGES_DEFAUT["couverture_min"]),
            "poids_secteur": _borne(brut.get("poids_secteur"), 0, 100, REGLAGES_DEFAUT["poids_secteur"]) / 100}


def _percentile(df, col, sens, w_sec=0.6):
    """Percentile 0-100 (rang centré (r−0,5)/n), mix secteur/univers ; NaN si < 5 valeurs dans l'univers."""
    s = pd.to_numeric(df[col], errors="coerce")
    n_uni = s.count()
    if n_uni < SEUIL_MIN_DONNEES:
        return pd.Series(np.nan, index=df.index)
    p_uni = (s.rank(method="average") - 0.5) / n_uni
    grp = df["secteur"]
    n_sec = s.groupby(grp).transform("count")
    p_sec = (s.groupby(grp).rank(method="average") - 0.5) / n_sec.replace(0, np.nan)
    p = pd.Series(np.where(n_sec >= SEUIL_SECTEUR, w_sec * p_sec + (1 - w_sec) * p_uni, p_uni), index=df.index)
    p = p.where(s.notna())
    return (p if sens > 0 else 1 - p) * 100


def _score_rsi_non_lineaire(rsi_ser, pos_5a_ser=None):
    """Transforme le RSI (14j) en note de qualité de timing (0–100) avant mise en percentile :
    - 52 à 66 : tendance acheteuse saine sans surchauffe -> 100
    - > 75    : surchauffe / risque d'essoufflement court terme -> pénalité progressive
    - < 30    : couteau qui tombe -> faible, sauf rebond potentiel sur plancher 5 ans."""
    rsi = pd.to_numeric(rsi_ser, errors="coerce")
    pos5 = pd.to_numeric(pos_5a_ser, errors="coerce") if pos_5a_ser is not None else pd.Series(np.nan, index=rsi.index)
    out = pd.Series(np.nan, index=rsi.index, dtype=float)

    m_opt = (rsi >= 52.0) & (rsi <= 66.0)
    m_pre = (rsi >= 45.0) & (rsi < 52.0)
    m_ext = (rsi > 66.0) & (rsi <= 75.0)
    m_sur = rsi > 75.0
    m_fai = (rsi >= 30.0) & (rsi < 45.0)
    m_bas = rsi < 30.0

    out = out.where(~m_opt, 100.0)
    out = out.where(~m_pre, 65.0 + (rsi - 45.0) / 7.0 * 35.0)
    out = out.where(~m_ext, 100.0 - (rsi - 66.0) / 9.0 * 45.0)
    out = out.where(~m_sur, np.maximum(10.0, 55.0 - (rsi - 75.0) * 3.0))
    out = out.where(~m_fai, 25.0 + (rsi - 30.0) / 15.0 * 40.0)
    rebond_plancher = m_bas & (pos5 < 20.0) & (rsi >= 25.0)
    out = out.where(~m_bas, np.where(rebond_plancher, 28.0, 15.0))
    return out


def _jours_avant_resultats(calendrier, aujourd_hui):
    if not isinstance(calendrier, dict):
        return None
    d_str = calendrier.get("resultat_date")
    if not isinstance(d_str, str) or len(d_str) < 10:
        return None
    try:
        d_res = datetime.strptime(d_str[:10], "%Y-%m-%d").date()
        return (d_res - aujourd_hui).days
    except Exception:
        return None


def calculer_scores(lignes, reglages=None):
    """lignes : liste de dicts (sorties de fetcher). reglages : sortie de normaliser_reglages (défauts si None).
    Retourne {ticker: {score, score_lt, score_ct, profil_lt_ct, valo, qual, crois, risq, mom,
    signal, couverture, alertes_score}}."""
    if not lignes:
        return {}
    reg = reglages or normaliser_reglages(None)
    poids = reg["poids"]
    df = pd.DataFrame(lignes).reset_index(drop=True)
    for col in ["secteur", "est_fin", "piotroski", "piotroski_n", "mdd", "altman_zone", "marge_secu", "pos_cours_5a"]:
        if col not in df:
            df[col] = None
    df["secteur"] = df["secteur"].fillna("N/A")
    df["est_fin"] = df["est_fin"].fillna(False).astype(bool)
    pn = pd.to_numeric(df["piotroski_n"], errors="coerce")
    df["pio_ratio"] = np.where(pn >= 6, pd.to_numeric(df["piotroski"], errors="coerce") / pn, np.nan)
    df["mdd_abs"] = -pd.to_numeric(df["mdd"], errors="coerce")
    df["altman_niv"] = df["altman_zone"].map({"sûre": 2.0, "grise": 1.0, "détresse": 0.0})
    df["rsi_qual"] = _score_rsi_non_lineaire(df.get("rsi", pd.Series(np.nan, index=df.index)), df["pos_cours_5a"])
    for col in TOUTES:
        if col not in df:
            df[col] = np.nan

    # percentiles de toutes les métriques utilisées
    sens_col = {c: s for t in METRIQUES.values() for f in t.values() for c, s in f}
    for t in METRIQUES_LT.values():
        for f in t.values():
            for c, s in f:
                sens_col.setdefault(c, s)
    for c, s in METRIQUES_CT:
        sens_col.setdefault(c, s)

    pct = {c: _percentile(df, c, sens_col[c], reg["poids_secteur"]) for c in TOUTES}

    # ----------------------------------------------------------------------- #
    # 1. SCORE COMPOSITE ORIGINAL (strictement inchangé)
    # ----------------------------------------------------------------------- #
    facteurs, couverture = {}, pd.Series(0.0, index=df.index)
    for f in poids:
        vals = {}
        for type_ in ("std", "fin"):
            cols = [c for c, _ in METRIQUES[type_][f]]
            vals[type_] = pd.concat([pct[c] for c in cols], axis=1).mean(axis=1, skipna=True)
        facteurs[f] = pd.Series(np.where(df["est_fin"], vals["fin"], vals["std"]), index=df.index)

    for type_, masque in (("std", ~df["est_fin"]), ("fin", df["est_fin"])):
        cols = [c for f in METRIQUES[type_].values() for c, _ in f]
        dispo = pd.concat([pct[c].notna() for c in cols], axis=1).sum(axis=1)
        couverture = couverture.where(~masque, dispo / len(cols) * 100)

    # score composite : un facteur sans aucune donnée est exclu (poids renormalisé), pas mis à 50
    num = sum(facteurs[f].fillna(0) * w for f, w in poids.items())
    den = sum(facteurs[f].notna() * w for f, w in poids.items())
    composite = num / den.replace(0, np.nan)
    n = composite.count()
    if n >= 12:
        score = (composite.rank(method="average") - 0.5) / n * 100
    else:                                   # univers trop petit pour un classement par rang
        score = composite

    # ----------------------------------------------------------------------- #
    # 2. SCORE LONG TERME (score_lt : horizon 2 à 5 ans)
    # ----------------------------------------------------------------------- #
    facteurs_lt, couv_lt = {}, pd.Series(0.0, index=df.index)
    for f in POIDS_LT:
        vals_lt = {}
        for type_ in ("std", "fin"):
            cols_lt = [c for c, _ in METRIQUES_LT[type_][f]]
            if cols_lt:
                vals_lt[type_] = pd.concat([pct[c] for c in cols_lt], axis=1).mean(axis=1, skipna=True)
            else:
                vals_lt[type_] = pd.Series(np.nan, index=df.index)
        facteurs_lt[f] = pd.Series(np.where(df["est_fin"], vals_lt["fin"], vals_lt["std"]), index=df.index)

    for type_, masque in (("std", ~df["est_fin"]), ("fin", df["est_fin"])):
        # On mesure la couverture sur les métriques principales hors colonnes 5a optionnelles
        cols_principales = [
            c for f in METRIQUES_LT[type_].values() for c, _ in f
            if not c.endswith("_5a")
        ]
        if cols_principales:
            dispo_lt = pd.concat([pct[c].notna() for c in cols_principales], axis=1).sum(axis=1)
            couv_lt = couv_lt.where(~masque, dispo_lt / len(cols_principales) * 100)

    num_lt = sum(facteurs_lt[f].fillna(0) * w for f, w in POIDS_LT.items())
    den_lt = sum(facteurs_lt[f].notna() * w for f, w in POIDS_LT.items())
    comp_lt = num_lt / den_lt.replace(0, np.nan)
    comp_lt = comp_lt.where(couv_lt >= 35.0)
    n_lt = comp_lt.count()
    if n_lt >= 12:
        score_lt_ser = (comp_lt.rank(method="average") - 0.5) / n_lt * 100
    else:
        score_lt_ser = comp_lt

    # ----------------------------------------------------------------------- #
    # 3. SCORE COURT TERME (score_ct : horizon quelques semaines à 6 mois)
    # ----------------------------------------------------------------------- #
    f_ct_mom = pd.concat([pct["mom_12_1"], pct["dist_ma200"], pct["dist_ma50"], pct["dist_52w"]], axis=1).mean(axis=1, skipna=True)
    f_ct_timing = pct["rsi_qual"]
    f_ct_risq = pd.concat([pct["sortino"], pct["sharpe"], pct["vol"]], axis=1).mean(axis=1, skipna=True)
    f_ct_cata = pct["pos_cours_5a"]

    facteurs_ct = {"mom": f_ct_mom, "timing": f_ct_timing, "risq_ct": f_ct_risq, "cata": f_ct_cata}
    cols_ct_req = ["mom_12_1", "dist_ma200", "dist_52w", "rsi_qual", "sortino", "vol"]
    dispo_ct = pd.concat([pct[c].notna() for c in cols_ct_req], axis=1).sum(axis=1)

    num_ct = sum(facteurs_ct[f].fillna(0) * w for f, w in POIDS_CT.items())
    den_ct = sum(facteurs_ct[f].notna() * w for f, w in POIDS_CT.items())
    comp_ct = num_ct / den_ct.replace(0, np.nan)
    comp_ct = comp_ct.where(dispo_ct >= 3)
    n_ct = comp_ct.count()
    if n_ct >= 12:
        score_ct_ser = (comp_ct.rank(method="average") - 0.5) / n_ct * 100
    else:
        score_ct_ser = comp_ct

    # ----------------------------------------------------------------------- #
    # 4. Assemblage final par titre
    # ----------------------------------------------------------------------- #
    aujourd_hui = datetime.now(timezone.utc).date()
    res = {}
    for i, r in df.iterrows():
        f = {k: (None if pd.isna(facteurs[k][i]) else int(round(facteurs[k][i]))) for k in poids}
        v, q, ri = (50 if f[k] is None else f[k] for k in ("valo", "qual", "risq"))
        s = None if pd.isna(score[i]) else int(round(score[i]))
        cov = int(round(couverture[i]))
        alertes = []
        detresse = r.get("altman_zone") == "détresse"
        marge = r.get("marge_secu")
        marge = None if marge is None or pd.isna(marge) else float(marge)
        spread = r.get("spread")
        spread = None if spread is None or pd.isna(spread) else float(spread)

        if detresse:
            alertes.append("Zone de détresse (Altman) : risque de défaut élevé")
        if v >= 70 and q <= 30:
            alertes.append("Bon marché mais faible qualité : piège de valeur possible")
        if s is not None and f["valo"] is not None and v <= 25 and s >= 60:
            alertes.append("Bonne société mais valorisation tendue")
        if s is None:
            alertes.append("Classement impossible : moins de 5 titres comparables dans cet univers")
        elif cov < reg["couverture_min"]:
            alertes.append(f"Données incomplètes ({cov} % des métriques disponibles)")

        if s is None or cov < reg["couverture_min"]:
            signal = "INSUFFISANT"
        elif s >= reg["achat_fort"] and v >= 50 and ri >= 40 and not detresse and (marge is None or marge > 0) and (spread is None or spread >= 2):
            signal = "ACHAT FORT"
        elif s >= reg["achat"] and ri >= 35 and not detresse and (marge is None or marge > -20) and (spread is None or spread >= 0):
            signal = "ACHAT"
        elif s <= reg["vente"] or ri <= 15 or detresse:
            signal = "VENTE"
        elif v <= 25 and s >= 60:
            signal = "CONSERVER (Trop chère)"
        else:
            signal = "CONSERVER"

        # Scores LT et CT + garde-fous dédiés
        s_lt = None if pd.isna(score_lt_ser[i]) else int(round(score_lt_ser[i]))
        if s_lt is not None and detresse:
            s_lt = min(s_lt, 35)

        s_ct = None if pd.isna(score_ct_ser[i]) else int(round(score_ct_ser[i]))
        if s_ct is not None:
            j_res = _jours_avant_resultats(r.get("calendrier"), aujourd_hui)
            if j_res is not None and 0 <= j_res <= 5:
                s_ct = max(0, s_ct - 3)

        if s_lt is None or s_ct is None:
            profil_lt_ct = "Données partielles"
        elif s_lt >= 75 and s_ct >= 75:
            profil_lt_ct = "Leader aligné"
        elif s_lt >= 75 and s_ct <= 35:
            profil_lt_ct = "Qualité en attente"
        elif s_lt <= 40 and s_ct >= 75:
            profil_lt_ct = "Trade tactique"
        elif s_lt <= 40 and s_ct <= 40:
            profil_lt_ct = "À éviter"
        else:
            profil_lt_ct = "Équilibré"

        res[r["ticker"]] = {
            "score": s,
            "score_lt": s_lt,
            "score_ct": s_ct,
            "profil_lt_ct": profil_lt_ct,
            "valo": f["valo"],
            "qual": f["qual"],
            "crois": f["crois"],
            "risq": f["risq"],
            "mom": f["mom"],
            "signal": signal,
            "couverture": cov,
            "alertes_score": alertes,
        }
    return res