import base64
import os
import sys
import tempfile
import time
from pathlib import Path
from types import SimpleNamespace

import jwt
import numpy as np
import pandas as pd
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

# Isolated DB/storage, no LLM and a fake Clerk instance — must be set before the app is imported.
_TMP = Path(tempfile.mkdtemp(prefix="datapilot-test-"))
CLERK_HOST = "example-app-12.clerk.accounts.dev"
CLERK_ISSUER = f"https://{CLERK_HOST}"
CLERK_PK = "pk_test_" + base64.b64encode(f"{CLERK_HOST}$".encode()).decode().rstrip("=")
os.environ["DATABASE_URL"] = f"sqlite:///{(_TMP / 'test.db').as_posix()}"
os.environ["STORAGE_DIR"] = str(_TMP / "storage")
os.environ["LLM_PROVIDER"] = "none"
os.environ["CLERK_PUBLISHABLE_KEY"] = CLERK_PK
os.environ["CLERK_SECRET_KEY"] = "sk_test_dummy"
# Never touch the real Supabase project configured in .env.
for _var in ("SUPABASE_URL", "SUPABASE_SECRET_KEY"):
    os.environ[_var] = ""
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient  # noqa: E402

from app.core import clerk  # noqa: E402
from app.main import app  # noqa: E402

_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
# Clerk user id -> (email, name), as the Clerk Backend API would return it.
CLERK_PROFILES: dict[str, tuple[str, str]] = {}


def clerk_token(sub: str = "user_abc", **overrides) -> str:
    """A Clerk-style RS256 session token signed with the local test key."""
    now = int(time.time())
    claims = {"sub": sub, "iss": CLERK_ISSUER, "iat": now, "nbf": now, "exp": now + 3600,
              "azp": "http://localhost:5173", "sid": "sess_1", "v": 2}
    claims.update(overrides)
    return jwt.encode(claims, _KEY, algorithm="RS256", headers={"kid": "test"})


def clerk_headers(sub: str, email: str, name: str = "Test User") -> dict:
    CLERK_PROFILES[sub] = (email, name)
    return {"Authorization": f"Bearer {clerk_token(sub)}"}


@pytest.fixture(autouse=True)
def fake_clerk(monkeypatch):
    """Verify tokens with the local key and serve profiles from CLERK_PROFILES (no network)."""
    monkeypatch.setattr(clerk, "_jwks_client", lambda: SimpleNamespace(get_signing_key_from_jwt=lambda _t: SimpleNamespace(key=_KEY.public_key())))
    monkeypatch.setattr(clerk, "fetch_user_profile", lambda uid: CLERK_PROFILES[uid])


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="session")
def auth(client):
    return clerk_headers("user_owner", "owner@example.com")


@pytest.fixture(scope="session")
def other_auth(client):
    return clerk_headers("user_stranger", "stranger@example.com")


@pytest.fixture(scope="session")
def sales_df() -> pd.DataFrame:
    """Two years of daily sales with weekly seasonality, upward trend and regional effects."""
    rng = np.random.default_rng(0)
    dates = pd.date_range("2023-01-01", "2024-12-31", freq="D")
    rows = []
    for d in dates:
        for region, mult in (("North", 1.3), ("South", 0.8), ("West", 1.0)):
            units = max(0, int(rng.normal(20 + (d - dates[0]).days * 0.02, 4) * mult * (1.2 if d.day_of_week >= 5 else 1)))
            price = round(float(rng.uniform(9, 11)), 2)
            rows.append({"Order Date": d.date().isoformat(), "Region": region, "Channel": rng.choice(["Online", "Store"]),
                         "Units": units, "Unit Price": price, "Revenue": round(units * price, 2)})
    df = pd.DataFrame(rows)
    df.loc[5:20, "Channel"] = None
    return pd.concat([df, df.iloc[:3]])  # a few duplicates


@pytest.fixture(scope="session")
def churn_df() -> pd.DataFrame:
    rng = np.random.default_rng(1)
    n = 600
    tenure = rng.integers(1, 72, n)
    charges = rng.uniform(20, 120, n).round(2)
    contract = rng.choice(["Monthly", "Annual", "Two-year"], n, p=[0.5, 0.3, 0.2])
    logit = -1.5 + 0.03 * charges - 0.05 * tenure + np.where(contract == "Monthly", 1.5, -0.5)
    churned = np.where(rng.random(n) < 1 / (1 + np.exp(-logit)), "Yes", "No")
    return pd.DataFrame({"customer_id": [f"C{i:05d}" for i in range(n)], "tenure_months": tenure,
                         "monthly_charges": charges, "contract": contract, "churned": churned})


def to_csv_bytes(df: pd.DataFrame) -> bytes:
    return df.to_csv(index=False).encode("utf-8")
