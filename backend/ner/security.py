"""Zero-Trust Security, DB-Backed Sessions, RBAC, Per-User Scrypt, Rate Limiting & SBOM Utilities."""

from __future__ import annotations

import base64
import hashlib
import hmac
import importlib.metadata
import ipaddress
import json
import os
import secrets
import time
from collections import OrderedDict, deque
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from enum import StrEnum
from pathlib import Path
from threading import Lock
from typing import Any

import asyncpg
from fastapi import Header, HTTPException, Request

SCRYPT_MAXMEM = 256 * 1024 * 1024
PROD_SCRYPT_N = 131072
DEV_SCRYPT_N = 16384


class Role(StrEnum):
    ADMINISTRATOR = "Administrator"
    DISPATCHER = "Dispatcher"
    FIELD_ENGINEER = "Field Engineer"
    REVIEWER = "Reviewer"
    ANALYST = "Analyst"
    DRIVER = "Driver"
    VIEWER = "Viewer"


# Ephemeral high-entropy fallback secret strictly for non-production single-process test runs.
_EPHEMERAL_SECRET = secrets.token_bytes(32)


def is_production_env() -> bool:
    return os.getenv("NER_ENV", "").strip().lower() == "production"


def _validate_secret_strength(raw: str) -> bytes:
    encoded = raw.encode("utf-8")
    if len(encoded) < 32 or len(set(raw)) < 8 or raw.lower() in {"changeme", "secret", "default-secret"}:
        raise RuntimeError("NER_SESSION_SECRET must be at least 32 high-entropy characters in production")
    return encoded


def _session_secrets() -> list[bytes]:
    """Return active signing key first followed by optional previous rotation keys."""
    multi = os.getenv("NER_SESSION_SECRETS", "").strip()
    if multi:
        parts = [p.strip() for p in multi.split(",") if p.strip()]
        if parts:
            if is_production_env():
                return [_validate_secret_strength(parts[0]), *(p.encode("utf-8") for p in parts[1:])]
            return [p.encode("utf-8") for p in parts]

    configured = os.getenv("NER_SESSION_SECRET", "").strip()
    prev = os.getenv("NER_SESSION_PREVIOUS_SECRET", "").strip()
    if configured:
        primary = _validate_secret_strength(configured) if is_production_env() else configured.encode("utf-8")
        keys = [primary]
        if prev:
            keys.append(prev.encode("utf-8"))
        return keys
    if is_production_env():
        raise RuntimeError("NER_SESSION_SECRET must be set when NER_ENV=production")
    return [_EPHEMERAL_SECRET]


def _session_secret() -> bytes:
    return _session_secrets()[0]


def hash_password(password: str, salt: bytes | None = None, *, n: int | None = None) -> str:
    salt_bytes = salt if salt is not None else secrets.token_bytes(16)
    cost_n = n if n is not None else (PROD_SCRYPT_N if is_production_env() else int(os.getenv("NER_SCRYPT_N", str(DEV_SCRYPT_N))))
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt_bytes,
        n=cost_n,
        r=8,
        p=1,
        dklen=32,
        maxmem=SCRYPT_MAXMEM,
    )
    return f"scrypt${cost_n}$8$1${base64.b64encode(salt_bytes).decode()}${base64.b64encode(derived).decode()}"


def verify_password(password: str, encoded: str) -> bool:
    try:
        alg, n_s, r_s, p_s, b64_salt, b64_hash = encoded.split("$")
        if alg != "scrypt":
            return False
        salt_bytes = base64.b64decode(b64_salt)
        expected = base64.b64decode(b64_hash)
        derived = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt_bytes,
            n=int(n_s),
            r=int(r_s),
            p=int(p_s),
            dklen=len(expected),
            maxmem=SCRYPT_MAXMEM,
        )
        return hmac.compare_digest(derived, expected)
    except (ValueError, TypeError):
        return False


@dataclass(frozen=True, slots=True)
class AuthUser:
    username: str
    role: Role
    password_hash: str
    active: bool = True
    token_version: int = 1


