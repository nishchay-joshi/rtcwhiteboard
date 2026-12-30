"""One person, using the tools."""

import base64
import math

from conftest import drag

PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="


def types(elements):
    return [e["type"] for e in elements]


def test_shapes_connectors_and_undo(server, board):
    key, saved = board.keyboard.press, lambda: server.elements(board)
    key("r"), drag(board, (400, 250), (580, 370))
    key("o"), drag(board, (800, 250), (960, 370))
    key("a"), drag(board, (490, 310), (880, 310))
    a, b, arrow = saved()
    assert types([a, b, arrow]) == ["rectangle", "ellipse", "arrow"]
    assert (arrow["startBind"], arrow["endBind"]) == (a["id"], b["id"])

    board.mouse.click(1100, 600)
    drag(board, (880, 270), (880, 500))
    assert saved()[2]["h"] > arrow["h"] + 50
    key("Control+z")
    assert saved()[2]["h"] == arrow["h"]
    key("Control+Shift+z")
    assert saved()[2]["h"] > arrow["h"] + 50


def test_text(server, board):
    key, write, saved = board.keyboard.press, board.keyboard.type, lambda: server.elements(board)
    key("t"), board.mouse.click(400, 500), board.wait_for_timeout(100)
    write("Some text\nsecond line"), board.mouse.click(1100, 650)
    assert saved()[0]["text"] == "Some text\nsecond line"
    key("Control+z")
    assert saved() == []  # typing and creating is one step
    key("t"), board.mouse.click(400, 500), board.wait_for_timeout(100), board.mouse.click(1100, 650)
    assert saved() == []  # nothing typed, nothing kept
    key("n"), board.mouse.click(1150, 330), board.wait_for_timeout(100), write("idea"), key("Escape")
    assert [(e["type"], e["text"]) for e in saved()] == [("sticky", "idea")]


def test_resize_and_rotate(server, board):
    board.keyboard.press("r"), drag(board, (400, 250), (580, 370))
    drag(board, (580, 370), (640, 420))
    (e,) = server.elements(board)
    assert (round(e["w"]), round(e["h"])) == (240, 170)
    drag(board, (520, 222), (700, 335))
    assert server.elements(board)[0]["rot"] > 0.8


def test_smart_shapes(server, board):
    def ink(points):
        board.keyboard.press("w")
        board.mouse.move(*points[0])
        board.mouse.down()
        for p in points[1:]:
            board.mouse.move(*p, steps=12)
        board.mouse.up()

    ink([(400, 300), (556, 309), (548, 402), (404, 396), (396, 305)])
    ink([(700, 300), (770, 420), (633, 412), (703, 297)])
    ink([(900 + 70 * math.cos(i / 6), 360 + 55 * math.sin(i / 6)) for i in range(39)])
    ink([(400, 600), (600, 604), (570, 580), (603, 603), (572, 628)])
    assert types(server.elements(board)) == ["rectangle", "triangle", "ellipse", "arrow"]
    board.keyboard.press("Control+z")
    assert types(server.elements(board))[-1] == "draw"  # not what you meant? back to your ink


def test_clipboard_groups_and_erasing(server, board):
    key, count = board.keyboard.press, lambda: len(server.elements(board))
    key("r"), drag(board, (400, 250), (500, 350))
    key("p"), drag(board, (600, 300), (700, 340))
    key("Control+a"), key("Control+g")
    assert len({e["groupId"] for e in server.elements(board)}) == 1
    key("Control+d")
    assert count() == 4
    key("Control+c"), key("Control+v")
    assert count() == 6
    key("Control+z"), key("Control+z")
    drag(board, (400, 300), (400, 500), hold="Alt")
    assert count() == 4
    key("Control+z")
    key("Control+a"), key("Control+Shift+l"), key("Delete")
    assert count() == 2  # locked
    key("Control+Shift+l"), key("Control+Shift+g"), key("e"), drag(board, (650, 280), (650, 360), 20)
    assert types(server.elements(board)) == ["rectangle"]


def test_pages_templates_and_presenting(server, board):
    board.get_by_role("button", name="New page").click()
    board.get_by_role("button", name="Templates").click()
    board.get_by_role("button", name="Kanban board").click()
    assert len(server.elements(board, 1)) == 6
    board.get_by_role("button", name="Delete Page 2").click()
    assert server.pages(board) == 1
    board.keyboard.press("Control+z")
    assert server.pages(board) == 2 and len(server.elements(board, 1)) == 6
    board.get_by_role("button", name="Present").click()
    board.get_by_text("1/3").wait_for()
    board.keyboard.press("ArrowRight")
    board.get_by_text("2/3").wait_for()


def test_files(server, board, tmp_path):
    board.keyboard.press("r"), drag(board, (400, 250), (500, 350))
    with board.expect_download() as download:
        board.keyboard.press("Control+s")
    file = tmp_path / "plan.json"
    download.value.save_as(file)
    with board.expect_download() as download:
        board.keyboard.press("Control+Shift+E")
    assert download.value.suggested_filename.endswith(".png")

    old = board.url
    with board.expect_file_chooser() as chooser:
        board.keyboard.press("Control+o")
    chooser.value.set_files(file)
    board.wait_for_url(lambda url: url != old)
    assert types(server.elements(board)) == ["rectangle"]  # as a new board, the old one is untouched


def test_images_are_kept(server, board, tmp_path):
    picture = tmp_path / "p.png"
    picture.write_bytes(base64.b64decode(PIXEL))
    with board.expect_file_chooser() as chooser:
        board.keyboard.press("i")
    chooser.value.set_files(picture)
    board.wait_for_function("document.querySelector('.save-state.saved')")
    board.wait_for_timeout(500)
    assert server.elements(board)[0]["src"].startswith("data:image/png")
    board.keyboard.press("Control+a"), board.keyboard.press("ArrowRight")
    assert server.elements(board)[0]["src"].startswith("data:image/png")
