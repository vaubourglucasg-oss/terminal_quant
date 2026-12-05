"""Robot autonome de surf web et d'analyse lexicale d'articles financiers (sans Yahoo Finance)."""
from __future__ import annotations

import concurrent.futures
import html
import http.cookiejar
import json
import math
import re
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from html.parser import HTMLParser
from typing import Any, Dict, List, Optional, Tuple

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

# Domaines exclus du surf (Yahoo + réseaux sociaux / vidéos non textuels)
DOMAINES_EXCLUS = (
    "yahoo.com",
    "youtube.com",
    "youtu.be",
    "twitter.com",
    "x.com",
    "facebook.com",
    "instagram.com",
    "tiktok.com",
    "linkedin.com",
    "reddit.com",
)

# Dictionnaire financier pondéré (-3.0 à +3.0) — Anglais & Français
LEXIQUE_FINANCIER: Dict[str, float] = {
    # --- Fortement haussier (+2.2 à +3.0) ---
    "beat expectations": 2.8,
    "beats expectations": 2.8,
    "topped estimates": 2.6,
    "record revenue": 2.7,
    "record profit": 2.8,
    "record earnings": 2.8,
    "raise guidance": 2.8,
    "raises guidance": 2.8,
    "raised guidance": 2.8,
    "strong guidance": 2.5,
    "price target raised": 2.3,
    "upgrades to buy": 2.7,
    "upgraded to buy": 2.7,
    "strong buy": 2.6,
    "outperform": 2.0,
    "overweight": 1.9,
    "share buyback": 2.2,
    "stock buyback": 2.2,
    "dividend hike": 2.2,
    "dividend increase": 2.1,
    "breakthrough": 2.4,
    "fda approval": 2.9,
    "surpasse les attentes": 2.8,
    "chiffre d'affaires record": 2.7,
    "bénéfice record": 2.8,
    "relève ses objectifs": 2.8,
    "relève ses prévisions": 2.8,
    "recommandation à l'achat": 2.6,
    "rachat d'actions": 2.2,

    # --- Modérément haussier (+1.0 à +1.8) ---
    "upgrade": 1.8,
    "upgraded": 1.8,
    "surge": 1.7,
    "surges": 1.7,
    "rally": 1.5,
    "rallies": 1.5,
    "soar": 1.8,
    "soars": 1.8,
    "growth": 1.2,
    "profitable": 1.4,
    "profitability": 1.4,
    "margin expansion": 1.8,
    "expanding margins": 1.8,
    "free cash flow": 1.3,
    "partnership": 1.3,
    "contract win": 1.7,
    "wins contract": 1.7,
    "order book": 1.4,
    "backlog": 1.3,
    "bullish": 1.6,
    "undervalued": 1.7,
    "momentum": 1.2,
    "innovation": 1.1,
    "leader": 1.0,
    "croissance": 1.2,
    "rentabilité": 1.4,
    "hausse": 1.1,
    "rebond": 1.3,
    "partenariat": 1.3,
    "contrat majeur": 1.7,
    "carnet de commandes": 1.4,
    "résultats solides": 1.8,
    "sous-évalué": 1.7,

    # --- Modérément baissier (-1.0 à -1.8) ---
    "slowdown": -1.5,
    "headwinds": -1.4,
    "decline": -1.3,
    "declines": -1.3,
    "drop": -1.3,
    "drops": -1.3,
    "slump": -1.7,
    "weak demand": -1.7,
    "soft demand": -1.6,
    "margin pressure": -1.7,
    "compression": -1.4,
    "delay": -1.3,
    "delayed": -1.3,
    "uncertainty": -1.2,
    "volatile": -1.1,
    "bearish": -1.6,
    "underperform": -1.8,
    "underweight": -1.7,
    "overvalued": -1.5,
    "debt burden": -1.6,
    "ralentissement": -1.5,
    "repli": -1.2,
    "baisse": -1.1,
    "pression sur les marges": -1.7,
    "demande faible": -1.7,
    "retard": -1.3,
    "incertitude": -1.2,
    "surévalué": -1.5,

    # --- Fortement baissier (-2.2 à -3.0) ---
    "miss expectations": -2.8,
    "missed expectations": -2.8,
    "misses estimates": -2.7,
    "profit warning": -3.0,
    "cut guidance": -2.8,
    "cuts guidance": -2.8,
    "lowered guidance": -2.7,
    "weak guidance": -2.5,
    "downgrade": -2.3,
    "downgraded": -2.3,
    "plunge": -2.4,
    "plunges": -2.4,
    "plummets": -2.5,
    "crash": -2.6,
    "lawsuit": -2.2,
    "antitrust": -2.1,
    "sec investigation": -2.8,
    "investigation": -2.0,
    "fraud": -3.0,
    "accounting irregularities": -3.0,
    "bankruptcy": -3.0,
    "default": -2.8,
    "product recall": -2.4,
    "recall": -2.0,
    "layoffs": -1.9,
    "dividend cut": -2.6,
    "avertissement sur résultats": -3.0,
    "abaisse ses objectifs": -2.8,
    "abaisse ses prévisions": -2.8,
    "dégradation": -2.3,
    "chute": -2.2,
    "effondrement": -2.6,
    "procès": -2.2,
    "enquête": -2.1,
    "fraude": -3.0,
    "faillite": -3.0,
    "rappel de produits": -2.4,
    "plan social": -1.9,
}