def _build_user_directory() -> dict[str, AuthUser]:
    """Build hashed credential store with unique per-user cryptographic salts (fail-closed in production)."""
    raw_json = os.getenv("NER_AUTH_USERS_JSON", "").strip()
    prod = is_production_env()
    users: dict[str, AuthUser] = {}
    if raw_json:
        records = json.loads(raw_json)
        for item in records:
            role = Role(item["role"])
            uname = str(item["username"]).strip().lower()
            if item.get("password_hash"):
                pw_hash = str(item["password_hash"])
            else:
                pw = str(item["password"])
                if prod and len(pw) < 12:
                    raise RuntimeError(f"Configured password for '{uname}' violates production minimum length (12)")
                pw_hash = hash_password(pw)
            users[uname] = AuthUser(
                uname,
                role,
                pw_hash,
                active=bool(item.get("active", True)),
                token_version=max(1, int(item.get("token_version", 1))),
            )
        return users

    allow_defaults = (not prod) or (os.getenv("NER_ALLOW_DEV_DEFAULTS", "0").strip() == "1")
    role_specs: list[tuple[str, Role, str, str]] = [
        ("admin", Role.ADMINISTRATOR, "NER_ADMIN_PASSWORD", "ner-admin-local-only"),
        ("dispatcher", Role.DISPATCHER, "NER_DISPATCHER_PASSWORD", "ner-dispatcher-local"),
        ("reviewer", Role.REVIEWER, "NER_REVIEWER_PASSWORD", "ner-reviewer-local"),
        ("field", Role.FIELD_ENGINEER, "NER_FIELD_PASSWORD", "ner-field-local"),
        ("analyst", Role.ANALYST, "NER_ANALYST_PASSWORD", "ner-analyst-local"),
        ("driver", Role.DRIVER, "NER_DRIVER_PASSWORD", "ner-driver-local"),
        ("viewer", Role.VIEWER, "NER_VIEWER_PASSWORD", "ner-viewer-local"),
    ]
    for uname, role, env_key, fallback_pw in role_specs:
        configured_pw = os.getenv(env_key, "").strip()
        pw = configured_pw if configured_pw else (fallback_pw if allow_defaults else "")
        if not pw:
            continue
        if prod and configured_pw and len(pw) < 12 and os.getenv("NER_ALLOW_DEV_DEFAULTS", "0").strip() != "1":
            raise RuntimeError(f"{env_key} must be at least 12 characters in production")
        # Generate an independent CSPRNG 16-byte salt per credential rather than deriving from username.
        users[uname] = AuthUser(uname, role, hash_password(pw))
    return users


_USER_DIR: dict[str, AuthUser] | None = None
_REVOKED_LOCK = Lock()
_REVOKED_JTIS: dict[str, int] = {}


def reset_auth_cache() -> None:
    """Clear cached credential directory and in-memory revocation list (used by tests and rotation hooks)."""
    global _USER_DIR
    _USER_DIR = None
    with _REVOKED_LOCK:
        _REVOKED_JTIS.clear()


def user_directory() -> dict[str, AuthUser]:
    global _USER_DIR
    if _USER_DIR is None:
        _USER_DIR = _build_user_directory()
    return _USER_DIR


def authenticate_user(username: str, password: str) -> AuthUser | None:
    user = user_directory().get(username.strip().lower())
    if user is None or not user.active:
        return None
    if not verify_password(password, user.password_hash):
        return None
    return user


def issue_token(
    username: str,
    role: Role,
    ttl_seconds: int = 8 * 3600,
    *,
    token_version: int = 1,
) -> tuple[str, int]:
    now = int(time.time())
    exp = now + ttl_seconds
    jti = secrets.token_hex(16)
    payload = json.dumps(
        {
            "sub": username,
            "role": role.value,
            "iat": now,
            "exp": exp,
            "jti": jti,
            "ver": token_version,
        },
        separators=(",", ":"),
    ).encode("utf-8")
    b64_payload = base64.urlsafe_b64encode(payload).decode().rstrip("=")
    sig = hmac.new(_session_secret(), b64_payload.encode("ascii"), hashlib.sha256).digest()
    b64_sig = base64.urlsafe_b64encode(sig).decode().rstrip("=")
    return f"{b64_payload}.{b64_sig}", exp


