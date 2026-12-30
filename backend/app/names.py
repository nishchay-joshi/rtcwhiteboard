"""Names for guests and colours for cursors."""

import colorsys
import secrets

ADJECTIVES = [
    "Brave",
    "Calm",
    "Clever",
    "Cosmic",
    "Curious",
    "Daring",
    "Dizzy",
    "Eager",
    "Electric",
    "Fancy",
    "Fearless",
    "Fuzzy",
    "Gentle",
    "Golden",
    "Happy",
    "Jolly",
    "Lucky",
    "Magic",
    "Mellow",
    "Mighty",
    "Neon",
    "Nimble",
    "Noble",
    "Quick",
    "Quiet",
    "Rapid",
    "Royal",
    "Shiny",
    "Silent",
    "Sleepy",
    "Sneaky",
    "Solar",
    "Speedy",
    "Stellar",
    "Sunny",
    "Swift",
    "Turbo",
    "Velvet",
    "Wild",
    "Witty",
    "Zesty",
]
ANIMALS = [
    "Badger",
    "Bear",
    "Bison",
    "Capybara",
    "Cheetah",
    "Cobra",
    "Crane",
    "Dolphin",
    "Dragon",
    "Eagle",
    "Falcon",
    "Ferret",
    "Fox",
    "Gecko",
    "Hawk",
    "Heron",
    "Ibex",
    "Jaguar",
    "Kiwi",
    "Koala",
    "Lemur",
    "Leopard",
    "Lynx",
    "Mantis",
    "Moose",
    "Narwhal",
    "Ocelot",
    "Orca",
    "Otter",
    "Owl",
    "Panda",
    "Panther",
    "Penguin",
    "Puffin",
    "Raven",
    "Seal",
    "Shark",
    "Sloth",
    "Tiger",
    "Turtle",
    "Walrus",
    "Wolf",
    "Wombat",
    "Yak",
]

# strong, easy to tell apart, and readable under white text
PALETTE = [
    "#e03131",
    "#1971c2",
    "#2f9e44",
    "#9c36b5",
    "#d9480f",
    "#0c8599",
    "#c2255c",
    "#5f3dc4",
    "#846300",
    "#087f5b",
    "#364fc7",
    "#862e9c",
]


def guest_name() -> str:
    return f"{secrets.choice(ADJECTIVES)} {secrets.choice(ANIMALS)}"


def color(index: int) -> str:
    """A different colour for every index, without end."""
    if index < len(PALETTE):
        return PALETTE[index]
    # golden-angle steps never land on the same hue twice
    hue = (index * 0.6180339887) % 1
    lightness = (0.38, 0.45, 0.32)[index % 3]
    return "#" + "".join(f"{round(c * 255):02x}" for c in colorsys.hls_to_rgb(hue, lightness, 0.72))