NEGATIONS = {
    "not", "no", "never", "without", "neither", "nor", "hardly", "barely",
    "fail", "fails", "failed", "failing", "avoid", "avoids",
    "ne", "n", "pas", "aucun", "aucune", "sans", "jamais", "peu", "évite",
}

AMPLIFICATEURS = {
    "sharply": 1.4, "significantly": 1.35, "strongly": 1.35, "massive": 1.4,
    "massively": 1.4, "heavily": 1.3, "major": 1.25, "record": 1.3,
    "fortement": 1.4, "nettement": 1.35, "massivement": 1.4, "historique": 1.3,
}

EXPRESSIONS_TRIEES: List[Tuple[str, float, re.Pattern]] = [
    (
        expr,
        poids,
        re.compile(r"(?<![a-zA-ZÀ-ÿ0-9])" + re.escape(expr) + r"(?![a-zA-ZÀ-ÿ0-9])", re.IGNORECASE),
    )
    for expr, poids in sorted(LEXIQUE_FINANCIER.items(), key=lambda x: len(x[0]), reverse=True)
]


class _ExtracteurPageWeb(HTMLParser):
    """Parse une page HTML complète : récupère le titre, la meta description, le JSON-LD et les paragraphes."""

    BALISES_IGNOREES = {"script", "style", "noscript", "nav", "footer", "header", "aside", "form", "svg"}

    def __init__(self) -> None:
        super().__init__()
        self._pile_ignore: List[str] = []
        self._dans_blocs_texte = False
        self._dans_title = False
        self._dans_jsonld = False
        self._buf_texte: List[str] = []
        self._buf_title: List[str] = []
        self._buf_jsonld: List[str] = []

        self.titre_page: str = ""
        self.meta_desc: str = ""
        self.jsonld_bodies: List[str] = []
        self.paragraphes: List[str] = []

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        t = tag.lower()
        attr_dict = {k.lower(): (v or "") for k, v in attrs}

        if t == "meta":
            nom = attr_dict.get("name", "").lower()
            prop = attr_dict.get("property", "").lower()
            if nom == "description" or prop in ("og:description", "twitter:description"):
                contenu = attr_dict.get("content", "").strip()
                if len(contenu) > len(self.meta_desc):
                    self.meta_desc = contenu
            return

        if t == "script" and "ld+json" in attr_dict.get("type", "").lower():
            self._dans_jsonld = True
            self._buf_jsonld = []
            return

        if t in self.BALISES_IGNOREES:
            self._pile_ignore.append(t)
        elif t == "title" and not self._pile_ignore:
            self._dans_title = True
            self._buf_title = []
        elif t in ("p", "h1", "h2", "h3", "li") and not self._pile_ignore:
            self._dans_blocs_texte = True
            self._buf_texte = []

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "script" and self._dans_jsonld:
            self._dans_jsonld = False
            brut = "".join(self._buf_jsonld).strip()
            self._extraire_jsonld(brut)
            return

        if self._pile_ignore and self._pile_ignore[-1] == t:
            self._pile_ignore.pop()
        elif t == "title" and self._dans_title:
            self._dans_title = False
            self.titre_page = re.sub(r"\s+", " ", "".join(self._buf_title)).strip()
        elif t in ("p", "h1", "h2", "h3", "li") and self._dans_blocs_texte:
            txt = re.sub(r"\s+", " ", "".join(self._buf_texte)).strip()
            if len(txt) >= 50 and not _est_bruit_cookie(txt):
                self.paragraphes.append(txt)
            self._dans_blocs_texte = False
            self._buf_texte = []

    def handle_data(self, data: str) -> None:
        if self._dans_jsonld:
            self._buf_jsonld.append(data)
        elif self._dans_title:
            self._buf_title.append(data)
        elif self._dans_blocs_texte and not self._pile_ignore:
            self._buf_texte.append(data)

    def _extraire_jsonld(self, brut: str) -> None:
        if not brut:
            return
        try:
            obj = json.loads(brut)
        except Exception:
            return
        pile = [obj]
        while pile:
            cur = pile.pop()
            if isinstance(cur, dict):
                body = cur.get("articleBody")
                if isinstance(body, str) and len(body.strip()) > 80:
                    self.jsonld_bodies.append(re.sub(r"\s+", " ", body).strip())
                for v in cur.values():
                    if isinstance(v, (dict, list)):
                        pile.append(v)
            elif isinstance(cur, list):
                pile.extend(cur)


