"""File storage. All paths are derived from server-generated IDs, never user input.

Files are always written to the local STORAGE_DIR first. When Supabase Storage is configured
(SUPABASE_URL + SUPABASE_SECRET_KEY), every saved file is also uploaded to a private bucket, and
the local folder acts as a cache: a file that is missing locally (fresh container, redeploy,
another machine) is downloaded from the bucket on first use.
"""

import logging
import os
import shutil
import tempfile
import threading
from pathlib import Path

import httpx
import pandas as pd

from app.core.config import settings

log = logging.getLogger("datapilot.storage")


class StorageError(RuntimeError):
    pass


def _root() -> Path:
    root = Path(settings.STORAGE_DIR)
    root.mkdir(parents=True, exist_ok=True)
    return root


# ---------------------------------------------------------------- Supabase Storage (optional)
class SupabaseStorage:
    """Minimal client for the Supabase Storage REST API, using the server-side secret key."""

    def __init__(self, url: str, key: str, bucket: str):
        self.bucket = bucket
        # Works with both new `sb_secret_...` keys and legacy `service_role` JWTs: Supabase accepts
        # a secret key in Authorization only when it exactly matches the `apikey` header.
        self._client = httpx.Client(
            base_url=f"{url.rstrip('/')}/storage/v1",
            headers={"apikey": key, "Authorization": f"Bearer {key}"},
            timeout=httpx.Timeout(60.0, connect=10.0),
        )

    def ensure_bucket(self) -> None:
        r = self._client.get(f"/bucket/{self.bucket}")
        if r.status_code == 200:
            return
        r = self._client.post("/bucket", json={"id": self.bucket, "name": self.bucket, "public": False})
        if r.status_code >= 400 and "already exists" not in r.text.lower():
            raise StorageError(f"Could not create Supabase bucket '{self.bucket}': {r.status_code} {r.text[:200]}")
        log.info("Created private Supabase Storage bucket '%s'", self.bucket)

    def upload(self, key: str, path: Path) -> None:
        size = path.stat().st_size
        if size > settings.SUPABASE_MAX_FILE_MB * 1024 * 1024:
            raise StorageError(
                f"File is {size / 1024 / 1024:.1f} MB, above the Supabase upload limit of {settings.SUPABASE_MAX_FILE_MB} MB"
            )
        r = self._client.post(
            f"/object/{self.bucket}/{key}",
            content=path.read_bytes(),
            headers={"x-upsert": "true", "content-type": "application/octet-stream"},
        )
        if r.status_code >= 400:
            raise StorageError(f"Upload of {key} to Supabase failed: {r.status_code} {r.text[:200]}")

    def download(self, key: str, dest: Path) -> bool:
        with self._client.stream("GET", f"/object/authenticated/{self.bucket}/{key}") as r:
            if r.status_code in (400, 404):
                return False
            if r.status_code >= 400:
                r.read()
                raise StorageError(f"Download of {key} from Supabase failed: {r.status_code} {r.text[:200]}")
            dest.parent.mkdir(parents=True, exist_ok=True)
            # Write to a temp file and rename, so concurrent readers never see a partial file.
            fd, tmp = tempfile.mkstemp(dir=dest.parent, suffix=".part")
            try:
                with os.fdopen(fd, "wb") as fh:
                    for chunk in r.iter_bytes():
                        fh.write(chunk)
                os.replace(tmp, dest)
            except BaseException:
                Path(tmp).unlink(missing_ok=True)
                raise
        return True

    def list_keys(self, prefix: str) -> list[str]:
        try:
            r = self._client.post(f"/object/list/{self.bucket}", json={"prefix": prefix, "limit": 1000, "offset": 0})
        except httpx.HTTPError as exc:
            log.warning("Supabase list of %s failed: %s", prefix, exc)
            return []
        if r.status_code >= 400:
            return []
        return [f"{prefix}/{item['name']}" for item in r.json() if item.get("id")]  # folders have no id

    def delete(self, keys: list[str]) -> None:
        if not keys:
            return
        try:
            r = self._client.request("DELETE", f"/object/{self.bucket}", json={"prefixes": keys})
        except httpx.HTTPError as exc:  # a leftover object only costs storage; never block a delete
            log.warning("Supabase delete of %s failed: %s", keys, exc)
            return
        if r.status_code >= 400:
            log.warning("Supabase delete of %s failed: %s %s", keys, r.status_code, r.text[:200])


