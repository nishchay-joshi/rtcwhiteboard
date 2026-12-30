"""The in-memory document against a plain dict that does the same thing the slow way."""

import random

import orjson
import pytest
from conftest import add, element, patch

from app.document import MAX_ELEMENTS, Document, Invalid, clean_ops


def plain(doc: Document) -> dict:
    return {p: {e["id"]: e for e in items} for p, items in orjson.loads(doc.json())["elements"].items()}


@pytest.mark.parametrize("seed", range(20))
def test_random_edits_match_a_simple_model(seed):
    rnd = random.Random(seed)
    doc, model = Document.create("x", None), {"page-1": {}}
    for _ in range(300):
        page = rnd.choice(["page-1", "p2", "p3"])
        key = f"e{rnd.randrange(12)}"
        kind = rnd.choice(["add", "set", "set", "del", "page", "delpage"])
        if kind == "add":
            op, ok = add(key, page), page in model
            if ok:
                model[page][key] = element(key)
        elif kind == "set":
            fields = rnd.choice([{"x": rnd.randrange(99)}, {"locked": True}, {"locked": None}])
            op, ok = patch(key, page, **fields), key in model.get(page, {})
            if ok:
                model[page][key] = {k: v for k, v in {**model[page][key], **fields}.items() if v is not None}
        elif kind == "del":
            op, ok = {"k": "del", "p": page, "id": key}, page in model
            if ok:
                model[page].pop(key, None)
        elif kind == "page":
            op, ok = {"k": "page", "page": {"id": page, "name": page, "order": 0}, "new": True}, True
            model.setdefault(page, {})
        else:
            op, ok = {"k": "delpage", "id": page}, page not in model or len(model) > 1
            if ok:
                model.pop(page, None)
        _, stale = doc.apply(clean_ops([op]))
        assert stale is not ok
        assert plain(doc) == model
        assert doc.count == sum(map(len, model.values()))
        assert doc.images == 0


def test_limits():
    doc = Document.create("x", None)
    doc.count = MAX_ELEMENTS
    with pytest.raises(Invalid):
        doc.apply(clean_ops([add()]))
    with pytest.raises(Invalid):
        clean_ops([add()] * 5001)


def test_image_budget_is_tracked():
    doc = Document.create("x", None)
    src = "data:image/png;base64," + "A" * 100
    doc.apply(clean_ops([add(type="image", src=src)]))
    assert doc.images == len(src)
    doc.apply(clean_ops([patch(x=4)]))
    assert doc.images == len(src)
    doc.apply(clean_ops([{"k": "delpage", "id": "page-1"}, {"k": "del", "p": "page-1", "id": "e1"}]))
    assert doc.images == 0