class _ParseurDuckDuckGoHTML(HTMLParser):
    """Extrait les liens et extraits organiques directement depuis la page HTML de DuckDuckGo."""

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
class HitLexical:
    expression: str
    score: float
    zone: str
    extrait: str


@dataclass
class ResultatArticle:
    titre: str
    url: str
    domaine: str
    source: str
    date: str
    mots_scannes: int
    scrape_complet: bool
    score_brut: float
    score_100: float
    verdict: str
    hits: List[HitLexical] = field(default_factory=list)


def _est_bruit_cookie(txt: str) -> bool:
    low = txt.lower()
    mots_bruit = (
        "cookie", "consent", "privacy policy", "politique de confidentialité",
        "accept all", "tout accepter", "subscribe to read", "abonnez-vous",
        "javascript is disabled", "enable javascript",
    )
    return any(b in low for b in mots_bruit) and len(txt) < 260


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


def _naviguer_vers_url(url: str, data_post: Optional[bytes] = None, timeout: float = 6.0) -> Tuple[str, str]:
    """Navigue sur le web avec gestion de cookies et suivi des redirections."""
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
            raw = resp.read(550_000)
            return url_finale, raw.decode("utf-8", errors="ignore")
    except Exception:
        return "", ""


def _rechercher_duckduckgo(requete: str, limite: int = 6) -> List[Dict[str, str]]:
    """Interroge le moteur de recherche web DuckDuckGo HTML."""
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
                "source": f"Web ({_extraire_domaine(r['url'])})",
                "date": "Récent",
            })
        if len(out) >= limite:
            break
    return out


def _rechercher_bing_news(requete: str, mkt: str = "en-US", limite: int = 5) -> List[Dict[str, str]]:
    """Interroge l'index d'actualités web Bing (URLs éditeurs directes)."""
    url_rss = (
        f"https://www.bing.com/news/search?q={urllib.parse.quote(requete)}"
        f"&mkt={mkt}&format=rss"
    )
    _, xml_brut = _naviguer_vers_url(url_rss, timeout=5.5)
    if not xml_brut:
        return []
    out = []
    try:
        root = ET.fromstring(xml_brut)
        for item in root.findall(".//item"):
            titre = (item.findtext("title") or "").strip()
            lien_brut = (item.findtext("link") or "").strip()
            url_reelle = _decoder_url_bing(lien_brut)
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


def _rechercher_google_news(requete: str, hl: str = "en-US", gl: str = "US", limite: int = 4) -> List[Dict[str, str]]:
    """Interroge Google Actualités pour compléter les titres récents."""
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
            if "yahoo" in source.lower():
                continue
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