def _decode_claims(token: str) -> dict[str, object] | None:
    if "." not in token:
        return None
    try:
        b64_payload, b64_sig = token.split(".", 1)
        provided_sig = base64.urlsafe_b64decode(b64_sig + "=" * (-len(b64_sig) % 4))
        matched = False
        for key in _session_secrets():
            expected_sig = hmac.new(key, b64_payload.encode("ascii"), hashlib.sha256).digest()
            if hmac.compare_digest(expected_sig, provided_sig):
                matched = True
                break
        if not matched:
            return None
        raw = base64.urlsafe_b64decode(b64_payload + "=" * (-len(b64_payload) % 4))
        claims = json.loads(raw.decode("utf-8"))
        if int(claims.get("exp", 0)) < int(time.time()):
            return None
        return claims if isinstance(claims, dict) else None
    except (ValueError, TypeError, KeyError, json.JSONDecodeError):
        return None


def extract_token_claims(token: str) -> dict[str, object] | None:
    return _decode_claims(token)


def revoke_token(token: str) -> bool:
    claims = _decode_claims(token)
    if claims is None:
        return False
    jti = str(claims.get("jti", ""))
    exp = int(claims.get("exp", 0))
    if not jti:
        return False
    now = int(time.time())
    with _REVOKED_LOCK:
        for k in [k for k, v in _REVOKED_JTIS.items() if v < now]:
            del _REVOKED_JTIS[k]
        _REVOKED_JTIS[jti] = exp
    return True


def verify_token(token: str) -> tuple[str, Role] | None:
    claims = _decode_claims(token)
    if claims is None:
        return None
    try:
        jti = str(claims.get("jti", ""))
        if jti:
            now = int(time.time())
            with _REVOKED_LOCK:
                if _REVOKED_JTIS.get(jti, 0) >= now:
                    return None
        return str(claims["sub"]), Role(str(claims["role"]))
    except (ValueError, TypeError, KeyError):
        return None


async def sync_configured_users_db(pool: asyncpg.Pool) -> None:
    """Seed env-configured users into public.users if absent without overwriting DB suspensions/rotations."""
    directory = user_directory()
    if not directory:
        return
    async with pool.acquire() as conn:
        has_table = await conn.fetchval("SELECT to_regclass('public.users') IS NOT NULL")
        if not has_table:
            return
        for user in directory.values():
            await conn.execute(
                """
                INSERT INTO public.users(username, role, password_hash, active, token_version)
                VALUES($1, $2, $3, $4, $5)
                ON CONFLICT(username) DO NOTHING
                """,
                user.username,
                user.role.value,
                user.password_hash,
                user.active,
                user.token_version,
            )


async def authenticate_user_db(conn: asyncpg.Connection, username: str, password: str) -> AuthUser | None:
    uname = username.strip().lower()
    has_table = await conn.fetchval("SELECT to_regclass('public.users') IS NOT NULL")
    if has_table:
        row = await conn.fetchrow(
            "SELECT username, role, password_hash, active, token_version FROM public.users WHERE username=$1",
            uname,
        )
        if row is not None:
            if not row["active"]:
                return None
            if not verify_password(password, row["password_hash"]):
                return None
            return AuthUser(
                username=row["username"],
                role=Role(row["role"]),
                password_hash=row["password_hash"],
                active=True,
                token_version=int(row["token_version"]),
            )

    env_user = authenticate_user(uname, password)
    if env_user is not None and has_table:
        await conn.execute(
            """
            INSERT INTO public.users(username, role, password_hash, active, token_version)
            VALUES($1, $2, $3, $4, $5)
            ON CONFLICT(username) DO NOTHING
            """,
            env_user.username,
            env_user.role.value,
            env_user.password_hash,
            env_user.active,
            env_user.token_version,
        )
    return env_user


async def persist_session_db(
    conn: asyncpg.Connection,
    token: str,
    *,
    ip_addr: str = "",
) -> None:
    claims = _decode_claims(token)
    if claims is None:
        return
    has_table = await conn.fetchval("SELECT to_regclass('public.user_sessions') IS NOT NULL")
    if not has_table:
        return
    await conn.execute(
        """
        INSERT INTO public.user_sessions(jti, username, role, token_version, issued_at, expires_at, ip_addr)
        VALUES($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT(jti) DO NOTHING
        """,
        str(claims["jti"]),
        str(claims["sub"]),
        str(claims["role"]),
        int(claims.get("ver", 1)),
        datetime.fromtimestamp(int(claims.get("iat", int(time.time()))), tz=UTC),
        datetime.fromtimestamp(int(claims["exp"]), tz=UTC),
        ip_addr,
    )


