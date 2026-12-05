# app/engine/allocator.py
"""
Moteur d'Allocation & d'Exécution pour Terminal Quant :
1. Filtres éliminatoires (PEA, budget unitaire, devise, solidité bilan, agenda résultats)
2. Étape 1 — Sélection mathématique pure des 3 meilleures actions (fondamentaux, valorisation, momentum)
3. Étape 2 — Influence macroéconomique appliquée sur les 3 actions choisies (score macro + sizing k_macro)
4. Étape 3 — Robot d'actualités IA (sentiment.py) exécuté en parallèle sur les 3 élues
"""

from __future__ import annotations

import math
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

try:
    from app.engine.sentiment import analyser_actualites
except Exception:  # pragma: no cover - repli si le module NLP n'est pas chargé
    analyser_actualites = None  # type: ignore

# Suffixes boursiers éligibles PEA (Espace Économique Européen)
SUFFIXES_PEA = (
    ".PA", ".DE", ".F", ".AS", ".BR", ".MC", ".MI", ".LS",
    ".VI", ".HE", ".ST", ".OL", ".CO", ".IR", ".AT", ".WA", ".PR"
)

DEVISES_FORTES = {"EUR", "USD", "CHF", "GBP", "CAD", "AUD", "SEK", "NOK", "DKK", "JPY"}

# Taux de change de secours vers EUR (si le flux FX live est indisponible)
TAUX_VERS_EUR_DEFAUT = {
    "EUR": 1.0,
    "USD": 0.92,
    "CHF": 1.06,
    "GBP": 1.17,
    "CAD": 0.67,
    "AUD": 0.60,
    "JPY": 0.0061,
    "SEK": 0.087,
    "NOK": 0.085,
    "DKK": 0.134,
    "HKD": 0.118,
    "CNY": 0.127,
    "BRL": 0.165,
    "INR": 0.011,
}

SECTEURS_FR = {
    "Technology": "Technologie",
    "Healthcare": "Santé",
    "Financial Services": "Finance",
    "Consumer Cyclical": "Conso. cyclique",
    "Consumer Defensive": "Conso. défensive",
    "Industrials": "Industrie",
    "Energy": "Énergie",
    "Basic Materials": "Matériaux",
    "Utilities": "Services publics",
    "Real Estate": "Immobilier",
    "Communication Services": "Communication",
}


def _num(val: Any) -> Optional[float]:
    if val is None or isinstance(val, bool):
        return None
    try:
        f = float(val)
        return None if (math.isnan(f) or math.isinf(f)) else f
    except (TypeError, ValueError):
        return None


def _clamp(val: float, low: float, high: float) -> float:
    return max(low, min(high, val))


