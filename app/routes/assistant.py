# app/routes/assistant.py
import glob
import json
import os
import sqlite3
from typing import Any, Dict, List

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app.engine.allocator import executer_allocation

router = APIRouter()


def _charger_cache_global_sqlite() -> List[Dict[str, Any]]:
    """Lit automatiquement toutes les fiches titres stockées dans les bases SQLite du projet."""
    candidats_db = []
    for motif in ("*.db", "**/*.db"):
        candidats_db.extend(glob.glob(motif, recursive=True))

    lignes: List[Dict[str, Any]] = []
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
                    if not c[2] or "TEXT" in str(c[2]).upper() or "CHAR" in str(c[2]).upper() or "CLOB" in str(c[2]).upper()
                ]
                for col in cols_texte:
                    rows = cur.execute(f'SELECT "{col}" FROM "{tbl}" LIMIT 5000').fetchall()
                    trouve_dans_col = 0
                    for (brut,) in rows:
                        if not isinstance(brut, str) or not brut.startswith("{"):
                            continue
                        try:
                            obj = json.loads(brut)
                            if isinstance(obj, dict) and "ticker" in obj and "prix" in obj:
                                lignes.append(obj)
                                trouve_dans_col += 1
                        except json.JSONDecodeError:
                            continue
                    if trouve_dans_col > 0:
                        break
            con.close()
            if lignes:
                break
        except sqlite3.Error:
            continue
    return lignes


@router.post("/api/assistant/analyser")
async def analyser_allocation(request: Request):
    try:
        payload = await request.json()
    except Exception:
        payload = {}

    qcm = payload.get("qcm") or {}
    macro_items = payload.get("macro_items") or []
    lignes_client = payload.get("lignes") or []

    # 1. Charge l'univers complet depuis SQLite (tous indices confondus)
    univers = _charger_cache_global_sqlite()

    # 2. Complète avec les lignes actuellement chargées dans le tableau du navigateur
    if isinstance(lignes_client, list) and lignes_client:
        univers.extend(lignes_client)

    if not univers:
        return JSONResponse(
            status_code=400,
            content={"erreur": "Aucune donnée de marché disponible en cache. Chargez d'abord un indice."},
        )

    return executer_allocation(univers, qcm, macro_items)