async def revoke_token_db(conn: asyncpg.Connection, token: str, reason: str = "logout") -> bool:
    claims = _decode_claims(token)
    if claims is None:
        return False
    revoke_token(token)
    jti = str(claims.get("jti", ""))
    has_table = await conn.fetchval("SELECT to_regclass('public.user_sessions') IS NOT NULL")
    if has_table and jti:
        await conn.execute(
            """
            UPDATE public.user_sessions
            SET revoked_at = COALESCE(revoked_at, now()), revoked_reason = COALESCE(revoked_reason, $2)
            WHERE jti = $1
            """,
            jti,
            reason,
        )
    return True


async def revoke_all_user_sessions_db(
    conn: asyncpg.Connection,
    username: str,
    *,
    reason: str = "admin_revoke",
    active: bool | None = None,
) -> int:
    uname = username.strip().lower()
    if active is None:
        await conn.execute(
            "UPDATE public.users SET token_version = token_version + 1, updated_at = now() WHERE username = $1",
            uname,
        )
    else:
        await conn.execute(
            """
            UPDATE public.users
            SET token_version = token_version + 1, active = $2, updated_at = now()
            WHERE username = $1
            """,
            uname,
            active,
        )
    res = await conn.execute(
        """
        UPDATE public.user_sessions
        SET revoked_at = now(), revoked_reason = $2
        WHERE username = $1 AND revoked_at IS NULL
        """,
        uname,
        reason,
    )
    return int(res.rsplit(" ", 1)[-1])


async def verify_token_db(pool: asyncpg.Pool, token: str) -> tuple[str, Role] | None:
    base = verify_token(token)
    if base is None:
        return None
    claims = _decode_claims(token)
    if claims is None:
        return None
    username, _ = base
    jti = str(claims.get("jti", ""))
    ver = int(claims.get("ver", 1))

    async with pool.acquire() as conn:
        has_sessions = await conn.fetchval("SELECT to_regclass('public.user_sessions') IS NOT NULL")
        if not has_sessions:
            return base
        row = await conn.fetchrow(
            """
            SELECT s.revoked_at, s.expires_at, s.role AS session_role,
                   u.active AS user_active, u.token_version AS user_token_version, u.role AS db_role
            FROM public.user_sessions s
            LEFT JOIN public.users u ON u.username = s.username
            WHERE s.jti = $1
            """,
            jti,
        )
        if row is None:
            return None
        if row["revoked_at"] is not None or row["expires_at"] <= datetime.now(UTC):
            return None
        if row["user_active"] is False:
            return None
        if row["user_token_version"] is not None and ver < int(row["user_token_version"]):
            return None
        effective_role = Role(str(row["db_role"] or row["session_role"]))
        return username, effective_role


def extract_session_token(
    authorization: str | None = None,
    x_session_token: str | None = None,
) -> str | None:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    if x_session_token and x_session_token.strip():
        return x_session_token.strip()
    return None


def resolve_actor(
    authorization: str | None = Header(default=None),
    x_reviewer_token: str | None = Header(default=None),
    reviewer_secret: str | None = None,
    x_session_token: str | None = Header(default=None),
) -> tuple[str, Role] | None:
    token = extract_session_token(authorization, x_session_token)
    if token:
        resolved = verify_token(token)
        if resolved is not None:
            return resolved
    if x_reviewer_token and reviewer_secret and hmac.compare_digest(x_reviewer_token, reviewer_secret):
        return ("legacy-reviewer", Role.REVIEWER)
    return None


def require_roles(
    allowed: Sequence[Role],
    authorization: str | None = None,
    x_reviewer_token: str | None = None,
    reviewer_secret: str | None = None,
    x_session_token: str | None = None,
) -> tuple[str, Role]:
    actor = resolve_actor(authorization, x_reviewer_token, reviewer_secret, x_session_token)
    if actor is None:
        raise HTTPException(status_code=401, detail="Authentication required (Bearer token or valid session credential)")
    _sub, role = actor
    if role not in allowed:
        raise HTTPException(status_code=403, detail=f"Role '{role.value}' lacks permission for this action")
    return actor