def est_eligible_pea(row: Dict[str, Any]) -> bool:
    """Vérifie l'éligibilité PEA (siège/cotation dans l'Espace Économique Européen)."""
    tk = str(row.get("ticker") or "").upper().strip()
    if any(tk.endswith(suf) for suf in SUFFIXES_PEA):
        return True
    continent = str(row.get("continent") or "")
    devise = str(row.get("devise") or "").upper()
    if continent == "Europe" and devise in {"EUR", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF"}:
        return True
    return False


def _jours_avant(iso_str: Optional[str]) -> Optional[int]:
    if not iso_str:
        return None
    try:
        cible = datetime.strptime(str(iso_str)[:10], "%Y-%m-%d").date()
        auj = datetime.now(timezone.utc).date()
        return (cible - auj).days
    except ValueError:
        return None


def dedupliquer_univers(lignes: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Fusionne les doublons multi-indices (ex. SP 500 + NASDAQ 100) en conservant la fiche la plus complète."""
    par_ticker: Dict[str, Dict[str, Any]] = {}
    for raw in lignes:
        tk = str(raw.get("ticker") or "").upper().strip()
        if not tk:
            continue
        item = dict(raw)
        indice = str(item.get("indice") or "").strip()
        if tk not in par_ticker:
            item["_indices"] = [indice] if indice else []
            par_ticker[tk] = item
        else:
            existant = par_ticker[tk]
            if indice and indice not in existant["_indices"]:
                existant["_indices"].append(indice)
            cov_new = _num(item.get("couverture")) or 0
            cov_old = _num(existant.get("couverture")) or 0
            if cov_new > cov_old:
                indices_sauves = existant["_indices"]
                par_ticker[tk] = item
                par_ticker[tk]["_indices"] = indices_sauves
    return list(par_ticker.values())


def construire_table_fx(macro_items: Optional[List[Dict[str, Any]]] = None) -> Dict[str, float]:
    """Construit la table de conversion vers EUR depuis les données macro si disponibles."""
    taux_eur = dict(TAUX_VERS_EUR_DEFAUT)
    if not macro_items:
        return taux_eur

    for it in macro_items:
        tk = str(it.get("ticker") or "").upper()
        prix = _num(it.get("prix"))
        if not prix or prix <= 0:
            continue
        if tk in {"EURUSD=X", "EURUSD"}:
            taux_eur["USD"] = 1.0 / prix
        elif tk in {"EURCHF=X", "EURCHF"}:
            taux_eur["CHF"] = 1.0 / prix
        elif tk in {"EURGBP=X", "EURGBP"}:
            taux_eur["GBP"] = 1.0 / prix
        elif tk in {"EURJPY=X", "EURJPY"}:
            taux_eur["JPY"] = 1.0 / prix
    return taux_eur


def convertir_devise(montant: float, devise_src: str, devise_dst: str, taux_eur: Dict[str, float]) -> Tuple[float, float]:
    """Convertit un montant de devise_src vers devise_dst. Retourne (montant_converti, taux_change)."""
    src = (devise_src or "EUR").upper()
    dst = (devise_dst or "EUR").upper()
    if src == dst:
        return montant, 1.0
    r_src = taux_eur.get(src, 1.0)
    r_dst = taux_eur.get(dst, 1.0)
    if r_dst <= 0:
        return montant, 1.0
    taux = r_src / r_dst
    return montant * taux, taux


def analyser_regime_macro(qcm: Dict[str, Any], macro_items: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
    """Détermine le régime macroéconomique (Pilote Auto via /api/macro ou Convictions manuelles)."""
    mode = str(qcm.get("macro_mode") or "auto")
    taux = str(qcm.get("macro_taux") or "stable")
    regime = str(qcm.get("macro_regime") or "expansion")
    matieres = str(qcm.get("macro_matieres") or "neutre")
    resume_sources: List[str] = []

    if mode == "auto" and macro_items:
        by_tk = {str(it.get("ticker") or "").upper(): it for it in macro_items}

        # 1. Taux 10 ans US (^TNX)
        tnx = by_tk.get("^TNX")
        if tnx:
            v1m = _num(tnx.get("var_1m")) or 0.0
            px = _num(tnx.get("prix")) or 4.0
            if v1m > 5.0 or px > 4.4:
                taux = "hausse"
                resume_sources.append(f"Taux 10Y élevés/en hausse ({px:.2f} %)")
            elif v1m < -5.0:
                taux = "baisse"
                resume_sources.append(f"Détente sur les taux 10Y ({v1m:+.1f} % / 1M)")
            else:
                taux = "stable"
                resume_sources.append(f"Taux 10Y stabilisés ({px:.2f} %)")

        # 2. Régime économique & volatilité (VIX / S&P 500)
        vix = by_tk.get("^VIX")
        spx = by_tk.get("^GSPC")
        vix_px = _num(vix.get("prix")) if vix else None
        spx_1m = _num(spx.get("var_1m")) if spx else None
        if (vix_px and vix_px > 24.0) or (spx_1m is not None and spx_1m < -4.0):
            regime = "ralentissement"
            resume_sources.append("Aversion au risque détectée sur les indices")
        else:
            regime = "expansion"
            resume_sources.append("Tendance de marché constructive")

        # 3. Matières premières (Pétrole / Cuivre / Or)
        oil = by_tk.get("CL=F") or by_tk.get("BZ=F")
        copper = by_tk.get("HG=F")
        gold = by_tk.get("GC=F")
        oil_1m = _num(oil.get("var_1m")) if oil else 0.0
        cop_1m = _num(copper.get("var_1m")) if copper else 0.0
        gold_1m = _num(gold.get("var_1m")) if gold else 0.0

        if (oil_1m or 0) > 6.0:
            matieres = "energie_hausse"
            resume_sources.append(f"Pétrole en hausse ({oil_1m:+.1f} % / 1M)")
        elif (cop_1m or 0) > 5.0:
            matieres = "metaux_hausse"
            resume_sources.append(f"Métaux industriels porteurs ({cop_1m:+.1f} % / 1M)")
        elif (gold_1m or 0) > 5.0 and regime == "ralentissement":
            matieres = "or_refuge"
            resume_sources.append("Flux refuges sur l'or")
        else:
            matieres = "neutre"

    # Coefficient de déploiement du cash selon le régime macro
    if regime == "stagflation":
        k_macro = 0.70
    elif regime == "ralentissement":
        k_macro = 0.80
    elif taux == "hausse":
        k_macro = 0.85
    else:
        k_macro = 1.00

    return {
        "mode": mode,
        "taux": taux,
        "regime": regime,
        "matieres": matieres,
        "k_macro": k_macro,
        "resume": " · ".join(resume_sources) if resume_sources else f"Taux : {taux} · Régime : {regime}",
    }


def _score_macro_titre(row: Dict[str, Any], macro_ctx: Dict[str, Any]) -> Tuple[float, List[str]]:
    """Calcule l'ajustement macro [-15, +15] appliqué sur une action retenue."""
    bonus = 0.0
    notes: List[str] = []
    secteur = str(row.get("secteur") or "")
    nd_ebitda = _num(row.get("nd_ebitda"))
    part_vt = _num(row.get("part_vt"))
    fcf_yield = _num(row.get("fcf_yield"))
    marge_op = _num(row.get("marge_op"))
    spread = _num(row.get("spread"))
    cagr_ca = _num(row.get("cagr_ca"))
    beta = _num(row.get("beta"))

    taux = macro_ctx["taux"]
    regime = macro_ctx["regime"]
    matieres = macro_ctx["matieres"]

    # 1. Sensibilité aux taux d'intérêt
    if taux == "hausse":
        if nd_ebitda is not None and nd_ebitda < 0:
            bonus += 4.5
            notes.append("Macro (taux élevés) : trésorerie nette positive rémunérée")
        elif nd_ebitda is not None and nd_ebitda > 3.0:
            bonus -= 6.0
            notes.append("Macro (taux élevés) : coût de la dette élevé")
        if secteur in {"Real Estate", "Utilities"}:
            bonus -= 5.0
            notes.append("Macro (taux élevés) : pression sur les valeurs sensibles aux taux")
        if part_vt is not None and part_vt > 80:
            bonus -= 4.0
        if fcf_yield is not None and fcf_yield >= 5.5:
            bonus += 3.0
    elif taux == "baisse":
        if secteur in {"Technology", "Real Estate", "Consumer Cyclical"}:
            bonus += 4.5
            notes.append("Macro (baisse des taux) : détente favorable à la valorisation")
        if cagr_ca is not None and cagr_ca >= 10:
            bonus += 3.0
    else:
        if fcf_yield is not None and fcf_yield >= 4.5:
            bonus += 1.5
            notes.append("Macro (taux stables) : visibilité sur les flux de trésorerie")

    # 2. Régime économique
    if regime == "ralentissement":
        if secteur in {"Healthcare", "Consumer Defensive", "Utilities"}:
            bonus += 5.5
            notes.append("Macro (ralentissement) : profil défensif résilient")
        elif secteur in {"Consumer Cyclical", "Basic Materials"}:
            bonus -= 4.0
            notes.append("Macro (ralentissement) : exposition cyclique pénalisée")
        if beta is not None and beta < 0.85:
            bonus += 3.0
    elif regime == "stagflation":
        if (marge_op is not None and marge_op >= 18.0) and (spread is not None and spread >= 4.0):
            bonus += 6.5
            notes.append("Macro (stagflation) : fort pricing power protégeant les marges")
        elif marge_op is not None and marge_op < 8.0:
            bonus -= 6.0
            notes.append("Macro (stagflation) : marges étroites vulnérables à l'inflation")
        if secteur in {"Energy", "Basic Materials", "Healthcare"}:
            bonus += 4.0
    elif regime == "expansion":
        if secteur in {"Technology", "Industrials", "Financial Services", "Consumer Cyclical"}:
            bonus += 3.0
            notes.append("Macro (expansion) : secteur porté par le cycle économique")

    # 3. Matières premières
    if matieres == "energie_hausse":
        if secteur == "Energy":
            bonus += 6.5
            notes.append("Macro (pétrole en hausse) : vent arrière sur le secteur énergie")
        elif secteur in {"Industrials", "Consumer Cyclical"} and (marge_op is not None and marge_op < 8.0):
            bonus -= 3.5
    elif matieres == "metaux_hausse":
        if secteur in {"Basic Materials", "Industrials"}:
            bonus += 5.5
            notes.append("Macro (métaux porteurs) : soutien de la demande industrielle")
    elif matieres == "or_refuge":
        if secteur == "Basic Materials":
            bonus += 4.0

    return _clamp(bonus, -15.0, 15.0), notes


def _passe_filtres_durs(
    row: Dict[str, Any],
    qcm: Dict[str, Any],
    taux_eur: Dict[str, float],
) -> Tuple[bool, str]:
    """Applique les contraintes éliminatoires du QCM. Retourne (valide, motif_rejet)."""
    prix = _num(row.get("prix"))
    score = _num(row.get("score"))
    couverture = _num(row.get("couverture")) or 0.0
    signal = str(row.get("signal") or "")

    if prix is None or prix <= 0 or score is None:
        return False, "données_incomplètes"
    if couverture < 55.0 or signal == "INSUFFISANT":
        return False, "couverture_insuffisante"

    # 1. Enveloppe fiscale (PEA)
    enveloppe = str(qcm.get("enveloppe") or "indifferent")
    if enveloppe == "pea" and not est_eligible_pea(row):
        return False, "non_eligible_pea"

    # 2. Devise
    devise_compte = str(qcm.get("devise_compte") or "EUR").upper()
    devise_titre = str(row.get("devise") or "EUR").upper()
    devise_pref = str(qcm.get("devise_pref") or "toutes")
    if devise_pref == "locale_uniquement" and devise_titre != devise_compte:
        return False, "devise_non_locale"
    if devise_pref == "devises_fortes" and devise_titre not in DEVISES_FORTES:
        return False, "devise_exotique"

    # 3. Budget unitaire vs fractions d'actions
    budget_op = max(50.0, _num(qcm.get("budget_op")) or 1000.0)
    fractions = bool(qcm.get("fractions_actions", False))
    if not fractions:
        budget_local, _ = convertir_devise(budget_op, devise_compte, devise_titre, taux_eur)
        if prix > budget_local * 0.995:
            return False, "cours_superieur_budget"

    # 4. Zones géographiques
    zones = qcm.get("zones") or []
    if isinstance(zones, list) and zones and "Toutes" not in zones:
        cont = str(row.get("continent") or "")
        if cont not in zones:
            return False, "zone_geographique"

    # 5. Secteurs inclus / exclus
    secteur = str(row.get("secteur") or "")
    secteurs_inclus = qcm.get("secteurs_inclus") or []
    secteurs_exclus = qcm.get("secteurs_exclus") or []
    if isinstance(secteurs_inclus, list) and secteurs_inclus and "Tous" not in secteurs_inclus:
        if secteur not in secteurs_inclus:
            return False, "secteur_non_retenu"
    if isinstance(secteurs_exclus, list) and secteur in secteurs_exclus:
        return False, "secteur_exclu"

    # 6. Taille de capitalisation (Md$)
    cap = _num(row.get("cap_usd_md"))
    cap_taille = str(qcm.get("cap_taille") or "toutes")
    if cap is not None and cap_taille != "toutes":
        if cap_taille == "mega" and cap < 100.0:
            return False, "cap_trop_petite"
        elif cap_taille == "large" and not (10.0 <= cap <= 150.0):
            return False, "cap_hors_large"
        elif cap_taille == "mid" and not (2.0 <= cap < 10.0):
            return False, "cap_hors_mid"
        elif cap_taille == "small" and cap >= 2.0:
            return False, "cap_trop_grande"

    # 7. Tolérance au risque & solidité bilan
    risque = str(qcm.get("niveau_risque") or "equilibre")
    altman_zone = str(row.get("altman_zone") or "")
    nd_ebitda = _num(row.get("nd_ebitda"))
    vol = _num(row.get("vol"))
    beta = _num(row.get("beta"))
    pio = _num(row.get("piotroski"))
    pio_n = _num(row.get("piotroski_n"))
    pio_sur_9 = (pio / pio_n * 9.0) if (pio is not None and pio_n and pio_n > 0) else None

    if risque == "prudent":
        if altman_zone == "détresse":
            return False, "altman_detresse"
        if nd_ebitda is not None and nd_ebitda > 3.0:
            return False, "levier_trop_eleve"
        if vol is not None and vol > 38.0:
            return False, "volatilite_trop_elevee"
        if beta is not None and beta > 1.35:
            return False, "beta_trop_eleve"
        if pio_sur_9 is not None and pio_sur_9 < 5.0:
            return False, "piotroski_insuffisant"
    elif risque == "equilibre":
        if altman_zone == "détresse":
            return False, "altman_detresse"
        if nd_ebitda is not None and nd_ebitda > 4.5:
            return False, "levier_trop_eleve"
        if vol is not None and vol > 58.0:
            return False, "volatilite_trop_elevee"

    # 8. Évitement des publications de résultats imminentes
    if bool(qcm.get("eviter_resultats", True)):
        cal = row.get("calendrier") or {}
        j_res = _jours_avant(cal.get("resultat_date"))
        if j_res is not None and 0 <= j_res <= 10:
            return False, "resultats_imminents"

    # 9. Style Dividende exige un dividende réel
    if str(qcm.get("style") or "") == "dividende":
        div_y = _num(row.get("div_yield")) or 0.0
        if div_y < 2.0:
            return False, "dividende_insuffisant"

    return True, ""


def _calculer_score_math(row: Dict[str, Any], qcm: Dict[str, Any]) -> float:
    """Étape 1 : Score purement mathématique et fondamental [0, 100] (sans macro ni news)."""
    horizon = str(qcm.get("horizon") or "long")
    style = str(qcm.get("style") or "equilibre")

    s_comp = _num(row.get("score")) or 50.0
    s_lt = _num(row.get("score_lt"))
    if s_lt is None:
        s_lt = s_comp
    s_ct = _num(row.get("score_ct"))
    if s_ct is None:
        s_ct = s_comp

    valo = _num(row.get("valo")) or 50.0
    qual = _num(row.get("qual")) or 50.0
    crois = _num(row.get("crois")) or 50.0
    risq = _num(row.get("risq")) or 50.0
    mom = _num(row.get("mom")) or 50.0

    # Pondération selon l'horizon
    if horizon == "court":
        base = 0.55 * s_ct + 0.20 * s_lt + 0.25 * mom
    elif horizon == "moyen":
        base = 0.40 * s_lt + 0.35 * s_ct + 0.25 * s_comp
    else:  # long (2-5+ ans)
        base = 0.60 * s_lt + 0.15 * s_ct + 0.25 * s_comp

    # Ajustement selon le style d'investissement
    if style == "value":
        style_score = 0.65 * valo + 0.35 * qual
    elif style == "qualite":
        style_score = 0.70 * qual + 0.30 * risq
    elif style == "croissance":
        style_score = 0.65 * crois + 0.35 * mom
    elif style == "dividende":
        div_y = _num(row.get("div_yield")) or 0.0
        fcf_y = _num(row.get("fcf_yield")) or 0.0
        bonus_div = min(100.0, div_y * 14.0 + (15.0 if fcf_y >= div_y else -10.0))
        style_score = 0.50 * bonus_div + 0.30 * qual + 0.20 * risq
    else:
        style_score = s_comp

    score_brut = 0.65 * base + 0.35 * style_score

    # Bonus d'adéquation mathématique fine (Fit)
    fit = 0.0
    marge = _num(row.get("marge_secu"))
    spread = _num(row.get("spread"))
    per_ecart_5a = _num(row.get("per_ecart_5a"))
    g_imp = _num(row.get("g_implicite"))
    g_ret = _num(row.get("g_retenue"))

    if marge is not None and marge >= 20.0:
        fit += 4.0
    if spread is not None and spread >= 5.0:
        fit += 4.0
    if per_ecart_5a is not None and per_ecart_5a <= -12.0:
        fit += 3.0
    if g_imp is not None and g_ret is not None and (g_imp - g_ret) > 6.0:
        fit -= 5.0

    if str(row.get("signal") or "") == "ACHAT FORT":
        fit += 4.0
    elif str(row.get("signal") or "") == "VENTE":
        fit -= 10.0

    return round(_clamp(score_brut + fit, 0.0, 100.0), 1)


def _analyser_actu_robot_titre(ticker: str, nom: str) -> Dict[str, Any]:
    """Étape 3 : Exécute le robot d'actualités IA (sentiment.py) pour un titre retenu."""
    if analyser_actualites is None:
        return {
            "statut": "indisponible",
            "score": None,
            "verdict": "Module IA indisponible",
            "synthese": "",
            "nb_articles": 0,
            "articles": [],
            "bonus": 0.0,
        }

    try:
        rapport = analyser_actualites(ticker, nom) or {}
        articles = rapport.get("articles") or []
        nb = len(articles)
        sc = _num(rapport.get("score"))
        verdict = str(rapport.get("verdict") or "Neutre")
        synthese = str(rapport.get("synthese") or "")

        if nb > 0 and sc is not None:
            # Impact borné entre -10 et +10 points autour du pivot neutre (50/100)
            bonus = round(_clamp((sc - 50.0) * 0.20, -10.0, 10.0), 1)
            statut = "ok"
        else:
            bonus = 0.0
            statut = "aucune_actu"

        articles_legers = [
            {
                "titre": art.get("titre") or "Article",
                "url": art.get("url") or "#",
                "source": art.get("source") or art.get("domaine") or "Web",
                "date": art.get("date") or "",
                "score": _num(art.get("score")),
                "verdict": art.get("verdict") or "",
                "extrait": (art.get("hits")[0].get("extrait") if art.get("hits") else ""),
            }
            for art in articles[:4]
        ]

        return {
            "statut": statut,
            "score": round(sc, 0) if sc is not None else None,
            "verdict": verdict,
            "synthese": synthese,
            "nb_articles": nb,
            "articles": articles_legers,
            "bonus": bonus,
        }
    except Exception as exc:
        return {
            "statut": "erreur",
            "score": None,
            "verdict": "Analyse indisponible",
            "synthese": f"Flux d'actualités momentanément inaccessible ({type(exc).__name__}).",
            "nb_articles": 0,
            "articles": [],
            "bonus": 0.0,
        }


def _calculer_plan_execution(
    row: Dict[str, Any],
    qcm: Dict[str, Any],
    macro_ctx: Dict[str, Any],
    taux_eur: Dict[str, float],
    score_math: float,
    s_macro: float,
    notes_macro: List[str],
) -> Dict[str, Any]:
    """Calcule le ticket d'ordre complet avec influence macroéconomique (score_macro & k_macro)."""
    prix = float(_num(row.get("prix")) or 0.0)
    devise_titre = str(row.get("devise") or "EUR").upper()
    devise_compte = str(qcm.get("devise_compte") or "EUR").upper()

    capital_total = max(100.0, _num(qcm.get("capital_total")) or 10000.0)
    budget_op = max(50.0, _num(qcm.get("budget_op")) or 1500.0)
    risque_cap_pct = _clamp(_num(qcm.get("risque_capital_pct")) or 1.5, 0.25, 10.0)
    stop_max_pct = _clamp(_num(qcm.get("stop_max_pct")) or 15.0, 4.0, 35.0)
    fractions = bool(qcm.get("fractions_actions", False))
    mode_ordre = str(qcm.get("mode_ordre") or "limite_repli")
    horizon = str(qcm.get("horizon") or "long")

    vol = _num(row.get("vol")) or 28.0
    rsi = _num(row.get("rsi"))
    dist_ma200 = _num(row.get("dist_ma200"))
    valo_base = _num(row.get("valo_base"))
    valo_bull = _num(row.get("valo_bull"))
    dist_52w = _num(row.get("dist_52w"))

    # 1. Prix d'entrée et type d'ordre
    if mode_ordre == "marche":
        prix_entree = prix
        type_ordre = "Ordre au marché (ou limite au cours actuel)"
        timing_tech = "Exécution immédiate demandée"
    else:
        if rsi is not None and rsi > 68.0:
            decote = 0.035
            type_ordre = "Ordre limite sur repli (-3,5 %)"
            timing_tech = f"Titre en surachat court terme (RSI {rsi:.0f}) : attendre une respiration vers le support"
        elif dist_ma200 is not None and dist_ma200 > 22.0:
            decote = 0.030
            type_ordre = "Ordre limite sur repli (-3,0 %)"
            timing_tech = f"Cours étiré à +{dist_ma200:.0f} % de sa MM200 : privilégier un ordre limite patient"
        elif rsi is not None and rsi < 35.0:
            decote = 0.010
            type_ordre = "Entrée fractionnée en 2 tranches"
            timing_tech = f"Zone de survente (RSI {rsi:.0f}) : engager 50 % maintenant et 50 % sur confirmation haussière"
        else:
            decote = 0.005
            type_ordre = "Ordre limite ajusté (-0,5 %)"
            timing_tech = "Configuration technique saine : fenêtre d'entrée active"
        prix_entree = prix * (1.0 - decote)

    dec_px = 4 if prix_entree < 5 else 2
    prix_entree = round(prix_entree, dec_px)

    # 2. Stop-Loss calibré sur la volatilité et borné par la tolérance utilisateur
    facteur_h = 0.45 if horizon == "court" else (0.60 if horizon == "moyen" else 0.75)
    stop_vol_pct = _clamp(vol * facteur_h, 6.0, stop_max_pct)
    stop_pct = round(min(stop_max_pct, stop_vol_pct), 1)
    prix_stop = round(prix_entree * (1.0 - stop_pct / 100.0), dec_px)

    # 3. Objectif de cours & Ratio Rendement/Risque
    cibles_candidates: List[float] = []
    if valo_base is not None and valo_base > prix_entree * 1.05:
        cibles_candidates.append(valo_base)
    if dist_52w is not None and dist_52w < -5.0:
        sommet_52s = prix / (1.0 + dist_52w / 100.0)
        if sommet_52s > prix_entree * 1.06:
            cibles_candidates.append(sommet_52s)
    if not cibles_candidates:
        mult_cible = 1.15 if horizon == "court" else (1.25 if horizon == "moyen" else 1.38)
        cibles_candidates.append(prix_entree * mult_cible)

    prix_cible = round(max(cibles_candidates), dec_px)
    if valo_bull is not None and prix_cible > valo_bull:
        prix_cible = round(valo_bull, dec_px)

    potentiel_pct = ((prix_cible / prix_entree) - 1.0) * 100.0 if prix_entree > 0 else 0.0
    risque_unitaire = max(1e-6, prix_entree - prix_stop)
    gain_unitaire = max(0.0, prix_cible - prix_entree)
    rr_ratio = round(gain_unitaire / risque_unitaire, 2)

    # 4. Position Sizing (Plafond budget vs Plafond risque capital vs Coefficient macro)
    risque_euros_max = capital_total * (risque_cap_pct / 100.0)
    budget_par_risque = risque_euros_max / (stop_pct / 100.0)
    k_macro = macro_ctx["k_macro"]
    budget_recommande_compte = min(budget_op, budget_par_risque) * k_macro

    marge_fx = 0.9975 if devise_titre != devise_compte else 1.0
    budget_local, taux_fx = convertir_devise(
        budget_recommande_compte * marge_fx, devise_compte, devise_titre, taux_eur
    )

    if fractions:
        quantite = round(budget_local / prix_entree, 3) if prix_entree > 0 else 0.0
    else:
        quantite = float(math.floor(budget_local / prix_entree)) if prix_entree > 0 else 0.0

    montant_engage_local = round(quantite * prix_entree, 2)
    montant_engage_compte, _ = convertir_devise(montant_engage_local, devise_titre, devise_compte, taux_eur)
    montant_engage_compte = round(montant_engage_compte, 2)
    reliquat_compte = round(max(0.0, budget_op - montant_engage_compte), 2)
    perte_max_compte = round(montant_engage_compte * (stop_pct / 100.0), 2)
    poids_portefeuille_pct = round((montant_engage_compte / capital_total) * 100.0, 1)

    # 5. Agenda & Timing calendaire
    cal = row.get("calendrier") or {}
    j_res = _jours_avant(cal.get("resultat_date"))
    j_div = _jours_avant(cal.get("div_date"))
    agenda_notes: List[str] = []
    if j_res is not None and j_res >= 0:
        agenda_notes.append(f"Prochains résultats dans {j_res} j ({cal.get('resultat_date')})")
    if j_div is not None and 0 <= j_div <= 30:
        agenda_notes.append(f"Détachement dividende dans {j_div} j ({cal.get('div_date')})")

    # 6. Synthèse pédagogique des raisons & vigilances
    raisons: List[str] = []
    marge_secu = _num(row.get("marge_secu"))
    spread = _num(row.get("spread"))
    pio = _num(row.get("piotroski"))
    pio_n = _num(row.get("piotroski_n"))
    score_lt = _num(row.get("score_lt"))
    score_ct = _num(row.get("score_ct"))

    if score_lt is not None and score_ct is not None:
        raisons.append(
            f"Scores : {score_lt:.0f}/100 Long Terme et {score_ct:.0f}/100 Court Terme ({row.get('profil_lt_ct') or 'Équilibré'})"
        )
    if marge_secu is not None and marge_secu >= 10:
        raisons.append(f"Marge de sécurité de +{marge_secu:.1f} % sous la valeur intrinsèque ({valo_base:.2f} {devise_titre})")
    if spread is not None and spread > 0:
        raisons.append(f"Création de valeur positive : ROIC − WACC à +{spread:.1f} pts")
    if pio is not None and pio_n:
        raisons.append(f"Solidité financière Piotroski : {int(pio)}/{int(pio_n)}")
    raisons.extend(notes_macro[:2])

    vigilances: List[str] = []
    if vol > 35:
        vigilances.append(f"Volatilité marquée ({vol:.0f} % / an) : taille de position ajustée automatiquement")
    if rr_ratio < 1.8:
        vigilances.append(f"Ratio rendement/risque modéré ({rr_ratio:.2f}x) : surveiller le point d'entrée")
    if k_macro < 1.0:
        vigilances.append(f"Prudence macro ({int(k_macro * 100)} % déployé) : conserver le reliquat en liquidités")
    if devise_titre != devise_compte:
        vigilances.append(f"Exposition au change {devise_compte}/{devise_titre} (taux {taux_fx:.4f})")

    score_post_macro = round(_clamp(score_math + s_macro, 0.0, 100.0), 1)

    return {
        "ticker": row.get("ticker"),
        "nom": row.get("nom"),
        "indice": row.get("indice"),
        "indices": row.get("_indices") or ([row.get("indice")] if row.get("indice") else []),
        "secteur": row.get("secteur"),
        "secteur_fr": SECTEURS_FR.get(str(row.get("secteur") or ""), row.get("secteur") or "—"),
        "devise": devise_titre,
        "devise_compte": devise_compte,
        "eligible_pea": est_eligible_pea(row),
        "signal": row.get("signal") or "NEUTRE",
        "score_global": _num(row.get("score")),
        "score_lt": score_lt,
        "score_ct": score_ct,
        "profil_lt_ct": row.get("profil_lt_ct") or "—",
        "score_math": score_math,
        "score_macro": round(s_macro, 1),
        "score_actu": 0.0,
        "score_perso": score_post_macro,
        "actu": {
            "statut": "en_attente",
            "score": None,
            "verdict": "Non exécuté",
            "synthese": "",
            "nb_articles": 0,
            "articles": [],
            "bonus": 0.0,
        },
        "execution": {
            "cours_actuel": round(prix, dec_px),
            "prix_entree": prix_entree,
            "type_ordre": type_ordre,
            "prix_stop": prix_stop,
            "stop_pct": stop_pct,
            "prix_cible": prix_cible,
            "potentiel_pct": round(potentiel_pct, 1),
            "rr_ratio": rr_ratio,
            "quantite": quantite,
            "fractions": fractions,
            "taux_fx": round(taux_fx, 5),
            "montant_engage_local": montant_engage_local,
            "montant_engage_compte": montant_engage_compte,
            "reliquat_compte": reliquat_compte,
            "perte_max_compte": perte_max_compte,
            "poids_portefeuille_pct": poids_portefeuille_pct,
            "k_macro": k_macro,
            "timing_tech": timing_tech,
            "agenda": agenda_notes,
        },
        "raisons": raisons[:5],
        "vigilances": vigilances[:4],
    }


def executer_allocation(
    univers_brut: List[Dict[str, Any]],
    qcm: Dict[str, Any],
    macro_items: Optional[List[Dict[str, Any]]] = None,
    avec_robot: bool = True,
) -> Dict[str, Any]:
    """
    Pipeline en 3 étapes :
    1. Sélection mathématique pure des 3 meilleures actions (fondamentaux / valorisation / momentum)
    2. Application de l'influence macroéconomique sur ces 3 actions choisies (score macro + sizing k_macro)
    3. Passage parallèle du robot d'actualités IA (sentiment.py) sur les 3 élues
    """
    univers = dedupliquer_univers(univers_brut)
    taux_eur = construire_table_fx(macro_items)

    rejets_stats: Dict[str, int] = {}
    eligibles_math: List[Tuple[float, Dict[str, Any]]] = []

    # Étape 1 : Filtrage et classement purement mathématique (sans macro)
    for row in univers:
        ok, motif = _passe_filtres_durs(row, qcm, taux_eur)
        if not ok:
            rejets_stats[motif] = rejets_stats.get(motif, 0) + 1
            continue
        s_math = _calculer_score_math(row, qcm)
        eligibles_math.append((s_math, row))

    eligibles_math.sort(key=lambda x: x[0], reverse=True)

    # Priorité mathématique aux titres ayant R/R >= 1.5, puis sélection stricte des 3 meilleures actions
    macro_ctx = analyser_regime_macro(qcm, macro_items)
    bons_rr_math: List[Dict[str, Any]] = []
    autres_math: List[Dict[str, Any]] = []

    for s_math, row in eligibles_math[:15]:
        # Étape 2 : Application de la macro sur la sélection mathématique
        s_macro, notes_macro = _score_macro_titre(row, macro_ctx)
        plan = _calculer_plan_execution(row, qcm, macro_ctx, taux_eur, s_math, s_macro, notes_macro)
        if plan["execution"]["quantite"] <= 0:
            continue
        if plan["execution"]["rr_ratio"] >= 1.5:
            bons_rr_math.append(plan)
        else:
            autres_math.append(plan)
        if len(bons_rr_math) >= 3:
            break

    top3 = (bons_rr_math + autres_math)[:3]

    # Étape 3 : Robot d'actualités IA en parallèle sur les 3 actions choisies
    if avec_robot and top3:
        with ThreadPoolExecutor(max_workers=3) as pool:
            futures = [
                pool.submit(_analyser_actu_robot_titre, str(item["ticker"]), str(item["nom"] or ""))
                for item in top3
            ]
            for item, fut in zip(top3, futures):
                actu = fut.result()
                item["actu"] = actu
                bonus_actu = float(actu.get("bonus") or 0.0)
                item["score_actu"] = round(bonus_actu, 1)
                item["score_perso"] = round(
                    _clamp(item["score_math"] + item["score_macro"] + bonus_actu, 0.0, 100.0), 1
                )

                sc_actu = actu.get("score")
                verdict_actu = actu.get("verdict") or "Neutre"
                if actu.get("statut") == "ok" and sc_actu is not None:
                    if sc_actu >= 62:
                        item["raisons"].insert(
                            0, f"Robot Actu IA ({sc_actu:.0f}/100 · {verdict_actu}) : flux d'actualités favorable"
                        )
                    elif sc_actu <= 38:
                        item["vigilances"].insert(
                            0, f"Alerte Robot Actu IA ({sc_actu:.0f}/100 · {verdict_actu}) : actualités récentes dégradées"
                        )

        # Réordonne les 3 élues selon le score final (Math + Macro + Actu IA)
        top3.sort(key=lambda x: x["score_perso"], reverse=True)

    return {
        "podium": top3,
        "candidats_reserve": [p["ticker"] for p in (bons_rr_math + autres_math)[:10]],
        "macro": macro_ctx,
        "stats": {
            "univers_total": len(univers),
            "eligibles": len(eligibles_math),
            "rejets": rejets_stats,
        },
    }