"""main.py API 테스트 — DummyDetector로 모델 없이 돈다.

banding.py(B2)가 아직 없어도 돌 수 있게 main.banding을 가짜로 바꿔 끼운다.
가짜 규칙: score > 0.7 strong, < 0.3 weak, 나머지 uncertain / 종합은 모두 같으면 그 값, 아니면 uncertain.
"""
import io
import logging
import tempfile
import types

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

import main
from detectors.dummy import DummyDetector


def _band(name, score):
    return "strong" if score > 0.7 else "weak" if score < 0.3 else "uncertain"


def _overall(bands):
    vals = set(bands.values())
    return (vals.pop() if len(vals) == 1 else "uncertain"), "rule"


@pytest.fixture(autouse=True)
def fake_banding(monkeypatch):
    monkeypatch.setattr(main, "banding", types.SimpleNamespace(band=_band, overall=_overall))


def make_client(*scores):
    dets = [DummyDetector(n, s) for n, s in zip(("univfd", "aide", "bfree"), scores)]
    return TestClient(main.create_app(dets))


def image_bytes(fmt="PNG", size=(64, 48), noise=False):
    if noise:
        arr = np.random.default_rng(0).integers(0, 256, (size[1], size[0], 3), dtype=np.uint8)
        img = Image.fromarray(arr)
    else:
        img = Image.new("RGB", size, (10, 120, 200))
    buf = io.BytesIO()
    img.save(buf, fmt)
    return buf.getvalue()


def post(client, data, name="image", filename="secret_name.png", ctype="image/png"):
    return client.post("/analyze", files={name: (filename, data, ctype)})


# ---------------------------------------------------------------- 정상
def test_health():
    with make_client(0.1, 0.5) as c:
        r = c.get("/health")
    assert r.status_code == 200 and r.json() == {"status": "ok", "models": ["univfd", "aide"]}


@pytest.mark.parametrize("fmt", ["PNG", "JPEG", "WEBP"])
def test_analyze_ok_formats(fmt):
    with make_client(0.9, 0.8, 0.95) as c:
        r = post(c, image_bytes(fmt))
    assert r.status_code == 200, r.text
    body = r.json()
    assert set(body) == {"overall", "overall_method", "models", "provenance", "heatmap", "elapsed_ms", "disclaimer"}
    assert body["overall"] == "strong" and body["overall_method"] == "rule"
    assert [m["name"] for m in body["models"]] == ["univfd", "aide", "bfree"]
    assert body["models"][0] == {"name": "univfd", "raw_score": 0.9, "band": "strong"}
    assert body["provenance"] == {"c2pa": "none", "summary": None, "exif": {"camera": None, "software": None}}
    assert isinstance(body["elapsed_ms"], int)
    assert body["heatmap"] is None  # DummyDetector는 히트맵을 지원하지 않음
    assert body["disclaimer"] == main.DISCLAIMER


def test_mixed_bands_go_uncertain():
    with make_client(0.9, 0.1) as c:
        assert post(c, image_bytes()).json()["overall"] == "uncertain"


# ---------------------------------------------------------------- 히트맵 (판정과 독립)
from detectors.base import Explanation  # noqa: E402