async def require_roles_db(
    pool: asyncpg.Pool,
    allowed: Sequence[Role],
    authorization: str | None = None,
    x_reviewer_token: str | None = None,
    reviewer_secret: str | None = None,
    x_session_token: str | None = None,
) -> tuple[str, Role]:
    token = extract_session_token(authorization, x_session_token)
    actor: tuple[str, Role] | None = None
    if token:
        actor = await verify_token_db(pool, token)
    if actor is None and x_reviewer_token and reviewer_secret and hmac.compare_digest(x_reviewer_token, reviewer_secret):
        actor = ("legacy-reviewer", Role.REVIEWER)
    if actor is None:
        raise HTTPException(status_code=401, detail="Authentication required or session expired/revoked")
    _sub, role = actor
    if role not in allowed:
        raise HTTPException(status_code=403, detail=f"Role '{role.value}' lacks permission for this action")
    return actor


class SlidingWindowLimiter:
    """Thread-safe bounded LRU sliding-window rate limiter preventing unbounded key growth."""

    def __init__(self, limit: int, window_sec: int = 60, max_keys: int = 10_000) -> None:
        self.limit = limit
        self.window_sec = window_sec
        self.max_keys = max(16, max_keys)
        self._lock = Lock()
        self._buckets: OrderedDict[str, deque[float]] = OrderedDict()

    def _evict_stale(self, cutoff: float) -> None:
        stale_keys = [k for k, dq in list(self._buckets.items()) if not dq or dq[-1] <= cutoff]
        for k in stale_keys:
            del self._buckets[k]
        while len(self._buckets) >= self.max_keys:
            self._buckets.popitem(last=False)

    def check(self, key: str, now: float | None = None) -> tuple[bool, int, int]:
        ts = time.monotonic() if now is None else now
        cutoff = ts - self.window_sec
        with self._lock:
            q = self._buckets.get(key)
            if q is None:
                if len(self._buckets) >= self.max_keys:
                    self._evict_stale(cutoff)
                q = deque()
                self._buckets[key] = q
            else:
                self._buckets.move_to_end(key)
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= self.limit:
                retry = max(1, int(self.window_sec - (ts - q[0])) + 1)
                return False, 0, retry
            q.append(ts)
            return True, self.limit - len(q), 0

    def active_keys(self) -> int:
        with self._lock:
            return len(self._buckets)


_RATE_LIMIT_TABLE_READY = False


async def check_rate_limit_distributed(
    pool: asyncpg.Pool | None,
    key: str,
    fallback: SlidingWindowLimiter,
) -> tuple[bool, int, int]:
    """Enforce shared rate limiting via PostgreSQL UNLOGGED atomic buckets across multi-worker deployments."""
    global _RATE_LIMIT_TABLE_READY
    if pool is None:
        return fallback.check(key)
    try:
        async with pool.acquire() as conn:
            if not _RATE_LIMIT_TABLE_READY:
                has_tbl = await conn.fetchval("SELECT to_regclass('public.rate_limit_buckets') IS NOT NULL")
                if not has_tbl:
                    return fallback.check(key)
                _RATE_LIMIT_TABLE_READY = True
            row = await conn.fetchrow(
                """
                INSERT INTO public.rate_limit_buckets (bucket_key, window_start, hit_count, expires_at)
                VALUES ($1, clock_timestamp(), 1, clock_timestamp() + make_interval(secs => $2))
                ON CONFLICT (bucket_key) DO UPDATE SET
                    window_start = CASE
                        WHEN public.rate_limit_buckets.expires_at <= clock_timestamp() THEN clock_timestamp()
                        ELSE public.rate_limit_buckets.window_start
                    END,
                    hit_count = CASE
                        WHEN public.rate_limit_buckets.expires_at <= clock_timestamp() THEN 1
                        ELSE LEAST(public.rate_limit_buckets.hit_count + 1, 2000000000)
                    END,
                    expires_at = CASE
                        WHEN public.rate_limit_buckets.expires_at <= clock_timestamp()
                            THEN clock_timestamp() + make_interval(secs => $2)
                        ELSE public.rate_limit_buckets.expires_at
                    END
                RETURNING hit_count,
                          GREATEST(1, CEIL(EXTRACT(EPOCH FROM (expires_at - clock_timestamp())))::int) AS retry_after
                """,
                key,
                int(fallback.window_sec),
            )
            if secrets.randbelow(100) == 0:
                await conn.execute("DELETE FROM public.rate_limit_buckets WHERE expires_at <= clock_timestamp()")
    except (asyncpg.PostgresError, OSError):
        # Preserve availability only if DB connection is unavailable while still enforcing local rate cap
        return fallback.check(key)
    hits = int(row["hit_count"])
    if hits > fallback.limit:
        return False, 0, int(row["retry_after"])
    return True, max(0, fallback.limit - hits), 0


