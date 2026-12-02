"""Routes publiques pour les pages légales (LCEN, CGU, Confidentialité & Cookies)."""
import os
from pathlib import Path

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse
from fastapi.templating import Jinja2Templates

from app.api.auth_routes import get_current_user

router = APIRouter()

BASE_DIR = Path(__file__).resolve().parent.parent.parent
TEMPLATES_DIR = BASE_DIR / "app" / "templates"
templates = Jinja2Templates(directory=str(TEMPLATES_DIR))

# Coordonnées éditeur : personnalisables ici ou via variables d'environnement Cloud Run
EDITEUR_LEGAL = {
    "nom": os.environ.get("LEGAL_EDITEUR_NOM", "[Nom Prénom]").strip(),
    "adresse": os.environ.get("LEGAL_EDITEUR_ADRESSE", "[Adresse professionnelle / domiciliation]").strip(),
    "siret": os.environ.get("LEGAL_EDITEUR_SIRET", "[Numéro SIRET — en cours d'immatriculation si non renseigné]").strip(),
    "email": os.environ.get("LEGAL_EDITEUR_EMAIL", "[E-mail de contact]").strip(),
    "directeur": os.environ.get("LEGAL_DIRECTEUR_PUBLICATION", "[Nom Prénom — Directeur de la publication]").strip(),
    "date_maj": os.environ.get("LEGAL_DATE_MAJ", "Décembre 2026").strip(),
}


async def _render_legal(request: Request, template_name: str, active_page: str, titre_page: str):
    user = await get_current_user(request)
    return templates.TemplateResponse(
        request=request,
        name=template_name,
        context={
            "user": user,
            "editeur": EDITEUR_LEGAL,
            "active_page": active_page,
            "titre_page": titre_page,
        },
    )


@router.get("/mentions-legales", response_class=HTMLResponse)
async def mentions_legales(request: Request):
    return await _render_legal(
        request,
        "mentions_legales.html",
        active_page="mentions",
        titre_page="Mentions légales",
    )


@router.get("/cgu", response_class=HTMLResponse)
async def cgu_page(request: Request):
    return await _render_legal(
        request,
        "cgu.html",
        active_page="cgu",
        titre_page="Conditions Générales d'Utilisation & Avertissement Financier",
    )


@router.get("/confidentialite", response_class=HTMLResponse)
async def confidentialite_page(request: Request):
    return await _render_legal(
        request,
        "confidentialite.html",
        active_page="confidentialite",
        titre_page="Politique de Confidentialité RGPD & Cookies",
    )
