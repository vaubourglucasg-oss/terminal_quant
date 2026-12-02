"""Gestion des utilisateurs : base SQLite séparée (users.db), hashage bcrypt, sessions signées.

Ce module fournit :
  - init_db()         : crée la table users si elle n'existe pas
  - creer_utilisateur : inscription
  - authentifier      : vérification identifiants
  - get_current_user  : dépendance FastAPI (extrait l'utilisateur de la session)
  - require_admin     : dépendance FastAPI (403 si pas admin)
"""
import json
import os
import shutil
import sqlite3
import threading
import time
from datetime import datetime, timezone

import bcrypt

racine = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA_DIR = os.environ.get("DATA_DIR", "").strip() or racine
os.makedirs(DATA_DIR, exist_ok=True)
EST_FUSE = DATA_DIR.startswith("/mnt/") or DATA_DIR.startswith("/gcs/")
_USERS_DB_EXPLICITE = os.environ.get("USERS_DB", "").strip()
PERSISTENT_DB_PATH = os.path.join(DATA_DIR, "users.db") if (EST_FUSE and not _USERS_DB_EXPLICITE) else None
DB_PATH = _USERS_DB_EXPLICITE or ("/tmp/users.db" if PERSISTENT_DB_PATH else os.path.join(DATA_DIR, "users.db"))

PLANS_VALIDES = ("free", "vip", "pro")
_verrou_gcs = threading.Lock()
_dernier_export_gcs_ts = 0.0
_dernier_import_gcs_mtime = 0.0


def _importer_depuis_gcs(forcer: bool = False):
    """Copie séquentiellement users.db depuis /mnt/data vers /tmp au démarrage sur GCS FUSE."""
    global _dernier_import_gcs_mtime
    if not PERSISTENT_DB_PATH:
        return
    with _verrou_gcs:
        try:
            if not os.path.exists(PERSISTENT_DB_PATH):
                return
            mtime = os.path.getmtime(PERSISTENT_DB_PATH)
            if not forcer and os.path.exists(DB_PATH) and mtime <= _dernier_import_gcs_mtime:
                return
            tmp_in = DB_PATH + ".incoming"
            shutil.copyfile(PERSISTENT_DB_PATH, tmp_in)
            conn_test = sqlite3.connect(tmp_in, timeout=10)
            ok = conn_test.execute("PRAGMA integrity_check").fetchone()[0]
            conn_test.close()
            if ok == "ok":
                os.replace(tmp_in, DB_PATH)
                _dernier_import_gcs_mtime = mtime
            elif os.path.exists(tmp_in):
                os.remove(tmp_in)
        except Exception as e:
            print(f"Info import users.db depuis GCS : {e}")


def _exporter_vers_gcs(forcer: bool = False):
    """Exporte un snapshot atomique de users.db vers Cloud Storage (/mnt/data) si GCS FUSE est actif."""
    global _dernier_export_gcs_ts, _dernier_import_gcs_mtime
    if not PERSISTENT_DB_PATH or not os.path.exists(DB_PATH):
        return
    with _verrou_gcs:
        now = time.time()
        if not forcer and (now - _dernier_export_gcs_ts) < 5.0:
            return
        snap_local = DB_PATH + ".snap"
        try:
            os.makedirs(os.path.dirname(PERSISTENT_DB_PATH), exist_ok=True)
            if os.path.exists(snap_local):
                os.remove(snap_local)
            src = sqlite3.connect(DB_PATH, timeout=20)
            dst = sqlite3.connect(snap_local, timeout=20)
            src.backup(dst)
            dst.close()
            src.close()

            tmp_gcs = PERSISTENT_DB_PATH + f".tmp_{os.getpid()}"
            shutil.copyfile(snap_local, tmp_gcs)
            os.replace(tmp_gcs, PERSISTENT_DB_PATH)
            _dernier_export_gcs_ts = time.time()
            _dernier_import_gcs_mtime = os.path.getmtime(PERSISTENT_DB_PATH)
        except Exception as e:
            print(f"Erreur export snapshot users.db vers {PERSISTENT_DB_PATH} : {e}")
        finally:
            if os.path.exists(snap_local):
                try:
                    os.remove(snap_local)
                except Exception:
                    pass


