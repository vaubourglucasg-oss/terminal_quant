"""Robot neuronal de surf web et d'analyse sémantique financière (FinBERT EN + CamemBERT FR)."""
from __future__ import annotations

import os

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

import concurrent.futures
import html
import http.cookiejar
import json
import math
import re
import threading
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from html.parser import HTMLParser
from typing import Any, Dict, List, Optional, Tuple

import torch
import trafilatura
from transformers import AutoModelForSequenceClassification, AutoTokenizer

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

DOMAINES_EXCLUS = (
    "consent.google.com",
    "consent.yahoo.com",
    "guce.yahoo.com",
    "facebook.com",
    "instagram.com",
    "tiktok.com",
    "linkedin.com",
    "reddit.com",
)

MODELE_EN = "ProsusAI/finbert"
MODELE_FR = "cmarkea/distilcamembert-base-sentiment"

_MODEL_LOCK = threading.Lock()
_PIPELINES: Dict[str, Tuple[Any, Any]] = {}
_CACHE_ANALYSES: Dict[str, Tuple[float, Dict[str, Any]]] = {}
CACHE_TTL_SEC = 2 * 3600  # 2 heures de cache mémoire par ticker

MOTS_OUTILS_FR = {
    "le", "la", "les", "des", "du", "un", "une", "dans", "pour", "sur",
    "avec", "par", "est", "sont", "qui", "que", "aux", "cette", "selon", "après",
}


def _obtenir_modele(langue: str) -> Tuple[Any, Any]:
    """Charge paresseusement le Transformer en mémoire (thread-safe, une seule fois par conteneur)."""
    cle = "fr" if langue == "fr" else "en"
    if cle in _PIPELINES:
        return _PIPELINES[cle]

    with _MODEL_LOCK:
        if cle in _PIPELINES:
            return _PIPELINES[cle]
        nom_hf = MODELE_FR if cle == "fr" else MODELE_EN
        tokenizer = AutoTokenizer.from_pretrained(nom_hf)
        model = AutoModelForSequenceClassification.from_pretrained(nom_hf)
        model.eval()
        _PIPELINES[cle] = (tokenizer, model)
        return tokenizer, model


def _detecter_langue(texte: str) -> str:
    """Détecte si un texte est majoritairement en français ou en anglais."""
    if not texte:
        return "en"
    if re.search(r"[éèêàùçîôûëïü]", texte.lower()):
        return "fr"
    mots = re.findall(r"\b[a-z]{2,6}\b", texte.lower())[:60]
    if not mots:
        return "en"
    nb_fr = sum(1 for m in mots if m in MOTS_OUTILS_FR)
    return "fr" if (nb_fr / len(mots)) >= 0.12 else "en"


def _probabilites_vers_polarite(probs: List[float], id2label: Dict[int, str]) -> Tuple[float, float]:
    """Convertit les probabilités de sortie du réseau neuronal en (polarité [-1..+1], confiance [0..1])."""
    labels = {i: str(lbl).lower() for i, lbl in id2label.items()}

    # Cas 1 : Modèle financier FinBERT (positive / negative / neutral)
    if any("pos" in v for v in labels.values()) and any("neg" in v for v in labels.values()):
        p_pos = sum(probs[i] for i, v in labels.items() if "pos" in v)
        p_neg = sum(probs[i] for i, v in labels.items() if "neg" in v)
        p_neu = sum(probs[i] for i, v in labels.items() if "neu" in v)
        polarite = p_pos - p_neg
        confiance = max(0.05, 1.0 - p_neu)
        return polarite, confiance

    # Cas 2 : Modèle CamemBERT 5 étoiles (1 star = très négatif .. 5 stars = très positif)
    poids_etoiles = {"1": -1.0, "2": -0.5, "3": 0.0, "4": 0.5, "5": 1.0}
    polarite = 0.0
    p_neutre = 0.0
    for i, v in labels.items():
        m = re.search(r"[1-5]", v)
        if m:
            chiffre = m.group(0)
            polarite += probs[i] * poids_etoiles[chiffre]
            if chiffre == "3":
                p_neutre = probs[i]
    confiance = max(0.05, 1.0 - p_neutre)
    return polarite, confiance


