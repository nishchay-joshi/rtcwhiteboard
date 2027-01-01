"""Accounts, sharing and several people on one board."""

import random

from conftest import drag, invite, until


def join(person, board):
    page = person(invite(board))
    page.locator(".save-state.saved").wait_for()
    return page


def test_accounts(person):
    page = person()
    page.get_by_role("button", name="New here? Create an account").click()
    page.get_by_label("Name").fill("Ann")
    page.get_by_label("Email").fill("ann@example.com")
    page.get_by_label("Password").fill("correct horse")
    page.get_by_role("button", name="Sign up").click()
    page.get_by_text("Ann", exact=True).wait_for()
    page.get_by_role("button", name="Log out").click()
    page.get_by_label("Email").fill("ann@example.com")
    page.get_by_label("Password").fill("wrong password")
    page.get_by_role("button", name="Log in").click()
    page.get_by_text("Wrong email or password").wait_for()
    page.get_by_label("Password").fill("correct horse")
    page.get_by_role("button", name="Log in").click()
    page.get_by_role("button", name="New board").wait_for()


def test_guest_joins_without_an_account_and_can_sign_up_later(person, board):
    guest = join(person, board)
    board.get_by_label("People on this board").wait_for()
    guest.get_by_role("button", name="Sign up").click()
    guest.get_by_label("Name").fill("Gus")
    guest.get_by_label("Email").fill("gus@example.com")
    guest.get_by_label("Password").fill("correct horse")
    guest.get_by_role("button", name="Sign up").click()
    board.get_by_role("button", name="Go to Gus").wait_for()  # still on the board, now under their own name


def test_edits_and_cursors_are_live(server, person, board):
    other = join(person, board)
    board.keyboard.press("r"), drag(board, (400, 250), (580, 370))
    until(lambda: len(server.elements(other)) == 1)
    clean = other.screenshot()
    other.wait_for_timeout(300)
    board.mouse.move(700, 600)
    until(lambda: other.screenshot() != clean)

    # a drag is visible before it is let go
    before = other.screenshot()
    board.mouse.move(400, 300), board.mouse.down(), board.mouse.move(600, 500, steps=5)
    until(lambda: other.screenshot() != before)
    assert server.elements(other)[0]["x"] == 400
    board.mouse.up()
    until(lambda: server.elements(other)[0]["x"] > 500)


def test_activity_log(person, board):
    other = join(person, board)
    name = other.get_by_title("You are here as").get_attribute("title").removeprefix("You are here as ")
    board.keyboard.press("Alt+a")
    log = board.get_by_label("Activity", exact=True).filter(has=board.get_by_role("heading"))
    log.get_by_text("created the board").wait_for()
    log.get_by_text("joined the board").wait_for()
    other.keyboard.press("n"), other.mouse.click(700, 400), other.wait_for_timeout(100)
    other.keyboard.type("Ship it"), other.keyboard.press("Escape")
    entry = log.get_by_role("button", name=name).filter(has_text="Ship it")
    entry.click()
    board.get_by_label("Style").wait_for()  # clicking an entry selects what it is about


def test_removed_people_are_shown_out(person, board):
    other = join(person, board)
    board.get_by_label("People on this board").wait_for()
    board.once("dialog", lambda d: d.accept())
    board.get_by_role("button", name="Share").click()
    board.get_by_role("button", name="Remove").click()
    other.get_by_text("no longer have access").wait_for()


def test_crash_of_the_backend_loses_nothing(server, person, board):
    other = join(person, board)
    board.keyboard.press("r"), drag(board, (400, 250), (500, 350))
    assert len(server.elements(board)) == 1
    server.kill()
    board.get_by_text("Offline").wait_for()
    board.keyboard.press("o"), drag(board, (600, 250), (700, 350))
    other.keyboard.press("d"), drag(other, (800, 250), (900, 350))
    server.start()
    until(lambda: len(server.elements(board)) == 3 and len(server.elements(other)) == 3, 20)


