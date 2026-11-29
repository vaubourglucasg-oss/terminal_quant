"""Route API pour le calendrier des publications et dividendes sur les titres suivis."""
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone

from fastapi import APIRouter, Request

from app.engine.fetcher import (
    lire_watchlists_utilisateur,
    charger_lot_du_cache,
    rafraichir_calendrier_leger,
    _table_continent_par_indice,
)

router = APIRouter()

MOIS_FR = [
    "", "janv.", "févr.", "mars", "avr.", "mai", "juin",
    "juil.", "août", "sept.", "oct.", "nov.", "déc."
]


def _extraire_uid(request: Request) -> str:
    sess = getattr(request, "session", {}) or {}
    if sess.get("user_id") is not None:
        return str(sess["user_id"])
    u = sess.get("user")
    if isinstance(u, dict) and u.get("id") is not None:
        return str(u["id"])
    return "default"


def _formater_date_fr(iso_date: str) -> str:
    try:
        d = datetime.strptime(iso_date[:10], "%Y-%m-%d").date()
        return f"{d.day} {MOIS_FR[d.month]}"
    except Exception:
        return iso_date


def _cal_est_frais(cal: dict | None, max_heures: float = 18.0) -> bool:
    if not isinstance(cal, dict) or not cal.get("maj_cal"):
        return False
    try:
        maj = datetime.fromisoformat(str(cal["maj_cal"]).replace("Z", "+00:00"))
        return (datetime.now(timezone.utc) - maj).total_seconds() <= max_heures * 3600.0
    except Exception:
        return False


@router.get("/api/watchlists/calendrier")
def obtenir_calendrier_watchlists(request: Request):
    uid = _extraire_uid(request)
    wl = lire_watchlists_utilisateur(uid)
    items_map = wl.get("items") or {}
    tickers_suivis = sorted(items_map.keys())
    if not tickers_suivis:
        return {"lists": wl.get("lists") or [], "evenements": [], "nb_suivis": 0}

    en_cache = charger_lot_du_cache(tickers_suivis)
    a_completer = [
        tk for tk in tickers_suivis
        if tk not in en_cache or not _cal_est_frais(en_cache[tk].get("calendrier"))
    ]

    cal_frais: dict[str, dict] = {}
    if a_completer:
        with ThreadPoolExecutor(max_workers=4) as ex:
            futs = {ex.submit(rafraichir_calendrier_leger, tk): tk for tk in a_completer[:40]}
            for f in as_completed(futs):
                tk = futs[f]
                try:
                    res = f.result()
                    if res:
                        cal_frais[tk] = res
                except Exception:
                    pass

    aujourd_hui = datetime.now(timezone.utc).date()
    continent_indices = _table_continent_par_indice()
    evenements = []

    for tk in tickers_suivis:
        action = en_cache.get(tk) or {}
        cal = cal_frais.get(tk) or action.get("calendrier") or {}
        nom = action.get("nom") or cal.get("nom") or tk
        indice = action.get("indice") or ""
        if not indice and continent_indices:
            indice = "Tous les marchés"
        listes_tk = items_map.get(tk) or []
        devise = action.get("devise") or cal.get("devise") or ""

        # Événement 1 : Résultats
        res_dt = cal.get("resultat_date")
        if res_dt:
            try:
                d = datetime.strptime(res_dt[:10], "%Y-%m-%d").date()
                jours = (d - aujourd_hui).days
                if -1 <= jours <= 180:
                    evenements.append({
                        "ticker": tk,
                        "nom": nom,
                        "indice": indice,
                        "type": "resultat",
                        "libelle": "Résultats",
                        "date": res_dt[:10],
                        "date_fr": _formater_date_fr(res_dt),
                        "jours": jours,
                        "estime": bool(cal.get("resultat_estime")),
                        "detail": "Publication trimestrielle / annuelle",
                        "listes": listes_tk,
                    })
            except Exception:
                pass

        # Événement 2 : Détachement de dividende
        div_dt = cal.get("div_date")
        if div_dt:
            try:
                d = datetime.strptime(div_dt[:10], "%Y-%m-%d").date()
                jours = (d - aujourd_hui).days
                if -1 <= jours <= 180:
                    montant = cal.get("div_montant")
                    dy = action.get("div_yield") if action.get("div_yield") is not None else cal.get("div_yield")
                    morceaux = []
                    if montant is not None and montant > 0:
                        morceaux.append(f"{montant:.2f}".replace(".", ",") + (f" {devise}" if devise else ""))
                    if dy is not None and dy > 0.05:
                        morceaux.append("rend. " + f"{dy:.1f}".replace(".", ",") + " %")
                    evenements.append({
                        "ticker": tk,
                        "nom": nom,
                        "indice": indice,
                        "type": "dividende",
                        "libelle": "Dividende",
                        "date": div_dt[:10],
                        "date_fr": _formater_date_fr(div_dt),
                        "jours": jours,
                        "estime": bool(cal.get("div_estime")),
                        "detail": " · ".join(morceaux) if morceaux else "Détachement",
                        "listes": listes_tk,
                    })
            except Exception:
                pass

    evenements.sort(key=lambda x: (x["jours"], x["ticker"], x["type"]))
    return {
        "lists": wl.get("lists") or [],
        "evenements": evenements,
        "nb_suivis": len(tickers_suivis),
    }