def _evaluer_phrases_neuronal(phrases: List[str], langue: str) -> List[Tuple[float, float]]:
    """Passe un lot de phrases dans le Transformer et retourne [(polarite, confiance), ...]."""
    if not phrases:
        return []
    tokenizer, model = _obtenir_modele(langue)
    enc = tokenizer(
        phrases,
        padding=True,
        truncation=True,
        max_length=320,
        return_tensors="pt",
    )
    with torch.no_grad():
        logits = model(**enc).logits
        probs_batch = torch.softmax(logits, dim=-1).tolist()

    id2label = getattr(model.config, "id2label", {})
    return [_probabilites_vers_polarite(p, id2label) for p in probs_batch]


# ---------------------------------------------------------------------------
# Parseurs HTML de secours & moteur de recherche web
# ---------------------------------------------------------------------------
class _ExtracteurSecoursHTML(HTMLParser):
    """Extracteur de secours si trafilatura ne récupère pas le texte d'une page."""

    BALISES_IGNOREES = {"script", "style", "noscript", "nav", "footer", "header", "aside", "form", "svg"}

    def __init__(self) -> None:
        super().__init__()
        self._pile_ignore: List[str] = []
        self._dans_texte = False
        self._dans_jsonld = False
        self._buf: List[str] = []
        self._buf_jsonld: List[str] = []
        self.paragraphes: List[str] = []

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        t = tag.lower()
        attr_dict = {k.lower(): (v or "") for k, v in attrs}
        if t == "script" and "ld+json" in attr_dict.get("type", "").lower():
            self._dans_jsonld = True
            self._buf_jsonld = []
            return
        if t in self.BALISES_IGNOREES:
            self._pile_ignore.append(t)
        elif t in ("p", "h1", "h2", "h3") and not self._pile_ignore:
            self._dans_texte = True
            self._buf = []

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "script" and self._dans_jsonld:
            self._dans_jsonld = False
            try:
                obj = json.loads("".join(self._buf_jsonld))
                pile = [obj]
                while pile:
                    cur = pile.pop()
                    if isinstance(cur, dict):
                        if isinstance(cur.get("articleBody"), str) and len(cur["articleBody"]) > 80:
                            self.paragraphes.insert(0, re.sub(r"\s+", " ", cur["articleBody"]).strip())
                        pile.extend(v for v in cur.values() if isinstance(v, (dict, list)))
                    elif isinstance(cur, list):
                        pile.extend(cur)
            except Exception:
                pass
            return

        if self._pile_ignore and self._pile_ignore[-1] == t:
            self._pile_ignore.pop()
        elif t in ("p", "h1", "h2", "h3") and self._dans_texte:
            txt = re.sub(r"\s+", " ", "".join(self._buf)).strip()
            if len(txt) >= 50:
                self.paragraphes.append(txt)
            self._dans_texte = False
            self._buf = []

    def handle_data(self, data: str) -> None:
        if self._dans_jsonld:
            self._buf_jsonld.append(data)
        elif self._dans_texte and not self._pile_ignore:
            self._buf.append(data)


class _ParseurDuckDuckGoHTML(HTMLParser):
    """Extrait les liens organiques depuis la page de résultats DuckDuckGo HTML."""

    def __init__(self) -> None:
        super().__init__()
        self.resultats: List[Dict[str, str]] = []
        self._dans_lien = False
        self._dans_snippet = False
        self._cur_href = ""
        self._cur_titre: List[str] = []
        self._cur_snippet: List[str] = []

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        t = tag.lower()
        attr_dict = {k.lower(): (v or "") for k, v in attrs}
        cls = attr_dict.get("class", "")
        if t == "a" and "result__a" in cls:
            self._dans_lien = True
            self._cur_href = attr_dict.get("href", "")
            self._cur_titre = []
        elif t in ("a", "div", "span") and "result__snippet" in cls:
            self._dans_snippet = True
            self._cur_snippet = []

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "a" and self._dans_lien:
            self._dans_lien = False
            url_reelle = _decoder_url_ddg(self._cur_href)
            titre = re.sub(r"\s+", " ", "".join(self._cur_titre)).strip()
            if url_reelle and titre:
                self.resultats.append({"titre": titre, "url": url_reelle, "resume": ""})
        elif self._dans_snippet and t in ("a", "div", "span"):
            self._dans_snippet = False
            snip = re.sub(r"\s+", " ", "".join(self._cur_snippet)).strip()
            if self.resultats and snip and not self.resultats[-1]["resume"]:
                self.resultats[-1]["resume"] = snip

    def handle_data(self, data: str) -> None:
        if self._dans_lien:
            self._cur_titre.append(data)
        elif self._dans_snippet:
            self._cur_snippet.append(data)