class ExplainingDummy(DummyDetector):
    """히트맵을 지원하는 가짜 모델. mode: ok | raise_explain | none"""

    supports_explanation = True

    def __init__(self, name, score, mode="ok"):
        super().__init__(name, score)
        self.mode = mode
        self.score_calls = 0

    def _score(self, img):
        self.score_calls += 1
        return super()._score(img)

    def _score_and_explain(self, img):
        if self.mode == "raise_explain":
            raise RuntimeError("explain broke")
        if self.mode == "none":
            return self.fixed_score, None
        w, h = img.size
        values = np.random.default_rng(0).random((h // 14, w // 14))
        values[:, : values.shape[1] // 2] = np.nan  # 왼쪽 절반은 범위 밖
        return self.fixed_score, Explanation(values=values, cell=14, method="attention_rollout")


def heat_client(mode="ok"):
    dets = [DummyDetector("univfd", 0.9), DummyDetector("aide", 0.8), ExplainingDummy("bfree", 0.95, mode)]
    return dets, TestClient(main.create_app(dets))


def baseline_body():
    dets = [DummyDetector("univfd", 0.9), DummyDetector("aide", 0.8), DummyDetector("bfree", 0.95)]
    with TestClient(main.create_app(dets)) as c:
        return post(c, image_bytes(size=(280, 210))).json()


def same_judgement(a, b):
    return a["overall"] == b["overall"] and a["models"] == b["models"] and a["overall_method"] == b["overall_method"]


def test_heatmap_returned_when_supported(monkeypatch):
    monkeypatch.delenv("HEATMAP_MODEL", raising=False)  # 기본값 bfree
    dets, client = heat_client("ok")
    with client as c:
        body = post(c, image_bytes(size=(280, 210))).json()
    heat = body["heatmap"]
    assert heat["model"] == "bfree" and heat["method"] == "attention_rollout"
    assert heat["png_base64"] and 0 < heat["coverage"] < 1
    assert max(heat["width"], heat["height"]) <= 512
    assert same_judgement(body, baseline_body())
    assert dets[2].score_calls == 0  # 같은 추론 한 번 (score를 따로 다시 부르지 않음)


def test_explain_failure_falls_back_and_keeps_judgement():
    dets, client = heat_client("raise_explain")
    with client as c:
        r = post(c, image_bytes(size=(280, 210)))
    assert r.status_code == 200
    body = r.json()
    assert body["heatmap"] is None and same_judgement(body, baseline_body())
    assert dets[2].score_calls == 1  # 원래 경로(score)로 다시 판정


def test_render_failure_keeps_judgement(monkeypatch):
    def boom(*a, **k):
        raise MemoryError("render broke")

    monkeypatch.setattr(main.heatmap, "render", boom)
    _, client = heat_client("ok")
    with client as c:
        r = post(c, image_bytes(size=(280, 210)))
    assert r.status_code == 200 and r.json()["heatmap"] is None
    assert same_judgement(r.json(), baseline_body())


def test_no_explanation_gives_null():
    _, client = heat_client("none")
    with client as c:
        assert post(c, image_bytes(size=(280, 210))).json()["heatmap"] is None


@pytest.mark.parametrize("value", ["off", "none", "0", ""])
def test_heatmap_can_be_disabled(monkeypatch, value):
    monkeypatch.setenv("HEATMAP_MODEL", value)
    dets, client = heat_client("ok")
    with client as c:
        body = post(c, image_bytes(size=(280, 210))).json()
    assert body["heatmap"] is None and same_judgement(body, baseline_body())
    assert dets[2].score_calls == 1  # 꺼지면 원래 score 경로


# ---------------------------------------------------------------- 400
@pytest.mark.parametrize("data", [
    image_bytes("GIF"),                 # 허용 안 되는 형식
    image_bytes("BMP"),
    b"not an image at all",             # 디코딩 실패
    image_bytes("PNG")[:40],            # 잘린 파일
    b"",                                # 빈 파일
])
def test_400_bad_image(data):
    with make_client(0.5) as c:
        r = post(c, data)
    assert r.status_code == 400 and r.json() == {"detail": main.MSG_400}


def test_400_missing_image_field():
    with make_client(0.5) as c:
        assert post(c, image_bytes(), name="photo").status_code == 400


def test_400_not_multipart():
    with make_client(0.5) as c:
        r = c.post("/analyze", content=image_bytes(), headers={"content-type": "image/png"})
    assert r.status_code == 400


def test_400_too_many_pixels(monkeypatch):
    monkeypatch.setattr(main, "MAX_IMAGE_PIXELS", 1000)
    with make_client(0.5) as c:
        assert post(c, image_bytes(size=(64, 48))).status_code == 400


@pytest.mark.parametrize("size", [(1, 1), (13, 100), (100, 31)])
def test_400_too_small(size):
    # B-Free가 14px 미만에서 실패해 500이 나던 문제 → 입력 검사에서 400
    with make_client(0.5) as c:
        assert post(c, image_bytes(size=size)).status_code == 400


def test_min_side_is_accepted():
    with make_client(0.5) as c:
        assert post(c, image_bytes(size=(main.MIN_IMAGE_SIDE, main.MIN_IMAGE_SIDE))).status_code == 200


# ---------------------------------------------------------------- 413
def test_413_image_over_10mb():
    data = b"\x89PNG" + b"0" * main.MAX_IMAGE_BYTES  # 10MB + 4바이트
    with make_client(0.5) as c:
        r = post(c, data)
    assert r.status_code == 413 and r.json() == {"detail": main.MSG_413}


def test_413_by_content_length_header():
    with make_client(0.5) as c:
        r = c.post("/analyze", content=b"x", headers={
            "content-type": "multipart/form-data; boundary=abc",
            "content-length": str(main.MAX_IMAGE_BYTES * 2)})
    assert r.status_code == 413


def test_just_under_limit_is_not_413():
    # 10MB 이하면 크기로는 거부하지 않는다 (내용이 이미지가 아니라 400)
    with make_client(0.5) as c:
        assert post(c, b"0" * (main.MAX_IMAGE_BYTES - 10)).status_code == 400


# ---------------------------------------------------------------- 500
def test_500_on_inference_error(caplog):
    with make_client(1.5) as c:  # 범위 밖 점수 → ScoreRangeError
        with caplog.at_level(logging.INFO, logger="inference"):
            r = post(c, image_bytes())
    assert r.status_code == 500 and r.json() == {"detail": main.MSG_500}
    assert "inference failed" in caplog.text


# ---------------------------------------------------------------- 개인정보
def test_no_temp_files_used(monkeypatch):
    """업로드 처리 중 임시 파일을 만들면 실패하게 해 두고 큰(1MB 초과) 이미지를 보낸다."""
    def boom(*a, **k):
        raise AssertionError("임시 파일 사용 금지")
    for fn in ("SpooledTemporaryFile", "TemporaryFile", "NamedTemporaryFile", "mkstemp", "mkdtemp"):
        monkeypatch.setattr(tempfile, fn, boom)
    data = image_bytes("PNG", size=(1200, 1000), noise=True)
    assert len(data) > 1024 * 1024
    with make_client(0.2) as c:
        r = post(c, data)
    assert r.status_code == 200, r.text


def test_logs_only_size_and_time(caplog):
    with make_client(0.2) as c:
        with caplog.at_level(logging.INFO, logger="inference"):
            post(c, image_bytes(), filename="my_private_photo.png")
    assert "my_private_photo" not in caplog.text
    line = [r.getMessage() for r in caplog.records if r.getMessage().startswith("analyze")][-1]
    assert line.startswith("analyze status=200 bytes=") and "elapsed_ms=" in line


def test_startup_fails_without_banding(monkeypatch):
    monkeypatch.setattr(main, "banding", types.SimpleNamespace())
    with pytest.raises(RuntimeError, match="banding"):
        with make_client(0.5):
            pass


# ---------------------------------------------------------------- provenance (C2PA·EXIF)
def test_provenance_failure_is_null_and_does_not_block(monkeypatch):
    def boom(data, img):
        raise RuntimeError("c2pa broke")
    monkeypatch.setattr(main.provenance, "provenance", boom)
    with make_client(0.9, 0.8, 0.95) as c:
        r = post(c, image_bytes())
    assert r.status_code == 200 and r.json()["provenance"] is None and r.json()["overall"] == "strong"


def test_provenance_c2pa_sample_valid():
    from pathlib import Path
    path = Path(__file__).resolve().parents[2] / "ml" / "data" / "c2pa_samples" / "C.jpg"
    if not path.exists():
        pytest.skip(f"{path} 없음 (test_provenance.py 머리 주석 참고)")
    with make_client(0.9, 0.8, 0.95) as c:
        r = post(c, path.read_bytes(), filename="C.jpg", ctype="image/jpeg")
    assert r.status_code == 200, r.text
    p = r.json()["provenance"]
    assert p["c2pa"] == "valid" and p["summary"]["issuer"]