def hacher_mot_de_passe(mot_de_passe: str) -> str:
    """Hache un mot de passe avec bcrypt (12 rounds)."""
    pwd_bytes = mot_de_passe.encode("utf-8")[:72]
    sel = bcrypt.gensalt(rounds=12)
    return bcrypt.hashpw(pwd_bytes, sel).decode("utf-8")


def verifier_mot_de_passe(mot_de_passe: str, hache: str) -> bool:
    """Vérifie si le mot de passe correspond au hash bcrypt."""
    try:
        pwd_bytes = mot_de_passe.encode("utf-8")[:72]
        return bcrypt.checkpw(pwd_bytes, hache.encode("utf-8"))
    except Exception:
        return False

_verrou = threading.Lock()

_DDL = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    is_admin INTEGER NOT NULL DEFAULT 0,
    plan TEXT NOT NULL DEFAULT 'free',
    cree_le TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_preferences (
    user_id INTEGER PRIMARY KEY,
    preferences_json TEXT NOT NULL,
    mis_a_jour_le TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_favorites (
    user_id INTEGER NOT NULL,
    ticker TEXT NOT NULL,
    ajoute_le TEXT NOT NULL,
    PRIMARY KEY (user_id, ticker),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
"""


def _normaliser_user_dict(row) -> dict | None:
    if not row:
        return None
    d = dict(row)
    est_admin = bool(d.get("is_admin")) or d.get("role") == "admin"
    plan = d.get("plan") if d.get("plan") in PLANS_VALIDES else "free"
    d["is_admin"] = est_admin
    d["role"] = "admin" if est_admin else "user"
    d["plan"] = plan
    return d


def a_acces_pro(user: dict | None) -> bool:
    """Retourne True si l'utilisateur est admin ou dispose d'un statut VIP/Pro.
    # TODO: activer le paywall lors du passage en mode payant
    """
    if not user:
        return False
    if bool(user.get("is_admin")) or user.get("role") == "admin":
        return True
    return user.get("plan") in ("vip", "pro")


def _conn():
    dossier = os.path.dirname(DB_PATH)
    if dossier:
        os.makedirs(dossier, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=DELETE")
    conn.execute("PRAGMA busy_timeout=5000")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def admin_email_configure() -> str:
    """Récupère dynamiquement l'adresse admin configurée dans l'environnement."""
    return os.environ.get("ADMIN_EMAIL", "").strip().lower()


def init_db():
    """Initialise la base au démarrage de l'application et applique les migrations nécessaires."""
    _importer_depuis_gcs(forcer=True)
    with _verrou:
        conn = _conn()
        try:
            conn.executescript(_DDL)
            cols = [r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()]
            if "plan" not in cols:
                conn.execute("ALTER TABLE users ADD COLUMN plan TEXT NOT NULL DEFAULT 'free'")
            if "is_admin" not in cols:
                conn.execute("ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0")
            conn.execute("UPDATE users SET is_admin = 1 WHERE role = 'admin' AND COALESCE(is_admin, 0) = 0")
            conn.execute("UPDATE users SET role = 'admin' WHERE is_admin = 1 AND role != 'admin'")
            conn.execute("UPDATE users SET plan = 'free' WHERE plan IS NULL OR plan NOT IN ('free', 'vip', 'pro')")
            conn.commit()
        finally:
            conn.close()


def creer_ou_mettre_a_jour_admin(email: str, mot_de_passe: str) -> dict:
    """Crée ou met à jour le compte administrateur avec le mot de passe fourni."""
    email = email.strip().lower()
    hache = hacher_mot_de_passe(mot_de_passe)
    maintenant = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    with _verrou:
        conn = _conn()
        try:
            existant = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
            if existant:
                conn.execute("UPDATE users SET password_hash = ?, role = 'admin', is_admin = 1 WHERE email = ?", (hache, email))
            else:
                conn.execute("INSERT INTO users (email, password_hash, role, is_admin, plan, cree_le) VALUES (?, ?, 'admin', 1, 'free', ?)",
                             (email, hache, maintenant))
            conn.commit()
            row = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
            res = _normaliser_user_dict(row)
        finally:
            conn.close()
    _exporter_vers_gcs(forcer=True)
    return res


def creer_utilisateur(email: str, mot_de_passe: str) -> dict | None:
    """Crée un utilisateur. Retourne le dict utilisateur ou None si l'email existe déjà.
    Le premier utilisateur inscrit ou l'adresse ADMIN_EMAIL obtient automatiquement le rôle admin.
    """
    email = email.strip().lower()
    hache = hacher_mot_de_passe(mot_de_passe)
    admin_cible = admin_email_configure()
    maintenant = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    res = None
    with _verrou:
        conn = _conn()
        try:
            nb_existants = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
            est_admin = 1 if (nb_existants == 0 or (admin_cible and email == admin_cible)) else 0
            role = "admin" if est_admin else "user"
            conn.execute("INSERT INTO users (email, password_hash, role, is_admin, plan, cree_le) VALUES (?, ?, ?, ?, 'free', ?)",
                         (email, hache, role, est_admin, maintenant))
            conn.commit()
            row = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
            res = _normaliser_user_dict(row)
        except sqlite3.IntegrityError:
            return None
        finally:
            conn.close()
    _exporter_vers_gcs(forcer=True)
    return res


def authentifier(email: str, mot_de_passe: str) -> dict | None:
    """Vérifie les identifiants. Retourne le dict utilisateur ou None."""
    email = email.strip().lower()
    admin_cible = admin_email_configure()
    mis_a_jour = False
    res = None
    with _verrou:
        conn = _conn()
        try:
            row = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
            if row and verifier_mot_de_passe(mot_de_passe, row["password_hash"]):
                nb_total = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
                est_admin = bool(row["is_admin"]) or row["role"] == "admin"
                if not est_admin and (nb_total == 1 or (admin_cible and email == admin_cible)):
                    conn.execute("UPDATE users SET role = 'admin', is_admin = 1 WHERE id = ?", (row["id"],))
                    conn.commit()
                    row = conn.execute("SELECT * FROM users WHERE id = ?", (row["id"],)).fetchone()
                    mis_a_jour = True
                res = _normaliser_user_dict(row)
        finally:
            conn.close()
    if mis_a_jour:
        _exporter_vers_gcs(forcer=True)
    return res


def lister_utilisateurs() -> list[dict]:
    """Liste tous les utilisateurs (sans le hash), avec leur statut admin et leur plan."""
    with _verrou:
        conn = _conn()
        try:
            rows = conn.execute(
                "SELECT id, email, role, is_admin, plan, cree_le FROM users ORDER BY id"
            ).fetchall()
        finally:
            conn.close()
    return [_normaliser_user_dict(r) for r in rows]


def modifier_statut_utilisateur(user_id: int, plan: str | None = None, is_admin: bool | None = None) -> dict | None:
    """Met à jour le plan ('free', 'vip', 'pro') et/ou les droits admin d'un utilisateur et persiste sur GCS."""
    if plan is not None and plan not in PLANS_VALIDES:
        raise ValueError(f"Plan invalide : {plan}")

    clauses = []
    params = []
    if plan is not None:
        clauses.append("plan = ?")
        params.append(plan)
    if is_admin is not None:
        admin_int = 1 if bool(is_admin) else 0
        clauses.append("is_admin = ?")
        params.append(admin_int)
        clauses.append("role = ?")
        params.append("admin" if admin_int else "user")

    if not clauses:
        return get_user_by_id(user_id)

    res = None
    with _verrou:
        conn = _conn()
        try:
            cur = conn.execute(
                f"UPDATE users SET {', '.join(clauses)} WHERE id = ?",
                [*params, user_id],
            )
            if cur.rowcount == 0:
                return None
            conn.commit()
            row = conn.execute(
                "SELECT id, email, role, is_admin, plan, cree_le FROM users WHERE id = ?",
                (user_id,),
            ).fetchone()
            res = _normaliser_user_dict(row)
        finally:
            conn.close()

    _exporter_vers_gcs(forcer=True)
    return res


def get_user_by_id(user_id: int) -> dict | None:
    """Récupère un utilisateur par son ID."""
    with _verrou:
        conn = _conn()
        try:
            row = conn.execute(
                "SELECT id, email, role, is_admin, plan, cree_le FROM users WHERE id = ?",
                (user_id,),
            ).fetchone()
        finally:
            conn.close()
    return _normaliser_user_dict(row)


# ---------------------------------------------------------------------------
# Préférences et Watchlist (Favoris) liés au compte utilisateur
# ---------------------------------------------------------------------------
def obtenir_preferences(user_id: int) -> dict:
    """Récupère les préférences de l'utilisateur ou un dictionnaire vide si aucune."""
    with _verrou:
        conn = _conn()
        try:
            row = conn.execute("SELECT preferences_json FROM user_preferences WHERE user_id = ?", (user_id,)).fetchone()
            if row and row["preferences_json"]:
                return json.loads(row["preferences_json"])
        except Exception:
            pass
        finally:
            conn.close()
    return {}


def sauvegarder_preferences(user_id: int, prefs: dict) -> dict:
    """Enregistre ou met à jour les préférences de l'utilisateur."""
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    texte = json.dumps(prefs)
    with _verrou:
        conn = _conn()
        try:
            conn.execute("""
                INSERT INTO user_preferences (user_id, preferences_json, mis_a_jour_le)
                VALUES (?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    preferences_json = excluded.preferences_json,
                    mis_a_jour_le = excluded.mis_a_jour_le
            """, (user_id, texte, now_iso))
            conn.commit()
        finally:
            conn.close()
    _exporter_vers_gcs(forcer=False)
    return prefs


def obtenir_favoris(user_id: int) -> list[str]:
    """Liste les tickers favoris de l'utilisateur."""
    with _verrou:
        conn = _conn()
        try:
            rows = conn.execute("SELECT ticker FROM user_favorites WHERE user_id = ? ORDER BY rowid ASC",
                                (user_id,)).fetchall()
            return [r["ticker"] for r in rows]
        finally:
            conn.close()


def ajouter_favori(user_id: int, ticker: str) -> bool:
    """Ajoute un ticker aux favoris de l'utilisateur."""
    tk = ticker.strip().upper()
    if not tk:
        return False
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    with _verrou:
        conn = _conn()
        try:
            conn.execute("""
                INSERT OR IGNORE INTO user_favorites (user_id, ticker, ajoute_le)
                VALUES (?, ?, ?)
            """, (user_id, tk, now_iso))
            conn.commit()
        finally:
            conn.close()
    _exporter_vers_gcs(forcer=False)
    return True


def supprimer_favori(user_id: int, ticker: str) -> bool:
    """Retire un ticker des favoris de l'utilisateur."""
    tk = ticker.strip().upper()
    if not tk:
        return False
    with _verrou:
        conn = _conn()
        try:
            conn.execute("DELETE FROM user_favorites WHERE user_id = ? AND ticker = ?", (user_id, tk))
            conn.commit()
        finally:
            conn.close()
    _exporter_vers_gcs(forcer=False)
    return True


def definir_favoris(user_id: int, tickers: list[str]) -> list[str]:
    """Remplace complètement la liste des favoris de l'utilisateur."""
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    propres = list(dict.fromkeys([t.strip().upper() for t in tickers if t and t.strip()]))
    with _verrou:
        conn = _conn()
        try:
            conn.execute("DELETE FROM user_favorites WHERE user_id = ?", (user_id,))
            for tk in propres:
                conn.execute("INSERT INTO user_favorites (user_id, ticker, ajoute_le) VALUES (?, ?, ?)",
                             (user_id, tk, now_iso))
            conn.commit()
        finally:
            conn.close()
    _exporter_vers_gcs(forcer=False)
    return propres

