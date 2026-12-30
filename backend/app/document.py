"""The board document: validating and applying changes.

Wire format of a change (the client's side of this is frontend/src/core/wire.ts):

    {"k": "add",     "p": page, "e": element}
    {"k": "set",     "p": page, "id": id, "f": {field: value, or null to remove it}}
    {"k": "del",     "p": page, "id": id}
    {"k": "page",    "page": {id, name, order}, "new": bool}
    {"k": "delpage", "id": id}
    {"k": "name",    "name": text}

An edit is checked completely before any of it is applied, so a message always
goes in whole or not at all.

Collaborators are not trusted: whatever is stored here gets rendered in other
people's browsers, so only known fields with sane values get through.
"""

import math
import re
import sqlite3

import orjson

MAX_ELEMENTS = 20_000
MAX_PAGES = 200
MAX_OPS = 500
MAX_IMAGE = 8 * 1024 * 1024
MAX_IMAGES_TOTAL = 128 * 1024 * 1024


class Invalid(Exception):
    """The message is malformed. A well-behaved client never sends one."""


# ── validation ─────────────────────────────────────────────────────────────


def text(value, limit: int) -> str:
    if not isinstance(value, str) or len(value) > limit:
        raise Invalid("text")
    return value


IDENT = re.compile(r"[A-Za-z0-9-][A-Za-z0-9_-]{0,99}")


def ident(value) -> str:
    # ids become object keys in browsers, where a name like "__proto__" is trouble
    if not isinstance(value, str) or not IDENT.fullmatch(value) or value in ("constructor", "toString", "valueOf"):
        raise Invalid("id")
    return value


def number(value, low: float = -1e9, high: float = 1e9) -> float:
    if type(value) not in (int, float) or not math.isfinite(value) or not low <= value <= high:
        raise Invalid("number")
    return value


def boolean(value) -> bool:
    if not isinstance(value, bool):
        raise Invalid("boolean")
    return value


def point(value) -> dict:
    if not isinstance(value, dict):
        raise Invalid("point")
    return {"x": number(value.get("x")), "y": number(value.get("y"))}


def points(value) -> list:
    if not isinstance(value, list) or not 1 <= len(value) <= 50_000:
        raise Invalid("points")
    return [point(p) for p in value]


def image(value) -> str:
    # inline only: a board must never make someone's browser call another server
    if not text(value, MAX_IMAGE).startswith("data:image/"):
        raise Invalid("image")
    return value


def choice(*options: str):
    def check(value) -> str:
        if value not in options:
            raise Invalid("choice")
        return value

    return check


HEAD = choice("none", "arrow", "triangle", "dot")

REQUIRED = {
    "id": ident,
    "type": choice(
        "rectangle",
        "ellipse",
        "diamond",
        "triangle",
        "star",
        "hexagon",
        "line",
        "arrow",
        "draw",
        "highlight",
        "text",
        "sticky",
        "frame",
        "image",
        "stamp",
    ),  # fmt: skip
    "x": number,
    "y": number,
    "w": lambda v: number(v, 0),
    "h": lambda v: number(v, 0),
    "rot": number,
    "z": number,
    "stroke": lambda v: text(v, 64),
    "fill": lambda v: text(v, 64),
    "strokeWidth": lambda v: number(v, 0, 1000),
    "dash": choice("solid", "dashed", "dotted"),
    "opacity": lambda v: number(v, 0, 1),
    "sketch": boolean,
    "round": boolean,
    "seed": lambda v: number(v, -(2**53), 2**53),
    "text": lambda v: text(v, 20_000),
    "fontSize": lambda v: number(v, 1, 1000),
    "font": choice("sans", "hand", "serif", "mono"),
    "align": choice("left", "center", "right"),
}
OPTIONAL = {
    "points": points,
    "bend": point,
    "startHead": HEAD,
    "endHead": HEAD,
    "startBind": ident,
    "endBind": ident,
    "autoWidth": boolean,
    "groupId": ident,
    "locked": boolean,
    "src": image,
    "name": lambda v: text(v, 300),
}


def clean_element(value) -> dict:
    if not isinstance(value, dict):
        raise Invalid("element")
    try:
        out = {key: check(value[key]) for key, check in REQUIRED.items()}
    except KeyError as missing:
        raise Invalid(f"missing {missing}") from None
    except TypeError:  # an unhashable value where a choice was expected
        raise Invalid("choice") from None
    for key, check in OPTIONAL.items():
        if value.get(key) is not None:
            out[key] = check(value[key])
    return out


def clean_page(value) -> dict:
    if not isinstance(value, dict):
        raise Invalid("page")
    return {"id": ident(value.get("id")), "name": text(value.get("name"), 200), "order": number(value.get("order"))}