_remote: SupabaseStorage | None = None
_remote_lock = threading.Lock()
_download_lock = threading.Lock()


def remote() -> SupabaseStorage | None:
    global _remote
    if not settings.supabase_storage_enabled:
        return None
    with _remote_lock:
        if _remote is None:
            _remote = SupabaseStorage(settings.SUPABASE_URL, settings.SUPABASE_SECRET_KEY, settings.SUPABASE_BUCKET)
        return _remote


def init_remote() -> None:
    """Called at startup: make sure the private bucket exists."""
    client = remote()
    if client is None:
        log.info("File storage: local disk only (%s)", settings.STORAGE_DIR)
        return
    try:
        client.ensure_bucket()
        log.info("File storage: Supabase bucket '%s' (local cache in %s)", client.bucket, settings.STORAGE_DIR)
    except (httpx.HTTPError, StorageError) as exc:
        log.warning("Supabase Storage is configured but unreachable at startup: %s", exc)


def _key(path: Path) -> str:
    return path.resolve().relative_to(_root().resolve()).as_posix()


def persist(path: Path) -> None:
    """Copy a freshly written local file to Supabase Storage (no-op when it isn't configured)."""
    client = remote()
    if client is None:
        return
    try:
        client.upload(_key(path), path)
    except httpx.HTTPError as exc:
        raise StorageError(f"Could not reach Supabase Storage: {exc}") from exc


def ensure_local(path: Path) -> bool:
    """True if the file is available locally, downloading it from Supabase Storage if needed."""
    if path.exists():
        return True
    client = remote()
    if client is None:
        return False
    with _download_lock:
        if path.exists():  # another thread fetched it meanwhile
            return True
        try:
            return client.download(_key(path), path)
        except (httpx.HTTPError, StorageError) as exc:
            log.warning("Could not fetch %s from Supabase: %s", path.name, exc)
            return False


# ---------------------------------------------------------------- paths
def dataset_dir(workspace_id: str, dataset_id: str) -> Path:
    path = _root() / workspace_id / "datasets" / dataset_id
    path.mkdir(parents=True, exist_ok=True)
    return path


def raw_path(workspace_id: str, dataset_id: str, ext: str) -> Path:
    """The original upload. Kept on local disk only: raw.parquet holds the same data for the app."""
    return dataset_dir(workspace_id, dataset_id) / f"raw{ext}"


def clean_path(workspace_id: str, dataset_id: str) -> Path:
    return dataset_dir(workspace_id, dataset_id) / "clean.parquet"


def raw_parquet_path(workspace_id: str, dataset_id: str) -> Path:
    return dataset_dir(workspace_id, dataset_id) / "raw.parquet"


def model_path(workspace_id: str, model_id: str) -> Path:
    path = _root() / workspace_id / "models"
    path.mkdir(parents=True, exist_ok=True)
    return path / f"{model_id}.joblib"


def report_path(workspace_id: str, report_id: str) -> Path:
    path = _root() / workspace_id / "reports"
    path.mkdir(parents=True, exist_ok=True)
    return path / f"{report_id}.pdf"


# ---------------------------------------------------------------- read / write
def save_frame(df: pd.DataFrame, path: Path) -> None:
    # Parquet needs string column names and consistent object columns.
    out = df.copy()
    out.columns = [str(c) for c in out.columns]
    for col in out.select_dtypes(include=["object", "string"]).columns:
        out[col] = out[col].astype("string")
    out.to_parquet(path, index=False)
    persist(path)


def load_frame(path: Path) -> pd.DataFrame:
    df = pd.read_parquet(path)
    for col in df.columns:
        if pd.api.types.is_string_dtype(df[col]) and not pd.api.types.is_object_dtype(df[col]):
            df[col] = df[col].astype(object).where(df[col].notna(), None)
    return df


def delete_dataset_files(workspace_id: str, dataset_id: str) -> None:
    directory = _root() / workspace_id / "datasets" / dataset_id
    client = remote()
    if client is not None:
        prefix = f"{workspace_id}/datasets/{dataset_id}"
        keys = set(client.list_keys(prefix)) | {f"{prefix}/raw.parquet", f"{prefix}/clean.parquet"}
        client.delete(sorted(keys))
    shutil.rmtree(directory, ignore_errors=True)


def remove_file(path: Path) -> None:
    client = remote()
    if client is not None:
        client.delete([_key(path)])
    path.unlink(missing_ok=True)
