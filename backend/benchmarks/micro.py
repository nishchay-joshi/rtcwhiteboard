"""How fast the inner loop is, without any network.

python -m benchmarks.micro
"""

import time

import orjson

from app.activity import describe
from app.document import Document, clean_ops
from app.limits import Bucket

ELEMENT = {
    "id": "e", "type": "rectangle", "x": 10.5, "y": 20.5, "w": 100, "h": 80, "rot": 0, "z": 1, "stroke": "ink",
    "fill": "none", "strokeWidth": 2, "dash": "solid", "opacity": 1, "sketch": False, "round": True, "seed": 12345,
    "text": "Some text", "fontSize": 20, "font": "sans", "align": "center",
}  # fmt: skip


def rate(name: str, work, seconds: float = 0.5) -> None:
    work()
    count, start = 0, time.perf_counter()
    while (spent := time.perf_counter() - start) < seconds:
        work()
        count += 1
    print(f"{name:<44}{count / spent:>12,.0f} /s{spent / count * 1e6:>12,.1f} µs")


def board(size: int) -> Document:
    items = [{**ELEMENT, "id": f"e{i}", "z": i} for i in range(size)]
    return Document.create("b", {"pages": [{"id": "p", "name": "P", "order": 0}], "elements": {"p": items}})


def main() -> None:
    move = orjson.dumps([{"k": "set", "p": "p", "id": "e5", "f": {"x": 5, "y": 6}}])
    add = orjson.dumps([{"k": "add", "p": "p", "e": ELEMENT}])
    big = board(3000)
    rows = [{"page_id": "p", "id": k, "data": i.raw} for k, i in big.elements["p"].items()]
    pages = [{"id": "p", "name": "P", "position": 0}]

    def edit() -> None:
        ops = clean_ops(orjson.loads(move))
        describe(ops, lambda p, i: big.elements[p][i].data)
        big.apply(ops)
        orjson.dumps(ops)

    def rebuild() -> None:
        big.apply(clean_ops(orjson.loads(move)))
        big.json()

    rate("move a shape: parse, check, apply, encode", edit)
    rate("add a shape: parse and check", lambda: clean_ops(orjson.loads(add)))
    rate("full board as JSON, cached (3,000 shapes)", big.json)
    rate("full board as JSON, after an edit", rebuild)
    rate("load a board from rows (3,000 shapes)", lambda: Document.load("b", pages, rows))
    bucket = Bucket(1e9, 1e9)
    rate("rate limit check", bucket.allow)


if __name__ == "__main__":
    main()