def clean_op(op) -> dict:
    """Check one change, whatever the state of the board. Unknown fields are dropped."""
    if not isinstance(op, dict):
        raise Invalid("op")
    kind = op.get("k")
    if kind == "set":
        fields = op.get("f")
        if not isinstance(fields, dict):
            raise Invalid("fields")
        clean = {}
        for key, value in fields.items():
            if key == "id":
                raise Invalid("id can't change")
            if key in REQUIRED:
                try:
                    clean[key] = REQUIRED[key](value)
                except TypeError:
                    raise Invalid("choice") from None
            elif key in OPTIONAL:
                clean[key] = None if value is None else OPTIONAL[key](value)
        return {"k": kind, "p": ident(op.get("p")), "id": ident(op.get("id")), "f": clean}
    if kind == "add":
        return {"k": kind, "p": ident(op.get("p")), "e": clean_element(op.get("e"))}
    if kind == "del":
        return {"k": kind, "p": ident(op.get("p")), "id": ident(op.get("id"))}
    if kind == "page":
        return {"k": kind, "page": clean_page(op.get("page")), "new": boolean(op.get("new"))}
    if kind == "delpage":
        return {"k": kind, "id": ident(op.get("id"))}
    if kind == "name":
        return {"k": kind, "name": text(op.get("name"), 200)}
    raise Invalid("kind")


def clean_ops(ops) -> list[dict]:
    if not isinstance(ops, list) or len(ops) > MAX_OPS:
        raise Invalid("ops")
    return [clean_op(op) for op in ops]


# ── the document in memory ─────────────────────────────────────────────────


class Item:
    """An element. Kept as JSON until someone edits it: most are only ever passed along."""

    __slots__ = ("_data", "_raw", "image")

    def __init__(self, raw: bytes | None = None, data: dict | None = None, image: int = 0):
        self._raw = raw
        self._data = data
        self.image = image

    @property
    def raw(self) -> bytes:
        if self._raw is None:
            self._raw = orjson.dumps(self._data)
        return self._raw

    @property
    def data(self) -> dict:
        if self._data is None:
            self._data = orjson.loads(self._raw)
        return self._data

    def patched(self, fields: dict) -> "Item":
        data = {**self.data, **fields}
        for key, value in fields.items():
            if value is None:
                del data[key]
        return Item(data=data, image=len(data.get("src", "")))


