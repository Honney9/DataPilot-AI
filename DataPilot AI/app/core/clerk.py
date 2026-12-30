"""Clerk session-token verification and user lookup.

Clerk session tokens are short-lived RS256 JWTs. We verify them against the instance's
public keys (JWKS) and check expiry, issuer and authorized party (`azp`). Name and email
are not part of the default token, so they are fetched once from Clerk's Backend API
when a user is first seen.
"""

import base64
import logging
from functools import lru_cache

import httpx
import jwt

from app.core.config import settings

log = logging.getLogger(__name__)
CLERK_API = "https://api.clerk.com/v1"


class ClerkError(Exception):
    pass


def frontend_api_from_publishable_key(pk: str) -> str:
    """pk_test_<base64(host$)> -> https://host"""
    try:
        encoded = pk.split("_", 2)[2]
        encoded += "=" * (-len(encoded) % 4)
        host = base64.b64decode(encoded).decode().rstrip("$")
    except Exception as exc:  # malformed key
        raise ClerkError("CLERK_PUBLISHABLE_KEY is malformed") from exc
    if not host:
        raise ClerkError("CLERK_PUBLISHABLE_KEY is malformed")
    return f"https://{host}"


def issuer() -> str:
    return frontend_api_from_publishable_key(settings.CLERK_PUBLISHABLE_KEY or "")


@lru_cache
def _jwks_client() -> jwt.PyJWKClient:
    url = settings.CLERK_JWKS_URL or f"{issuer()}/.well-known/jwks.json"
    return jwt.PyJWKClient(url, cache_keys=True, lifespan=3600)


def verify_session_token(token: str) -> dict:
    """Return the verified claims of a Clerk session token, or raise ClerkError."""
    try:
        signing_key = _jwks_client().get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256"],
            issuer=issuer(),
            options={"require": ["exp", "iat", "sub", "iss"]},
            leeway=5,
        )
    except jwt.PyJWKClientError as exc:
        raise ClerkError("Could not load Clerk signing keys") from exc
    except jwt.PyJWTError as exc:
        raise ClerkError("Invalid or expired session") from exc

    allowed = settings.CLERK_AUTHORIZED_PARTIES or settings.CORS_ORIGINS
    azp = claims.get("azp")
    if azp and allowed and azp not in allowed:
        raise ClerkError("Session was issued for a different origin")
    if claims.get("sts") == "pending":
        raise ClerkError("Session is pending — finish signing in first")
    return claims


def fetch_user_profile(user_id: str) -> tuple[str, str]:
    """Return (email, display name) for a Clerk user via the Backend API."""
    if not settings.CLERK_SECRET_KEY:
        raise ClerkError("CLERK_SECRET_KEY is not configured on the server")
    try:
        r = httpx.get(
            f"{CLERK_API}/users/{user_id}",
            headers={"Authorization": f"Bearer {settings.CLERK_SECRET_KEY}"},
            timeout=10,
        )
    except httpx.HTTPError as exc:
        raise ClerkError("Could not reach Clerk") from exc
    if r.status_code != 200:
        log.warning("Clerk user lookup failed: %s", r.status_code)
        raise ClerkError("Could not load your Clerk profile")
    data = r.json()
    emails = data.get("email_addresses") or []
    primary = next((e for e in emails if e.get("id") == data.get("primary_email_address_id")), emails[0] if emails else None)
    email = (primary or {}).get("email_address") or f"{user_id}@users.clerk"
    name = " ".join(p for p in (data.get("first_name"), data.get("last_name")) if p) or data.get("username") or email.split("@")[0]
    return email.lower(), name