@dataclass
class PassageNeuronal:
    phrase: str
    score: float
    zone: str
    modele: str


@dataclass
class ResultatArticle:
    titre: str
    url: str
    domaine: str
    source: str
    date: str
    langue: str
    mots_scannes: int
    scrape_complet: bool
    score_100: float
    verdict: str
    passages: List[PassageNeuronal] = field(default_factory=list)


def _est_page_consentement(texte: str) -> bool:
    """Détecte les murs de consentement RGPD/cookies (Google, Yahoo, etc.)."""
    if not texte:
        return False
    low = texte.lower()
    marqueurs = (
        "before you continue to google",
        "avant d'accéder à google",
        "before you continue to yahoo",
        "avant de continuer sur yahoo",
        "measure audience engagement and site statistics",
        "we use cookies and data to",
        "nous utilisons des cookies et des données pour",
        "deliver and maintain google services",
        "fournir et assurer les services google",
    )
    return any(m in low for m in marqueurs)


def _url_autorisee(url: str) -> bool:
    if not url or not url.startswith("http"):
        return False
    domaine = urllib.parse.urlparse(url).netloc.lower()
    if not domaine:
        return False
    return not any(ex in domaine for ex in DOMAINES_EXCLUS)


def _extraire_domaine(url: str) -> str:
    dom = urllib.parse.urlparse(url).netloc.lower()
    return dom[4:] if dom.startswith("www.") else dom


def _decoder_url_ddg(href: str) -> str:
    if not href:
        return ""
    if href.startswith("//"):
        href = "https:" + href
    parsed = urllib.parse.urlparse(href)
    if "duckduckgo.com" in parsed.netloc:
        qs = urllib.parse.parse_qs(parsed.query)
        if "uddg" in qs and qs["uddg"]:
            return qs["uddg"][0]
    return href if href.startswith("http") else ""


def _decoder_url_bing(href: str) -> str:
    if not href:
        return ""
    parsed = urllib.parse.urlparse(href)
    if "bing.com" in parsed.netloc:
        qs = urllib.parse.parse_qs(parsed.query)
        if "url" in qs and qs["url"]:
            return qs["url"][0]
    return href


def _nettoyer_html(brut: str) -> str:
    sans_tags = re.sub(r"<[^>]+>", " ", brut or "")
    return re.sub(r"\s+", " ", html.unescape(sans_tags)).strip()


def _naviguer_vers_url(url: str, data_post: Optional[bytes] = None, timeout: float = 6.5) -> Tuple[str, str]:
    """Navigue sur le web avec gestion des cookies et redirections."""
    cj = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9,fr-FR,fr;q=0.8",
        "Cache-Control": "no-cache",
    }
    if data_post is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded"

    req = urllib.request.Request(url, data=data_post, headers=headers)
    try:
        with opener.open(req, timeout=timeout) as resp:
            url_finale = resp.geturl()
            if not _url_autorisee(url_finale):
                return url_finale, ""
            ctype = resp.headers.get("Content-Type", "").lower()
            if "text" not in ctype and "xml" not in ctype and "html" not in ctype:
                return url_finale, ""
            raw = resp.read(650_000)
            return url_finale, raw.decode("utf-8", errors="ignore")
    except Exception:
        return "", ""


def _rechercher_duckduckgo(requete: str, limite: int = 5) -> List[Dict[str, str]]:
    payload = urllib.parse.urlencode({"q": requete, "kl": "wt-wt"}).encode("utf-8")
    _, page = _naviguer_vers_url("https://html.duckduckgo.com/html/", data_post=payload, timeout=6.0)
    if not page:
        return []
    parser = _ParseurDuckDuckGoHTML()
    try:
        parser.feed(page)
    except Exception:
        return []

    out = []
    for r in parser.resultats:
        if _url_autorisee(r["url"]):
            out.append({
                "titre": r["titre"],
                "url": r["url"],
                "resume": r["resume"],
                "source": _extraire_domaine(r["url"]),
                "date": "Récent",
            })
        if len(out) >= limite:
            break
    return out


