"""Regenerate the small web fonts from the installed Expo package with fonttools 4.69.1."""
import json
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont

client = Path(__file__).resolve().parents[1]
vendor = client / "node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons"
out = client / "assets/kitchen-icons"
out.mkdir(parents=True, exist_ok=True)
for family, names in {
    "MaterialCommunityIcons": "pot pot-outline",
    "Ionicons": (
        "add-circle-outline add-outline alert-circle-outline arrow-forward basket-outline "
        "book book-outline calendar-outline camera-outline checkmark-circle chevron-forward "
        "compass compass-outline create-outline cube-outline flame-outline person person-outline "
        "restaurant-outline sparkles-outline time-outline timer-outline"
    ),
}.items():
    original = json.loads((vendor / f"glyphmaps/{family}.json").read_text(encoding="utf8"))
    glyphs = {key: original[key] for key in names.split()}
    font = TTFont(vendor / f"Fonts/{family}.ttf", recalcTimestamp=False)
    options = subset.Options()
    options.name_IDs = ["*"]
    options.name_legacy = True
    options.name_languages = ["*"]
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(unicodes=glyphs.values())
    subsetter.subset(font)
    # Give modified fonts distinct family names, preserving the original attribution.
    for entry in font["name"].names:
        if entry.nameID in (1, 3, 4, 6, 16):
            entry.string = ("Kitchen" + family).encode(entry.getEncoding())
    assert set(glyphs.values()) <= set(font.getBestCmap())
    font.save(out / f"{family}.ttf")
    (out / f"{family}.json").write_bytes((json.dumps(glyphs, indent=2) + "\n").encode())
