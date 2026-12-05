# app/routes/assistant.py
import glob
import json
import os
import sqlite3
from typing import Any, Dict, List, Tuple

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from app.engine.allocator import executer_allocation

router = APIRouter()

TICKERS_MACRO_TEMOINS = {"^TNX", "^VIX", "^GSPC", "CL=F", "BZ=F", "GC=F", "EURUSD=X"}


def _extraire_fiches_json(obj: Any) -> List[Dict[str, Any]]:
    """Extrait les fiches actions depuis un objet JSON unitaire ou un bloc d'indice."""
    fiches: List[Dict[str, Any]] = []
    if isinstance(obj, dict):
        if "ticker" in obj and "prix" in obj:
            fiches.append(obj)
        elif isinstance(obj.get("lignes"), list):
            indice_parent = obj.get("indice")
            for item in obj["lignes"]:
                if isinstance(item, dict) and "ticker" in item and "prix" in item:
                    fiche = dict(item)
                    if indice_parent and not fiche.get("indice"):
                        fiche["indice"] = indice_parent
                    fiches.append(fiche)
        elif isinstance(obj.get("donnees"), dict):
            for item in obj["donnees"].values():
                if isinstance(item, dict) and "ticker" in item and "prix" in item:
                    fiches.append(item)
    elif isinstance(obj, list):
        for item in obj:
            if isinstance(item, dict) and "ticker" in item and "prix" in item:
                fiches.append(item)
    return fiches


def _extraire_macro_json(obj: Any) -> List[Dict[str, Any]]:
    """Extrait la liste des indicateurs macroéconomiques si présente dans le cache."""
    if isinstance(obj, dict) and isinstance(obj.get("items"), list):
        items = obj["items"]
        if any(
            isinstance(it, dict) and str(it.get("ticker") or "").upper() in TICKERS_MACRO_TEMOINS
            for it in items
        ):
            return items
    return []


def _charger_cache_global_sqlite(charger_titres: bool = True) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Lit toutes les fiches titres et les données macro stockées dans les bases SQLite du projet."""
    candidats_db = []
    for motif in ("*.db", "**/*.db"):
        candidats_db.extend(glob.glob(motif, recursive=True))

    lignes: List[Dict[str, Any]] = []
    macro_cache: List[Dict[str, Any]] = []

    for chemin_db in sorted(set(candidats_db)):
        if not os.path.isfile(chemin_db):
            continue
        try:
            con = sqlite3.connect(chemin_db)
            cur = con.cursor()
            tables = [
                r[0]
                for r in cur.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                ).fetchall()
            ]
            for tbl in tables:
                cols_info = cur.execute(f'PRAGMA table_info("{tbl}")').fetchall()
                cols_texte = [
                    c[1] for c in cols_info
                    if not c[2] or any(t in str(c[2]).upper() for t in ("TEXT", "CHAR", "CLOB"))
                ]
                for col in cols_texte:
                    rows = cur.execute(f'SELECT "{col}" FROM "{tbl}" LIMIT 25000').fetchall()
                    trouve_dans_col = 0
                    for (brut,) in rows:
                        if not isinstance(brut, str):
                            continue
                        s = brut.strip()
                        if not (s.startswith("{") or s.startswith("[")):
                            continue
                        try:
                            obj = json.loads(s)
                        except json.JSONDecodeError:
                            continue

                        if charger_titres:
                            ajouts = _extraire_fiches_json(obj)
                            if ajouts:
                                lignes.extend(ajouts)
                                trouve_dans_col += len(ajouts)
                                continue

                        if not macro_cache:
                            m_items = _extraire_macro_json(obj)
                            if m_items:
                                macro_cache = m_items

                    if trouve_dans_col > 0:
                        break
            con.close()
            if (charger_titres and lignes) or (not charger_titres and macro_cache):
                break
        except sqlite3.Error:
            continue

    return lignes, macro_cache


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
        univers = list(lignes_client) if isinstance(lignes_client, list) else []
        if not univers:
            return JSONResponse(
                status_code=400,
                content={
                    "erreur": "Aucune donnée pour l'indice ouvert. Chargez un indice ou sélectionnez « Monde entier »."
                },
            )
        if not macro_items:
            _, macro_items = _charger_cache_global_sqlite(charger_titres=False)
    else:
        # Mode global : charge l'ensemble des indices présents dans le cache SQLite
        univers, macro_sqlite = _charger_cache_global_sqlite(charger_titres=True)
        if isinstance(lignes_client, list) and lignes_client:
            univers.extend(lignes_client)
        if not macro_items and macro_sqlite:
            macro_items = macro_sqlite

    if not univers:
        return JSONResponse(
            status_code=400,
            content={"erreur": "Aucune donnée de marché disponible en cache. Chargez d'abord un indice."},
        )

    return await run_in_threadpool(
        executer_allocation,
        univers,
        qcm,
        macro_items=macro_items,
        avec_robot=True,
    )