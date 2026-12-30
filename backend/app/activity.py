"""The activity log: turning edits into "Ann moved 3 shapes"."""

import time

KEEP = 1_000  # entries per board
MERGE_SECONDS = 10
MAX_IDS = 100

STYLE = {"stroke", "fill", "strokeWidth", "dash", "opacity", "sketch", "round", "font", "align", "startHead", "endHead"}


def _verb(fields: dict) -> str:
    keys = fields.keys()
    if "text" in keys:
        return "wrote"
    if "locked" in keys:
        return "locked" if fields["locked"] else "unlocked"
    if "groupId" in keys:
        return "grouped" if fields["groupId"] else "ungrouped"
    if "type" in keys:
        return "converted"
    if keys & STYLE:
        return "restyled"
    if "rot" in keys:
        return "rotated"
    if keys & {"w", "h", "points", "bend", "fontSize"}:
        return "resized"
    if keys & {"x", "y"}:
        return "moved"
    return "reordered" if "z" in keys else "edited"


def _follows(item: dict, fields: dict) -> bool:
    """A connector that merely trailed along behind the shape it is attached to."""
    return ("startBind" in item or "endBind" in item) and fields.keys() <= {"x", "y", "w", "h", "points", "bend"}


def describe(ops: list[dict], lookup) -> list[dict]:
    """Summarise one message. `lookup(page, id)` finds an element as it was before the edit."""
    groups: dict[tuple[str, str | None], dict] = {}
    trailing: list[tuple] = []

    def note(verb: str, page: str | None, item: dict | None = None, detail: str = "") -> None:
        entry = groups.setdefault((verb, page), {"verb": verb, "page": page, "types": [], "ids": [], "detail": ""})
        if item:
            if item["type"] not in entry["types"]:
                entry["types"].append(item["type"])
            if item["id"] not in entry["ids"]:
                entry["ids"].append(item["id"])
        entry["detail"] = (detail or (item or {}).get("text", "") or entry["detail"]).strip()[:80]

    for op in ops:
        kind = op["k"]
        if kind == "add":
            note("edited" if lookup(op["p"], op["e"]["id"]) else "added", op["p"], op["e"])
        elif kind in ("set", "del"):
            item = lookup(op["p"], op["id"])
            if not item:
                continue
            if kind == "del":
                note("deleted", op["p"], item)
            elif _follows(item, op["f"]):
                trailing.append((_verb(op["f"]), op["p"], item))
            else:
                note(_verb(op["f"]), op["p"], item, op["f"].get("text") or "")
        elif kind == "page":
            note("added page" if op["new"] else "renamed page", op["page"]["id"], detail=op["page"]["name"])
        elif kind == "delpage":
            note("deleted page", op["id"])
        else:
            note("renamed board", None, detail=op["name"])
    if not groups:
        for verb, page, item in trailing:
            note(verb, page, item)
    return list(groups.values())


class Log:
    """The recent end of a board's log, with whatever still has to be saved."""

    def __init__(self, seq: int):
        self.seq = seq
        self.last: dict[str, dict] = {}  # by user, so two busy people don't break up each other's entries
        self.dirty: dict[int, dict] = {}

    def add(self, user: dict, event: dict) -> dict:
        """Record an event, folding it into the previous entry when it continues the same action."""
        now = time.time()
        last = self.last.get(user["id"])
        if (
            last
            and (last["verb"], last["page"]) == (event["verb"], event["page"])
            and now - last["at"] < MERGE_SECONDS
            # typing continues on the same thing; a new sentence elsewhere is news
            and (event["verb"] != "wrote" or last["ids"] == event["ids"])
        ):
            ids = list(dict.fromkeys(last["ids"] + event["ids"]))
            entry = {
                **last,
                "types": list(dict.fromkeys(last["types"] + event["types"])),
                "ids": ids[:MAX_IDS],
                "count": max(last["count"], len(ids)),
                "detail": event["detail"] or last["detail"],
                "at": now,
            }
        else:
            self.seq += 1
            entry = {
                "seq": self.seq,
                "user": user["id"],
                "name": user["name"],
                "at": now,
                **event,
                "count": len(event["ids"]),
                "ids": event["ids"][:MAX_IDS],
            }
        if len(self.last) > 500:
            self.last.clear()
        self.last[user["id"]] = entry
        self.dirty[entry["seq"]] = entry
        return entry

    def take_changes(self) -> list[dict]:
        entries, self.dirty = list(self.dirty.values()), {}
        return entries


def event(verb: str, detail: str = "") -> dict:
    """For things that happen to the board rather than on it."""
    return {"verb": verb, "page": None, "types": [], "ids": [], "detail": detail}
