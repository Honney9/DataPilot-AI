"""Clerk sign-in, tested with a locally generated RSA key (no network)."""

import time

import jwt
import pytest

from app.core import clerk
from app.core.config import Settings
from tests.conftest import CLERK_ISSUER, CLERK_PK, CLERK_PROFILES, clerk_headers, clerk_token

API = "/api/v1"


def test_issuer_from_publishable_key():
    assert clerk.frontend_api_from_publishable_key(CLERK_PK) == CLERK_ISSUER
    with pytest.raises(clerk.ClerkError):
        clerk.frontend_api_from_publishable_key("pk_test_")


def test_clerk_provisions_user_and_workspace(client):
    h = clerk_headers("user_abc", "new.person@example.com", "New Person")
    me = client.get(f"{API}/auth/me", headers=h)
    assert me.status_code == 200, me.text
    body = me.json()
    assert body["user"]["email"] == "new.person@example.com" and len(body["workspaces"]) == 1
    # A second request maps to the same user (no duplicate).
    again = client.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {clerk_token('user_abc')}"}).json()
    assert again["user"]["id"] == body["user"]["id"]
    assert client.get(f"{API}/datasets", headers=h).status_code == 200
    assert client.get(f"{API}/system").json()["auth"]["provider"] == "clerk"


def test_email_already_used_by_another_clerk_account(client):
    client.get(f"{API}/auth/me", headers=clerk_headers("user_first", "shared@example.com"))
    r = client.get(f"{API}/auth/me", headers=clerk_headers("user_second", "shared@example.com"))
    assert r.status_code == 409


@pytest.mark.parametrize(
    "bad",
    [
        {"exp": int(time.time()) - 120},
        {"iss": "https://evil.example.com"},
        {"azp": "https://evil.example.com"},
        {"sts": "pending"},
    ],
)
def test_clerk_rejects_bad_tokens(client, bad):
    CLERK_PROFILES["user_abc"] = ("new.person@example.com", "New Person")
    r = client.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {clerk_token(**bad)}"})
    assert r.status_code == 401


def test_rejects_non_clerk_tokens(client):
    hs256 = jwt.encode({"sub": "anyone", "exp": int(time.time()) + 60}, "some-secret-at-least-32-bytes-long!!", algorithm="HS256")
    assert client.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {hs256}"}).status_code == 401
    assert client.get(f"{API}/auth/me", headers={"Authorization": "Bearer not-a-token"}).status_code == 401


def test_server_requires_clerk_keys():
    with pytest.raises(RuntimeError, match="CLERK_PUBLISHABLE_KEY and CLERK_SECRET_KEY"):
        Settings(CLERK_PUBLISHABLE_KEY="", CLERK_SECRET_KEY="").require_clerk()
