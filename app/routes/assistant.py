# app/routes/assistant.py
import asyncio
import time
from typing import Any, Dict, List

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app.engine.allocator import executer_allocation
from app.engine.fetcher import charger_tout_le_cache, json_safe
from app.engine.scoring import calculer_scores, normaliser_reglages

try:
    from app.routes.screener import _MACRO_CACHE, _recuperer_macro_direct
except Exception:
    _MACRO_CACHE = None
    _recuperer_macro_direct = None

router = APIRouter()


def _normaliser_fiches_cache(actions: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Garantit que chaque action du cache mondial possède un indice principal exploitable."""
    univers: List[Dict[str, Any]] = []
    for raw in actions or []:
        if not isinstance(raw, dict) or not raw.get("ticker"):
            continue
        fiche = dict(raw)
        indices_liste = fiche.get("indices_liste") or ([fiche["indice"]] if fiche.get("indice") else [])
        if indices_liste and not fiche.get("indice"):
            fiche["indice"] = indices_liste[0]
        univers.append(fiche)
    return univers


def _enrichir_scores(univers: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Calcule les scores (LT, CT, global, signal, couverture) sur les fiches brutes du cache."""
    if not univers:
        return univers
    reg_defaut = normaliser_reglages({})
    res = calculer_scores(univers, reg_defaut)
    if isinstance(res, dict):
        mapping = res.get("scores") if isinstance(res.get("scores"), dict) else res
        for fiche in univers:
            tk = fiche.get("ticker")
            if tk and tk in mapping and isinstance(mapping[tk], dict):
                fiche.update(mapping[tk])
    elif isinstance(res, list):
        univers = _normaliser_fiches_cache(res)
    return univers


async def _obtenir_macro_fallback() -> List[Dict[str, Any]]:
    """Récupère les 49 indicateurs macro côté serveur si le navigateur ne les a pas envoyés."""
    if _MACRO_CACHE is None or _recuperer_macro_direct is None:
        return []
    now = time.time()
    if _MACRO_CACHE.get("items") and (now - float(_MACRO_CACHE.get("ts") or 0.0)) < 300.0:
        return list(_MACRO_CACHE["items"])
    try:
        items = await asyncio.to_thread(_recuperer_macro_direct)
        if items:
            _MACRO_CACHE["ts"] = now
            _MACRO_CACHE["items"] = items
        return items or []
    except Exception:
        return list(_MACRO_CACHE.get("items") or [])


@router.post("/api/assistant/analyser")
async def analyser_allocation(request: Request):
    try:
        payload = await request.json()
    except Exception:
        payload = {}

    qcm = payload.get("qcm") or {}
    portee = str(payload.get("portee") or qcm.get("portee") or "global").strip().lower()
    macro_items = payload.get("macro_items") or []
    lignes_client = payload.get("lignes") or []

    if portee == "indice_actuel":
        univers = _normaliser_fiches_cache(lignes_client if isinstance(lignes_client, list) else [])
        if not univers:
            return JSONResponse(
                status_code=400,
                content={
                    "erreur": "Aucune donnée pour l'indice ouvert. Chargez un indice ou sélectionnez « Monde entier »."
                },
            )
    else:
        toutes_actions = await asyncio.to_thread(charger_tout_le_cache)
        univers = _normaliser_fiches_cache(toutes_actions)
        if not univers and isinstance(lignes_client, list) and lignes_client:
            univers = _normaliser_fiches_cache(lignes_client)

    if not univers:
        return JSONResponse(
            status_code=400,
            content={"erreur": "Aucune donnée de marché disponible en cache. Lancez d'abord une mise à jour du cache."},
        )

    if any(u.get("score") is None for u in univers):
        univers = await asyncio.to_thread(_enrichir_scores, univers)

    if not macro_items and str(qcm.get("macro_mode") or "auto") == "auto":
        macro_items = await _obtenir_macro_fallback()

    resultat = await asyncio.to_thread(
        executer_allocation,
        univers,
        qcm,
        macro_items=macro_items,
        avec_robot=True,
    )
    return JSONResponse(content=json_safe(resultat))