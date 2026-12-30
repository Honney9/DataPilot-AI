"""Supabase Storage mirroring, tested against an in-memory fake of the Storage REST API."""

import json

import httpx
import pandas as pd
import pytest

from app import storage
from app.core.db import normalize_url


class FakeStorageAPI:
    def __init__(self):
        self.buckets: set[str] = set()
        self.objects: dict[str, bytes] = {}
        self.headers: list[dict] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.headers.append(dict(request.headers))
        path = request.url.path.removeprefix("/storage/v1")
        if request.method == "GET" and path.startswith("/bucket/"):
            return httpx.Response(200 if path.split("/")[2] in self.buckets else 404, json={})
        if request.method == "POST" and path == "/bucket":
            self.buckets.add(json.loads(request.content)["id"])
            return httpx.Response(200, json={})
        if request.method == "POST" and path.startswith("/object/list/"):
            prefix = json.loads(request.content)["prefix"].rstrip("/") + "/"
            names = [k.split("/", 1)[1][len(prefix):] for k in self.objects if k.split("/", 1)[1].startswith(prefix)]
            return httpx.Response(200, json=[{"name": n, "id": "x"} for n in names if "/" not in n])
        if request.method == "POST" and path.startswith("/object/"):
            self.objects[path.removeprefix("/object/")] = request.content
            return httpx.Response(200, json={})
        if request.method == "GET" and path.startswith("/object/authenticated/"):
            key = path.removeprefix("/object/authenticated/")
            return httpx.Response(200, content=self.objects[key]) if key in self.objects else httpx.Response(400, json={})
        if request.method == "DELETE" and path.startswith("/object/"):
            bucket = path.removeprefix("/object/")
            for key in json.loads(request.content)["prefixes"]:
                self.objects.pop(f"{bucket}/{key}", None)
            return httpx.Response(200, json=[])
        return httpx.Response(404)


@pytest.fixture
def fake_supabase(monkeypatch, tmp_path):
    api = FakeStorageAPI()
    client = storage.SupabaseStorage("https://demo.supabase.co", "sb_secret_test", "datapilot")
    client._client = httpx.Client(base_url="https://demo.supabase.co/storage/v1", transport=httpx.MockTransport(api),
                                  headers=client._client.headers)
    monkeypatch.setattr(storage.settings, "STORAGE_DIR", tmp_path / "cache")
    monkeypatch.setattr(storage, "remote", lambda: client)
    client.ensure_bucket()
    return api


def test_saved_frames_are_uploaded_and_restored_after_cache_loss(fake_supabase):
    path = storage.clean_path("ws1", "ds1")
    storage.save_frame(pd.DataFrame({"a": [1, 2], "b": ["x", None]}), path)
    assert "datapilot/ws1/datasets/ds1/clean.parquet" in fake_supabase.objects
    assert fake_supabase.headers[-1]["apikey"] == "sb_secret_test"

    path.unlink()  # simulate a fresh container with an empty local cache
    assert storage.ensure_local(path)
    assert storage.load_frame(path)["b"].tolist() == ["x", None]


def test_missing_remote_file_reports_absent(fake_supabase):
    assert not storage.ensure_local(storage.report_path("ws1", "nope"))


def test_deletes_remove_remote_objects(fake_supabase):
    storage.save_frame(pd.DataFrame({"a": [1]}), storage.raw_parquet_path("ws1", "ds2"))
    storage.save_frame(pd.DataFrame({"a": [1]}), storage.clean_path("ws1", "ds2"))
    model = storage.model_path("ws1", "m1")
    model.write_bytes(b"model")
    storage.persist(model)

    storage.delete_dataset_files("ws1", "ds2")
    storage.remove_file(model)
    assert fake_supabase.objects == {}
    assert not model.exists()


def test_oversized_files_are_refused_before_upload(fake_supabase, monkeypatch):
    monkeypatch.setattr(storage.settings, "SUPABASE_MAX_FILE_MB", 0)
    path = storage.report_path("ws1", "r1")
    path.write_bytes(b"%PDF")
    with pytest.raises(storage.StorageError, match="upload limit"):
        storage.persist(path)


def test_supabase_urls_use_psycopg_driver():
    url = "postgresql://postgres.abc:pw@aws-0-ap-south-1.pooler.supabase.com:5432/postgres"
    assert normalize_url(url).startswith("postgresql+psycopg://postgres.abc:pw@")
    assert normalize_url("postgres://u:p@h/db") == "postgresql+psycopg://u:p@h/db"
    assert normalize_url("sqlite:///x.db") == "sqlite:///x.db"