def test_three_browsers_at_once_agree(server, person, board):
    """Everyone edits the same things at the same time. Compare the pixels at the end."""
    r = random.Random(1)
    people = [board, join(person, board), join(person, board)]
    for page in people:
        page.keyboard.press("Control+k"), page.keyboard.type("minimap"), page.keyboard.press("Enter")
    for _ in range(60):
        page = r.choice(people)
        x, y = r.randrange(350, 1000), r.randrange(180, 700)
        action = r.randrange(6)
        if action < 2:
            page.keyboard.press(r.choice("rodx")), drag(page, (x, y), (x + 90, y + 60), 3)
        elif action < 4:
            page.mouse.click(x, y), drag(page, (x, y), (x + r.randrange(-90, 90), y + 40), 3)
        elif action == 4:
            page.keyboard.press("Control+z")
        else:
            page.keyboard.press("Control+a"), page.keyboard.press("ArrowRight")
    for page in people:
        page.locator(".save-state.saved").wait_for()
    assert len(server.elements(board)) > 5

    def picture(page):
        page.keyboard.press("Escape"), page.mouse.move(1430, 890)
        # the exported file is the document exactly as this browser has it
        with page.expect_download() as d:
            page.keyboard.press("Control+k"), page.keyboard.type("Export SVG"), page.keyboard.press("Enter")
        return open(d.value.path()).read()

    until(lambda: len({picture(p) for p in people}) == 1)


def exported(page) -> str:
    page.locator(".save-state.saved").wait_for()
    page.keyboard.press("Escape")
    with page.expect_download() as d:
        page.keyboard.press("Control+k"), page.keyboard.type("Export SVG"), page.keyboard.press("Enter")
    return open(d.value.path()).read()


def test_a_tug_of_war_has_one_result(server, person, board):
    """Two people change the same field of the same shape at the same moment."""
    other = join(person, board)
    board.keyboard.press("r"), drag(board, (500, 300), (650, 400))
    until(lambda: len(server.elements(other)) == 1)
    for page in (board, other):
        page.keyboard.press("Control+a")
    for _ in range(12):
        board.keyboard.press("ArrowRight"), other.keyboard.press("ArrowLeft")
        board.keyboard.press("ArrowRight"), other.keyboard.press("ArrowLeft")
        until(lambda: exported(board) == exported(other), 3)
        for page in (board, other):
            page.keyboard.press("Control+a")


def test_resizing_keeps_what_others_change_meanwhile(server, person, board):
    other = join(person, board)
    board.keyboard.press("r"), drag(board, (500, 300), (650, 400))
    until(lambda: len(server.elements(other)) == 1)
    board.mouse.move(650, 400), board.mouse.down(), board.mouse.move(700, 450, steps=4)
    other.keyboard.press("Control+a"), other.get_by_label("fill #ffc9c9").click()
    until(lambda: server.elements(other)[0]["fill"] == "#ffc9c9")
    board.mouse.move(720, 470, steps=3), board.mouse.up()
    until(lambda: server.elements(board)[0]["w"] > 200)
    assert server.elements(board)[0]["fill"] == "#ffc9c9"


def test_leaving_while_offline_keeps_the_edits(server, board):
    url = board.url
    server.kill()
    board.get_by_text("Offline").wait_for()
    board.keyboard.press("r"), drag(board, (500, 300), (650, 400))
    board.get_by_role("button", name="All boards").click()
    server.start()
    board.goto(url)
    until(lambda: len(server.elements(board)) == 1)


def test_cut_emoji_still_saves(server, board):
    board.evaluate("navigator.clipboard.writeText('x'.repeat(4999) + '😀')")
    board.keyboard.press("Control+v")
    until(lambda: len(server.elements(board)) == 1)


def test_shortcuts_leave_dialogs_alone(server, board):
    board.keyboard.press("r"), drag(board, (500, 300), (650, 400))
    board.keyboard.press("?"), board.keyboard.press("Delete"), board.keyboard.press("Escape")
    board.get_by_role("button", name="Share").click()
    board.get_by_role("button", name="Copy").click()
    board.keyboard.press("Backspace")
    assert len(server.elements(board)) == 1