class Document:
    """A board held in memory, tracking what still has to be saved."""

    def __init__(self, name: str, pages: dict[str, dict], elements: dict[str, dict[str, Item]]):
        self.name = name
        self.pages = pages
        self.elements = elements
        self.count = sum(map(len, elements.values()))
        self.images = sum(i.image for page in elements.values() for i in page.values())
        self._json: bytes | None = None
        self._clean()

    def _clean(self) -> None:
        self.dirty_name = False
        self.dirty_pages: set[str] = set()
        self.dropped_pages: set[str] = set()
        self.dirty_elements: set[tuple[str, str]] = set()

    @classmethod
    def load(cls, name: str, pages, elements) -> "Document":
        """From database rows: pages (id, name, position) and elements (page_id, id, data)."""
        by_page: dict[str, dict[str, Item]] = {p["id"]: {} for p in pages}
        for row in elements:
            raw = bytes(row["data"])
            # only image elements get anywhere near this size without one
            image = len(raw) if len(raw) > 4096 and b'"src":"' in raw else 0
            by_page[row["page_id"]][row["id"]] = Item(raw=raw, image=image)
        return cls(name, {p["id"]: {"id": p["id"], "name": p["name"], "order": p["position"]} for p in pages}, by_page)

    @classmethod
    def create(cls, name: str, content: dict | None) -> "Document":
        """A new board, from an untrusted file if there is one. Everything counts as unsaved."""
        content = content or {"pages": [{"id": "page-1", "name": "Page 1", "order": 0}], "elements": {}}
        pages, elements = content.get("pages"), content.get("elements")
        if not isinstance(pages, list) or not 1 <= len(pages) <= MAX_PAGES or not isinstance(elements, dict):
            raise Invalid("document")
        doc = cls(name, {}, {})
        for page in pages:
            page = clean_page(page)
            if page["id"] in doc.pages:
                raise Invalid("page twice")
            items = elements.get(page["id"], [])
            if not isinstance(items, list) or doc.count + len(items) > MAX_ELEMENTS:
                raise Invalid("elements")
            ops = [{"k": "add", "p": page["id"], "e": clean_element(e)} for e in items]
            doc.apply([{"k": "page", "page": page, "new": True}, *ops])
            if len(doc.elements[page["id"]]) < len(ops):
                raise Invalid("element twice")
        return doc

    def json(self) -> bytes:
        """The whole document, remembered until the next edit."""
        if self._json is None:
            pages = sorted(self.pages.values(), key=lambda p: (p["order"], p["id"]))
            contents = b",".join(
                orjson.dumps(page) + b":[" + b",".join([i.raw for i in items.values()]) + b"]"
                for page, items in self.elements.items()
            )
            self._json = b'{"name":%b,"pages":%b,"elements":{%b}}' % (
                orjson.dumps(self.name),
                orjson.dumps(pages),
                contents,
            )
        return self._json

    def apply(self, ops: list[dict]) -> tuple[list[dict], bool]:
        """Apply checked changes.

        Returns the ones to pass on, and whether some were out of date (say, an
        edit to something a collaborator just deleted). Those are skipped, and
        the sender needs a fresh copy of the board. Changes that change nothing
        are neither.
        """
        added = sum(op["k"] == "add" for op in ops)
        if added and self.count + added > MAX_ELEMENTS:
            raise Invalid("too many elements")
        if sum(op["k"] == "page" for op in ops) + len(self.pages) > MAX_PAGES + 50:
            raise Invalid("too many pages")
        incoming = sum(len((op.get("e") or op.get("f") or {}).get("src") or "") for op in ops)
        if incoming and self.images + incoming > MAX_IMAGES_TOTAL:
            raise Invalid("too many images")

        results = [(op, self._apply(op)) for op in ops]
        applied = [op for op, result in results if result]
        if applied:
            self._json = None
        return applied, any(result is False for _, result in results)

    def _apply(self, op: dict) -> bool | None:
        """True if it changed something, None if there was nothing to do, False if it is out of date."""
        kind = op["k"]
        if kind in ("set", "add", "del"):
            page = self.elements.get(op["p"])
            if page is None:
                return False
            key = op["e"]["id"] if kind == "add" else op["id"]
            old = page.get(key)
            if kind == "del":
                if not old:
                    return None  # already gone is exactly what the sender wanted
                del page[key]
                self.count -= 1
                self.images -= old.image
            else:
                if kind == "add":
                    new = Item(data=op["e"], image=len(op["e"].get("src", "")))
                elif old:
                    new = old.patched(op["f"])
                else:
                    return False
                page[key] = new
                self.count += old is None
                self.images += new.image - (old.image if old else 0)
            self.dirty_elements.add((op["p"], key))
        elif kind == "page":
            page = op["page"]
            if page["id"] not in self.pages and (not op["new"] or len(self.pages) >= MAX_PAGES):
                return False
            self.pages[page["id"]] = page
            self.elements.setdefault(page["id"], {})
            self.dirty_pages.add(page["id"])
        elif kind == "delpage":
            if op["id"] not in self.pages:
                return None
            if len(self.pages) == 1:
                return False  # a board always keeps one page
            del self.pages[op["id"]]
            items = self.elements.pop(op["id"])
            self.count -= len(items)
            self.images -= sum(i.image for i in items.values())
            self.dropped_pages.add(op["id"])
        else:
            self.name = op["name"]
            self.dirty_name = True
        return True

    @property
    def dirty(self) -> bool:
        return bool(self.dirty_elements or self.dirty_pages or self.dropped_pages or self.dirty_name)

    def take_changes(self) -> "Changes":
        """Everything unsaved, as rows. The document counts as saved from here on."""
        gone = [(page,) for page in self.dropped_pages]
        pages = [(p["id"], p["name"], p["order"]) for p in map(self.pages.get, self.dirty_pages) if p]
        upserts, deletes = [], []
        for page, key in self.dirty_elements:
            item = self.elements.get(page, {}).get(key)
            if item:
                upserts.append((page, key, item.raw))
            else:
                deletes.append((page, key))
        changes = Changes(self.name if self.dirty_name else None, gone, pages, upserts, deletes)
        self._clean()
        return changes


class Changes:
    """Rows to write for one board. Holds no live state, so any thread can save it."""

    __slots__ = ("deletes", "gone", "name", "pages", "upserts")

    def __init__(self, name, gone, pages, upserts, deletes):
        self.name = name
        self.gone = gone
        self.pages = pages
        self.upserts = upserts
        self.deletes = deletes

    def save(self, c: sqlite3.Connection, board: str) -> None:
        if self.name is not None:
            c.execute("UPDATE boards SET name = ? WHERE id = ?", (self.name, board))
        # dropped pages first: undo may have brought one back since
        if self.gone:
            c.executemany("DELETE FROM pages WHERE board_id = ? AND id = ?", [(board, *r) for r in self.gone])
        if self.pages:
            c.executemany(
                "INSERT INTO pages VALUES (?, ?, ?, ?)"
                " ON CONFLICT (board_id, id) DO UPDATE SET name = excluded.name, position = excluded.position",
                [(board, *r) for r in self.pages],
            )
        if self.deletes:
            c.executemany(
                "DELETE FROM elements WHERE board_id = ? AND page_id = ? AND id = ?",
                [(board, *r) for r in self.deletes],
            )
        if self.upserts:
            c.executemany(
                "INSERT INTO elements VALUES (?, ?, ?, ?)"
                " ON CONFLICT (board_id, page_id, id) DO UPDATE SET data = excluded.data",
                [(board, *r) for r in self.upserts],
            )