def _rechercher_bing_news(requete: str, mkt: str = "en-US", limite: int = 4) -> List[Dict[str, str]]:
    url_rss = f"https://www.bing.com/news/search?q={urllib.parse.quote(requete)}&mkt={mkt}&format=rss"
    _, xml_brut = _naviguer_vers_url(url_rss, timeout=5.5)
    if not xml_brut:
        return []
    out = []
    try:
        root = ET.fromstring(xml_brut)
        for item in root.findall(".//item"):
            titre = (item.findtext("title") or "").strip()
            url_reelle = _decoder_url_bing((item.findtext("link") or "").strip())
            if not _url_autorisee(url_reelle):
                continue
            desc = _nettoyer_html(item.findtext("description") or "")
            pub_date = (item.findtext("pubDate") or "")[:16]
            src = ""
            for child in item:
                if child.tag.endswith("Source") and child.text:
                    src = child.text.strip()
                    break
            out.append({
                "titre": titre,
                "url": url_reelle,
                "resume": desc,
                "source": src or _extraire_domaine(url_reelle),
                "date": pub_date,
            })
            if len(out) >= limite:
                break
    except ET.ParseError:
        pass
    return out


def _rechercher_google_news(requete: str, hl: str = "en-US", gl: str = "US", limite: int = 3) -> List[Dict[str, str]]:
    ceid = f"{gl}:{hl.split('-')[0]}"
    url_rss = (
        f"https://news.google.com/rss/search?q={urllib.parse.quote(requete)}"
        f"&hl={hl}&gl={gl}&ceid={ceid}"
    )
    _, xml_brut = _naviguer_vers_url(url_rss, timeout=5.5)
    if not xml_brut:
        return []
    out = []
    try:
        root = ET.fromstring(xml_brut)
        for item in root.findall(".//item")[:limite]:
            titre = (item.findtext("title") or "").strip()
            lien = (item.findtext("link") or "").strip()
            desc = _nettoyer_html(item.findtext("description") or "")
            pub_date = (item.findtext("pubDate") or "")[:16]
            src_el = item.find("source")
            source = (src_el.text if src_el is not None and src_el.text else "Google News").strip()
            out.append({
                "titre": titre,
                "url": lien,
                "resume": desc,
                "source": source,
                "date": pub_date,
            })
    except ET.ParseError:
        pass
    return out