def _trusted_proxy_networks() -> list[ipaddress._BaseNetwork]:
    raw = os.getenv("NER_TRUSTED_PROXIES", "127.0.0.1/32,::1/128").strip()
    nets: list[ipaddress._BaseNetwork] = []
    for item in raw.split(","):
        token = item.strip()
        if not token:
            continue
        try:
            nets.append(ipaddress.ip_network(token, strict=False))
        except ValueError:
            continue
    return nets


def _is_trusted_ip(ip_text: str, networks: list[ipaddress._BaseNetwork]) -> bool:
    try:
        addr = ipaddress.ip_address(ip_text.strip())
    except ValueError:
        return False
    return any(addr in net for net in networks)


def client_ip(request: Request) -> str:
    """Resolve client IP safely, trusting forwarding headers only from explicit trusted proxies."""
    peer = request.client.host if request.client else "unknown"
    if peer == "unknown":
        return peer
    trusted = _trusted_proxy_networks()
    if not trusted or not _is_trusted_ip(peer, trusted):
        return peer

    xff = request.headers.get("x-forwarded-for", "").strip()
    if xff:
        hops = [h.strip() for h in xff.split(",") if h.strip()]
        for hop in reversed(hops):
            if not _is_trusted_ip(hop, trusted):
                try:
                    ipaddress.ip_address(hop)
                    return hop
                except ValueError:
                    return peer
        if hops:
            return hops[0]

    x_real = request.headers.get("x-real-ip", "").strip()
    if x_real:
        try:
            ipaddress.ip_address(x_real)
            return x_real
        except ValueError:
            pass
    return peer


SECURITY_HEADERS: dict[str, str] = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(self)",
    "Content-Security-Policy": (
        "default-src 'self'; "
        "script-src 'self' 'wasm-unsafe-eval'; "
        "style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob:; "
        "worker-src 'self' blob:; "
        "connect-src 'self' ws: wss:; "
        "frame-ancestors 'none'; "
        "base-uri 'self'"
    ),
}

NO_STORE_HEADERS: dict[str, str] = {
    "Cache-Control": "no-store, max-age=0",
    "Pragma": "no-cache",
}


def generate_sbom(frontend_lock_path: Path | None = None) -> dict[str, Any]:
    """Generate a CycloneDX 1.5 JSON SBOM inventory from runtime Python distributions and npm lockfile."""
    py_components = sorted(
        [
            {
                "type": "library",
                "name": dist.metadata["Name"],
                "version": dist.version,
                "purl": f"pkg:pypi/{str(dist.metadata['Name']).lower()}@{dist.version}",
                "ecosystem": "pypi",
            }
            for dist in importlib.metadata.distributions()
            if dist.metadata.get("Name")
        ],
        key=lambda x: str(x["name"]).lower(),
    )
    js_components: list[dict[str, str]] = []
    if frontend_lock_path and frontend_lock_path.exists():
        lock = json.loads(frontend_lock_path.read_text(encoding="utf-8"))
        for pkg_path, info in lock.get("packages", {}).items():
            if not pkg_path or not isinstance(info, dict):
                continue
            name = pkg_path.split("node_modules/")[-1]
            ver = str(info.get("version", ""))
            if name and ver:
                js_components.append(
                    {
                        "type": "library",
                        "name": name,
                        "version": ver,
                        "purl": f"pkg:npm/{name}@{ver}",
                        "ecosystem": "npm",
                    }
                )
        js_components.sort(key=lambda x: x["name"].lower())

    return {
        "bomFormat": "CycloneDX",
        "specVersion": "1.5",
        "serialNumber": f"urn:uuid:{secrets.token_hex(4)}-{secrets.token_hex(2)}-4{secrets.token_hex(2)[1:]}-a{secrets.token_hex(2)[1:]}-{secrets.token_hex(6)}",
        "version": 1,
        "metadata": {
            "timestamp": datetime.now(UTC).isoformat(),
            "component": {"type": "application", "name": "RouteShield-NER", "version": "2.0.0"},
        },
        "python_count": len(py_components),
        "npm_count": len(js_components),
        "components": py_components + js_components,
    }