def _collecter_liens_web(ticker: str, nom_entreprise: str = "", limite: int = 9) -> List[Dict[str, str]]:
    """Lance les recherches web en parallèle sur DuckDuckGo, Bing News et Google News."""
    cible = f'"{nom_entreprise}" ({ticker})' if nom_entreprise else f'"{ticker}"'
    taches = [
        lambda: _rechercher_duckduckgo(f"{cible} stock analysis news earnings", limite=5),
        lambda: _rechercher_duckduckgo(f"{cible} action bourse analyse résultats", limite=4),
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

    # Dédoublonnage par URL et par titre normalisé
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


def _extraire_texte_page(html_brut: str) -> Tuple[str, str]:
    """Retourne (titre_extrait, texte_integral_article)."""
    if not html_brut:
        return "", ""
    parser = _ExtracteurPageWeb()
    try:
        parser.feed(html_brut)
    except Exception:
        return "", ""

    morceaux: List[str] = []
    if parser.meta_desc:
        morceaux.append(parser.meta_desc)
    if parser.jsonld_bodies:
        morceaux.extend(parser.jsonld_bodies)

    vus = set(morceaux)
    for p in parser.paragraphes:
        if p not in vus:
            vus.add(p)
            morceaux.append(p)

    texte_complet = "\n".join(morceaux[:45])
    return parser.titre_page, texte_complet


def _analyser_segment(texte: str, zone: str, multiplicateur_zone: float) -> Tuple[float, List[HitLexical]]:
    """Scanne les mots et expressions d'un texte avec détection des négations et amplificateurs."""
    if not texte:
        return 0.0, []

    score_total = 0.0
    hits: List[HitLexical] = []
    spans_occupes: List[Tuple[int, int]] = []

    for expr, poids_base, regex in EXPRESSIONS_TRIEES:
        for m in regex.finditer(texte):
            debut, fin = m.span()
            if any(not (fin <= s0 or debut >= s1) for s0, s1 in spans_occupes):
                continue
            spans_occupes.append((debut, fin))

            avant = texte[max(0, debut - 45):debut].lower()
            mots_avant = re.findall(r"[a-zA-ZÀ-ÿ]+", avant)[-3:]

            coeff = multiplicateur_zone
            if any(w in NEGATIONS for w in mots_avant):
                coeff *= -0.8
            for w in mots_avant:
                if w in AMPLIFICATEURS:
                    coeff *= AMPLIFICATEURS[w]
                    break

            score_hit = round(poids_base * coeff, 2)
            score_total += score_hit

            ext_d = max(0, debut - 55)
            ext_f = min(len(texte), fin + 65)
            extrait = (
                ("…" if ext_d > 0 else "")
                + texte[ext_d:ext_f].strip()
                + ("…" if ext_f < len(texte) else "")
            )

            hits.append(HitLexical(
                expression=m.group(0),
                score=score_hit,
                zone=zone,
                extrait=extrait,
            ))

    return score_total, hits


def _score_vers_verdict(score_100: float) -> str:
    if score_100 >= 68:
        return "Forte conviction haussière"
    if score_100 >= 56:
        return "Plutôt haussier"
    if score_100 > 44:
        return "Neutre / Mitigé"
    if score_100 > 32:
        return "Plutôt baissier"
    return "Alerte baissière"


def scanner_article_unique(
    titre: str,
    url: str = "",
    resume: str = "",
    source: str = "Web",
    date: str = "",
) -> ResultatArticle:
    """Visite réellement l'URL sur le web, lit le contenu complet de la page et évalue ses mots."""
    url_finale = url
    corps_page = ""
    titre_page = ""
    scrape_ok = False

    if url and _url_autorisee(url):
        url_finale, html_page = _naviguer_vers_url(url, timeout=6.0)
        if html_page:
            titre_page, corps_page = _extraire_texte_page(html_page)
            if len(corps_page.split()) >= 55:
                scrape_ok = True

    titre_final = titre or titre_page or "Article web"
    texte_corps = corps_page if scrape_ok else resume

    s_titre, hits_titre = _analyser_segment(titre_final, zone="Titre", multiplicateur_zone=2.0)
    s_corps, hits_corps = _analyser_segment(texte_corps, zone="Article", multiplicateur_zone=1.0)

    tous_hits = hits_titre + hits_corps
    nb_mots = len(re.findall(r"\b\w+\b", f"{titre_final} {texte_corps}"))

    somme_brut = s_titre + s_corps
    score_100 = round(50.0 + 50.0 * math.tanh(somme_brut / 6.5), 1)
    dom = _extraire_domaine(url_finale or url)

    return ResultatArticle(
        titre=titre_final,
        url=url_finale or url,
        domaine=dom,
        source=source or dom,
        date=date,
        mots_scannes=nb_mots,
        scrape_complet=scrape_ok,
        score_brut=round(somme_brut, 2),
        score_100=score_100,
        verdict=_score_vers_verdict(score_100),
        hits=tous_hits,
    )


def analyser_actualites(ticker: str, nom_entreprise: str = "", max_articles: int = 8) -> Dict[str, Any]:
    """Point d'entrée principal : surfe sur le web pour un ticker et rend un avis argumenté."""
    t0 = time.time()
    tk = ticker.upper().strip()
    candidats = _collecter_liens_web(tk, nom_entreprise=nom_entreprise, limite=max_articles)

    if not candidats:
        return {
            "ticker": tk,
            "score": 50.0,
            "verdict": "Neutre / Aucune page trouvée",
            "nb_articles": 0,
            "nb_pages_completes": 0,
            "mots_total": 0,
            "synthese": f"Le robot n'a trouvé aucune page web exploitable pour {tk}.",
            "mots_cles_positifs": [],
            "mots_cles_negatifs": [],
            "articles": [],
            "duree_sec": round(time.time() - t0, 2),
        }

    # Surf parallèle sur toutes les pages trouvées
    resultats: List[ResultatArticle] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        futures = [
            pool.submit(
                scanner_article_unique,
                c["titre"],
                c["url"],
                c["resume"],
                c["source"],
                c["date"],
            )
            for c in candidats
        ]
        for fut in concurrent.futures.as_completed(futures):
            try:
                res = fut.result()
                if _url_autorisee(res.url):
                    resultats.append(res)
            except Exception:
                continue

    resultats.sort(key=lambda r: (r.scrape_complet, r.mots_scannes), reverse=True)

    poids_total = 0.0
    somme_ponderee = 0.0
    mots_total = 0
    compteur_pos: Dict[str, float] = {}
    compteur_neg: Dict[str, float] = {}

    for r in resultats:
        p = 1.6 if r.scrape_complet else 0.9
        somme_ponderee += r.score_100 * p
        poids_total += p
        mots_total += r.mots_scannes

        for h in r.hits:
            cle = h.expression.lower()
            if h.score > 0:
                compteur_pos[cle] = compteur_pos.get(cle, 0.0) + h.score
            elif h.score < 0:
                compteur_neg[cle] = compteur_neg.get(cle, 0.0) + abs(h.score)

    score_global = round(somme_ponderee / poids_total, 1) if poids_total else 50.0
    verdict_global = _score_vers_verdict(score_global)

    top_pos = [k for k, _ in sorted(compteur_pos.items(), key=lambda x: x[1], reverse=True)[:6]]
    top_neg = [k for k, _ in sorted(compteur_neg.items(), key=lambda x: x[1], reverse=True)[:6]]

    nb_scrapes = sum(1 for r in resultats if r.scrape_complet)
    synthese = (
        f"Avis {verdict_global.upper()} ({score_global}/100) établi après navigation sur {len(resultats)} pages web "
        f"({nb_scrapes} articles lus en entier, {mots_total} mots analysés)."
    )
    if top_pos:
        synthese += f" Catalyseurs repérés : {', '.join(top_pos[:4])}."
    if top_neg:
        synthese += f" Risques repérés : {', '.join(top_neg[:4])}."

    return {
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
                "mots_scannes": r.mots_scannes,
                "scrape_complet": r.scrape_complet,
                "score": r.score_100,
                "verdict": r.verdict,
                "hits": [
                    {
                        "expression": h.expression,
                        "score": h.score,
                        "zone": h.zone,
                        "extrait": h.extrait,
                    }
                    for h in r.hits[:6]
                ],
            }
            for r in resultats
        ],
        "duree_sec": round(time.time() - t0, 2),
    }


if __name__ == "__main__":
    import sys

    tk_arg = sys.argv[1] if len(sys.argv) > 1 else "AIR.PA"
    nom_arg = " ".join(sys.argv[2:]) if len(sys.argv) > 2 else ""
    rapport = analyser_actualites(tk_arg, nom_entreprise=nom_arg)

    print(f"\n=== SURF WEB : {rapport['ticker']} ({rapport['duree_sec']}s) ===")
    print(f"Note    : {rapport['score']}/100 -> {rapport['verdict']}")
    print(f"Synthèse: {rapport['synthese']}\n")
    for art in rapport["articles"]:
        etat = "PAGE COMPLÈTE" if art["scrape_complet"] else "EXTRAIT WEB"
        print(f"[{art['score']}/100 | {etat} | {art['mots_scannes']} mots] {art['domaine']} — {art['titre']}")
        print(f"   URL : {art['url']}")
        for h in art["hits"][:3]:
            print(f"   • ({h['score']:+.2f}) « {h['expression']} » -> {h['extrait']}")