def _collecter_liens_web(ticker: str, nom_entreprise: str = "", limite: int = 8) -> List[Dict[str, str]]:
    cible = f'"{nom_entreprise}" ({ticker})' if nom_entreprise else f'"{ticker}"'
    taches = [
        lambda: _rechercher_duckduckgo(f"{cible} stock analysis news earnings", limite=4),
        lambda: _rechercher_duckduckgo(f"{cible} action bourse analyse résultats", limite=3),
        lambda: _rechercher_bing_news(f"{ticker} {nom_entreprise} stock".strip(), mkt="en-US", limite=4),
        lambda: _rechercher_bing_news(f"{ticker} {nom_entreprise} bourse".strip(), mkt="fr-FR", limite=3),
        lambda: _rechercher_google_news(f"{cible} stock", hl="en-US", gl="US", limite=3),
    ]

    bruts: List[Dict[str, str]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        futures = [pool.submit(fn) for fn in taches]
        for fut in concurrent.futures.as_completed(futures):
            try:
                bruts.extend(fut.result())
            except Exception:
                continue

    uniques: List[Dict[str, str]] = []
    urls_vues = set()
    titres_vus = set()
    for art in bruts:
        u = art.get("url", "").split("#")[0].strip()
        t_cle = re.sub(r"\W+", "", art.get("titre", "").lower())[:55]
        if not u or u in urls_vues or (t_cle and t_cle in titres_vus):
            continue
        urls_vues.add(u)
        if t_cle:
            titres_vus.add(t_cle)
        uniques.append(art)
        if len(uniques) >= limite:
            break
    return uniques


def _extraire_corps_editorial(html_brut: str) -> str:
    """Isole le corps éditorial via Trafilatura avec filtrage des pages RGPD/cookies."""
    if not html_brut:
        return ""
    try:
        texte = trafilatura.extract(
            html_brut,
            include_comments=False,
            include_tables=False,
            favor_precision=True,
        )
        if texte and not _est_page_consentement(texte) and len(texte.split()) >= 50:
            return texte
    except Exception:
        pass

    parser = _ExtracteurSecoursHTML()
    try:
        parser.feed(html_brut)
        if parser.paragraphes:
            texte_secours = "\n".join(parser.paragraphes[:35])
            if not _est_page_consentement(texte_secours):
                return texte_secours
    except Exception:
        pass

    m_meta = re.search(
        r'<meta[^>]+(?:name=["\']description["\']|property=["\']og:description["\'])[^>]+content=["\']([^"\']+)["\']',
        html_brut,
        re.IGNORECASE,
    )
    if m_meta:
        texte_meta = _nettoyer_html(m_meta.group(1))
        if not _est_page_consentement(texte_meta):
            return texte_meta
    return ""


def _decouper_en_phrases(texte: str, max_phrases: int = 24) -> List[str]:
    """Découpe un article propre en phrases complètes exploitables par un Transformer."""
    if not texte or _est_page_consentement(texte):
        return []
    brutes = re.split(r"(?<=[.!?])\s+|\n+", texte)
    propres: List[str] = []
    vus = set()
    for p in brutes:
        p_clean = re.sub(r"\s+", " ", p).strip()
        if len(p_clean) < 35 or len(p_clean) > 650:
            continue
        low = p_clean.lower()
        if any(b in low for b in ("cookie", "privacy policy", "subscribe", "abonnez-vous", "all rights reserved")):
            continue
        if p_clean not in vus:
            vus.add(p_clean)
            propres.append(p_clean)
        if len(propres) >= max_phrases:
            break
    return propres


def _score_vers_verdict(score_100: float) -> str:
    if score_100 >= 66:
        return "Forte conviction haussière"
    if score_100 >= 55:
        return "Plutôt haussier"
    if score_100 > 45:
        return "Neutre / Mitigé"
    if score_100 > 34:
        return "Plutôt baissier"
    return "Alerte baissière"


def scanner_article_unique(
    titre: str,
    url: str = "",
    resume: str = "",
    source: str = "Web",
    date: str = "",
) -> ResultatArticle:
    """Visite l'URL sur le web, extrait le texte éditorial et le fait lire par le réseau de neurones."""
    url_finale = url
    corps = ""
    scrape_ok = False

    if url and _url_autorisee(url):
        url_finale, html_page = _naviguer_vers_url(url, timeout=6.5)
        if html_page:
            corps = _extraire_corps_editorial(html_page)
            if len(corps.split()) >= 50:
                scrape_ok = True

    texte_corps = corps if scrape_ok else resume
    texte_global = f"{titre}\n{texte_corps}".strip()
    langue = _detecter_langue(texte_global)
    nom_modele = "CamemBERT-FR" if langue == "fr" else "FinBERT-EN"

    phrases_corps = _decouper_en_phrases(texte_corps, max_phrases=22)
    segments = [titre] + phrases_corps if titre else phrases_corps

    nb_mots = len(re.findall(r"\b\w+\b", texte_global))
    dom = _extraire_domaine(url_finale or url)

    if not segments:
        return ResultatArticle(
            titre=titre or "Article web",
            url=url_finale or url,
            domaine=dom,
            source=source or dom,
            date=date,
            langue=langue,
            mots_scannes=nb_mots,
            scrape_complet=scrape_ok,
            score_100=50.0,
            verdict="Neutre / Mitigé",
            passages=[],
        )

    evaluations = _evaluer_phrases_neuronal(segments, langue=langue)

    somme_ponderee = 0.0
    poids_total = 0.0
    passages: List[PassageNeuronal] = []

    for idx, (seg, (polarite, confiance)) in enumerate(zip(segments, evaluations)):
        est_titre = (idx == 0 and bool(titre))
        poids = (2.5 if est_titre else 1.0) * (confiance ** 1.5)
        somme_ponderee += polarite * poids
        poids_total += poids

        if abs(polarite) >= 0.22:
            passages.append(PassageNeuronal(
                phrase=seg,
                score=round(polarite, 2),
                zone="Titre" if est_titre else "Corps",
                modele=nom_modele,
            ))

    polarite_moy = (somme_ponderee / poids_total) if poids_total > 0 else 0.0
    score_100 = round(50.0 + 50.0 * math.tanh(polarite_moy * 1.45), 1)
    passages.sort(key=lambda p: abs(p.score), reverse=True)

    return ResultatArticle(
        titre=titre or "Article web",
        url=url_finale or url,
        domaine=dom,
        source=source or dom,
        date=date,
        langue=langue,
        mots_scannes=nb_mots,
        scrape_complet=scrape_ok,
        score_100=score_100,
        verdict=_score_vers_verdict(score_100),
        passages=passages,
    )


def analyser_actualites(ticker: str, nom_entreprise: str = "", max_articles: int = 7) -> Dict[str, Any]:
    """Point d'entrée principal : surfe sur le web et analyse sémantiquement les articles via Transformer."""
    tk = ticker.upper().strip()
    now = time.time()
    if tk in _CACHE_ANALYSES and (now - _CACHE_ANALYSES[tk][0]) < CACHE_TTL_SEC:
        return _CACHE_ANALYSES[tk][1]

    t0 = time.time()
    candidats = _collecter_liens_web(tk, nom_entreprise=nom_entreprise, limite=max_articles)

    if not candidats:
        return {
            "ticker": tk,
            "score": 50.0,
            "verdict": "Neutre / Aucune page trouvée",
            "nb_articles": 0,
            "nb_pages_completes": 0,
            "mots_total": 0,
            "synthese": f"Aucune page web éditoriale exploitable trouvée pour {tk}.",
            "mots_cles_positifs": [],
            "mots_cles_negatifs": [],
            "articles": [],
            "duree_sec": round(time.time() - t0, 2),
        }

    # 1. Téléchargement et extraction propre en parallèle sur le web
    pages_extraites: List[Dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        future_map = {
            pool.submit(_naviguer_vers_url, c["url"], None, 6.5): c
            for c in candidats
            if _url_autorisee(c["url"])
        }
        for fut in concurrent.futures.as_completed(future_map):
            cand = future_map[fut]
            try:
                url_fin, html_brut = fut.result()
                url_eff = url_fin or cand["url"]
                if not _url_autorisee(url_eff):
                    continue
                corps = _extraire_corps_editorial(html_brut) if html_brut else ""
                scrape_ok = len(corps.split()) >= 50
                pages_extraites.append({
                    "titre": cand["titre"],
                    "url": url_eff,
                    "source": cand["source"],
                    "date": cand["date"],
                    "corps": corps if scrape_ok else cand["resume"],
                    "scrape_complet": scrape_ok,
                })
            except Exception:
                continue

    # 2. Inférence neuronale séquentielle (thread-safe sur CPU PyTorch)
    resultats: List[ResultatArticle] = []
    for p in pages_extraites:
        texte_global = f"{p['titre']}\n{p['corps']}".strip()
        langue = _detecter_langue(texte_global)
        nom_modele = "CamemBERT-FR" if langue == "fr" else "FinBERT-EN"
        phrases_corps = _decouper_en_phrases(p["corps"], max_phrases=22)
        segments = [p["titre"]] + phrases_corps if p["titre"] else phrases_corps
        nb_mots = len(re.findall(r"\b\w+\b", texte_global))
        dom = _extraire_domaine(p["url"])

        if not segments:
            continue

        evaluations = _evaluer_phrases_neuronal(segments, langue=langue)
        somme_p = 0.0
        poids_t = 0.0
        passages: List[PassageNeuronal] = []

        for idx, (seg, (polarite, confiance)) in enumerate(zip(segments, evaluations)):
            est_titre = (idx == 0 and bool(p["titre"]))
            w = (2.5 if est_titre else 1.0) * (confiance ** 1.5)
            somme_p += polarite * w
            poids_t += w
            if abs(polarite) >= 0.22:
                passages.append(PassageNeuronal(
                    phrase=seg,
                    score=round(polarite, 2),
                    zone="Titre" if est_titre else "Corps",
                    modele=nom_modele,
                ))

        pol_moy = (somme_p / poids_t) if poids_t > 0 else 0.0
        score_art = round(50.0 + 50.0 * math.tanh(pol_moy * 1.45), 1)
        passages.sort(key=lambda x: abs(x.score), reverse=True)

        resultats.append(ResultatArticle(
            titre=p["titre"],
            url=p["url"],
            domaine=dom,
            source=p["source"] or dom,
            date=p["date"],
            langue=langue,
            mots_scannes=nb_mots,
            scrape_complet=p["scrape_complet"],
            score_100=score_art,
            verdict=_score_vers_verdict(score_art),
            passages=passages,
        ))

    resultats.sort(key=lambda r: (r.scrape_complet, r.mots_scannes), reverse=True)

    poids_global = 0.0
    somme_globale = 0.0
    mots_total = 0
    arguments_pos: List[PassageNeuronal] = []
    arguments_neg: List[PassageNeuronal] = []

    for r in resultats:
        w = 1.6 if r.scrape_complet else 0.9
        somme_globale += r.score_100 * w
        poids_global += w
        mots_total += r.mots_scannes
        for psg in r.passages:
            if psg.score >= 0.30:
                arguments_pos.append(psg)
            elif psg.score <= -0.30:
                arguments_neg.append(psg)

    score_global = round(somme_globale / poids_global, 1) if poids_global else 50.0
    verdict_global = _score_vers_verdict(score_global)

    arguments_pos.sort(key=lambda x: x.score, reverse=True)
    arguments_neg.sort(key=lambda x: x.score)

    top_pos = [p.phrase for p in arguments_pos[:4]]
    top_neg = [p.phrase for p in arguments_neg[:4]]
    nb_scrapes = sum(1 for r in resultats if r.scrape_complet)

    synthese = (
        f"Avis neuronal {verdict_global.upper()} ({score_global}/100) après lecture sémantique de "
        f"{len(resultats)} articles web ({nb_scrapes} pages intégrales, {mots_total} mots évalués par FinBERT/CamemBERT)."
    )

    rapport = {
        "ticker": tk,
        "score": score_global,
        "verdict": verdict_global,
        "nb_articles": len(resultats),
        "nb_pages_completes": nb_scrapes,
        "mots_total": mots_total,
        "synthese": synthese,
        "mots_cles_positifs": top_pos,
        "mots_cles_negatifs": top_neg,
        "articles": [
            {
                "titre": r.titre,
                "url": r.url,
                "domaine": r.domaine,
                "source": r.source,
                "date": r.date,
                "langue": r.langue,
                "mots_scannes": r.mots_scannes,
                "scrape_complet": r.scrape_complet,
                "score": r.score_100,
                "verdict": r.verdict,
                "hits": [
                    {
                        "expression": h.modele,
                        "score": h.score,
                        "zone": h.zone,
                        "extrait": h.phrase,
                    }
                    for h in r.passages[:5]
                ],
            }
            for r in resultats
        ],
        "duree_sec": round(time.time() - t0, 2),
    }

    _CACHE_ANALYSES[tk] = (time.time(), rapport)
    return rapport


if __name__ == "__main__":
    import sys

    tk_arg = sys.argv[1] if len(sys.argv) > 1 else "AIR.PA"
    nom_arg = " ".join(sys.argv[2:]) if len(sys.argv) > 2 else ""
    res = analyser_actualites(tk_arg, nom_entreprise=nom_arg)

    print(f"\n=== LECTURE NEURONALE WEB : {res['ticker']} ({res['duree_sec']}s) ===")
    print(f"Note     : {res['score']}/100 -> {res['verdict']}")
    print(f"Synthèse : {res['synthese']}\n")
    for art in res["articles"]:
        mode = "ARTICLE COMPLET" if art["scrape_complet"] else "EXTRAIT WEB"
        print(f"[{art['score']}/100 | {mode} | {art['langue'].upper()} | {art['mots_scannes']} mots] {art['domaine']} — {art['titre']}")
        for h in art["hits"][:3]:
            print(f"   • ({h['score']:+.2f} | {h['expression']}) {h['extrait']}")