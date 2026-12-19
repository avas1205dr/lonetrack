"""Bounded local catalogue ranking. No network, database or stored user profile."""

import math
import re
import unicodedata
from collections import Counter
from typing import Annotated, Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field

router = APIRouter(prefix="/recommendations", tags=["recommendations"])
SmallText = Annotated[str, Field(max_length=180)]
Style = Literal["indie pop", "electronic dance", "alternative hip hop", "ambient downtempo",
                "русская музыка", "русский рэп", "русский инди-поп", "русская электроника", "русский рок", "indie rock", "jazz soul"]
Language = Literal["cyrillic", "english", "unknown"]


class TrackFeatures(BaseModel):
    source: Literal["youtube", "soundcloud", "deezer", "jamendo", "user_upload"]
    external_id: str = Field(min_length=1, max_length=250)
    title: SmallText
    artist: SmallText
    album: SmallText = ""
    isrc: Annotated[str, Field(max_length=24)] = ""
    tags: list[Annotated[str, Field(max_length=60)]] = Field(default_factory=list, max_length=8)
    language: Language = "unknown"
    context: Style | None = None


class Repeated(BaseModel):
    track: TrackFeatures
    count: int = Field(strict=True, ge=2, le=10_000)


class RankRequest(BaseModel):
    recent: list[TrackFeatures] = Field(default_factory=list, max_length=20)
    liked: list[TrackFeatures] = Field(default_factory=list, max_length=20)
    repeated: list[Repeated] = Field(default_factory=list, max_length=20)
    candidates: list[TrackFeatures] = Field(max_length=100)
    limit: int = Field(default=12, ge=1, le=20)


_stop = set("the and feat featuring video official version explicit track music song album single audio remix instrumental edit original lyrics live a an of и это версия официальный музыка песня русский русская".split())
_english = set("the this that my your our you we me i love heart night day dream away home fire with for down over life world time forever never again dancing dance song story feel waiting morning summer winter stars sky rain moon lonely light dark fall into blue jazz blues one two back city lost gone come stay road english".split())
_styles = {
    "rock": {"rock", "рок", "grunge", "metal", "метал", "punk", "панк"},
    "indie": {"indie", "инди", "alternative", "shoegaze"},
    "pop": {"pop", "поп", "synthpop", "electropop"},
    "electronic": {"electronic", "techno", "house", "dance", "trance", "электроника", "техно"},
    "hiphop": {"hiphop", "rap", "trap", "рэп", "трэп", "хипхоп", "hip hop", "хип хоп"},
    "ambient": {"ambient", "downtempo", "эмбиент", "chill", "lofi", "lo fi"},
    "jazz": {"jazz", "джаз", "swing", "bebop", "jazzhop"},
    "soul": {"soul", "rnb", "funk", "фанк", "соул"},
    "classical": {"classical", "классика", "sonata", "соната", "symphony"},
}


def words(value: str) -> list[str]:
    return re.findall(r"[^\W_]+", unicodedata.normalize("NFKC", value).casefold().replace("ё", "е"))


def key(value: str) -> str:
    return " ".join(words(value))


def identity(row: TrackFeatures) -> set[str]:
    result = {f"id:{row.source}:{row.external_id}"}
    if row.isrc.strip():
        result.add("isrc:" + row.isrc.strip().upper())
    if key(row.artist) and key(row.title):
        result.add("recording:" + key(row.artist) + ":" + key(row.title))
    return result


def clues(row: TrackFeatures) -> Language:
    if row.language != "unknown":
        return row.language
    letters = [character for character in row.title.casefold() if character.isalpha()]
    cyr = sum("CYRILLIC" in unicodedata.name(character, "") for character in letters)
    if cyr >= 3 and cyr >= .64 * len(letters) and not re.search("[іїєґўјљњћџђѓќ]", row.title, re.I):
        return "cyrillic"
    if not cyr and len(set(words(row.title)) & _english) >= 2:
        return "english"
    return "unknown"


def phrases(tokens):
    return set(tokens) | {" ".join(pair) for pair in zip(tokens, tokens[1:])}


def vector(row: TrackFeatures) -> dict[str, float]:
    features = {}
    artist = key(row.artist)
    if artist:
        features["artist:" + artist] = 3.4
        for credit in re.split(r"\s*(?:[,;&+]|\bfeat\.?\s+|\bft\.?\s+)\s*", row.artist, flags=re.I):
            if key(credit) and key(credit) != artist:
                features["artist:" + key(credit)] = 2.4
    tokens = words(row.title + " " + row.album)
    terms = phrases(tokens)
    tags = phrases(words(" ".join(row.tags)))
    context = phrases(words(row.context or ""))
    for style, aliases in _styles.items():
        if tags & aliases:
            features["style:" + style] = 3.6
        elif terms & aliases:
            features["style:" + style] = 2.6
        elif context & aliases:
            features["style:" + style] = 1.65
    for tag in row.tags:
        if key(tag):
            features["tag:" + key(tag)] = 2.4
    for word in sorted(set(tokens) - _stop):
        if len(word) >= 3 and not word.isnumeric():
            features["term:" + word] = .42
    norm = math.sqrt(sum(x * x for x in features.values()))
    return {k: v / norm for k, v in features.items()} if norm else {}


def dot(left, right) -> float:
    return sum(value * right.get(field, 0) for field, value in left.items())


def unique_tracks(rows):
    seen = set()
    for track in rows:
        keys = identity(track)
        if seen & keys:
            continue
        seen.update(keys)
        yield track


@router.post("/rank")
def rank_catalogue(payload: RankRequest):
    liked = list(unique_tracks(payload.liked))
    repeat_rows = list(unique_tracks(item.track for item in payload.repeated))
    repeat_count = {f"id:{r.track.source}:{r.track.external_id}": r.count for r in payload.repeated}
    taste = Counter()
    language = Counter()

    def add(track, weight):
        language[clues(track)] += weight
        for field, value in vector(track).items():
            taste[field] += value * weight

    for track in liked:
        add(track, (.62 if repeat_rows else 1) / len(liked))
    if repeat_rows:
        weights = [math.sqrt(min(repeat_count[f"id:{row.source}:{row.external_id}"], 36)) for row in repeat_rows]
        for track, weight in zip(repeat_rows, weights):
            add(track, (.38 if liked else 1) * weight / sum(weights))

    norm = math.sqrt(sum(value * value for value in taste.values()))
    if norm:
        taste = {field: value / norm for field, value in taste.items()}
    # A recent one-off cannot choose the style or language; it only breaks very close scores.
    recency = Counter()
    for position, track in enumerate(unique_tracks(payload.recent)):
        for field, value in vector(track).items():
            recency[field] += value / (1 + position)
    recency_norm = math.sqrt(sum(value * value for value in recency.values()))
    if recency_norm:
        recency = {field: value / recency_norm for field, value in recency.items()}
    seen = set().union(*(identity(row) for row in [*payload.recent, *liked, *repeat_rows]))
    pool = []
    for index, row in enumerate(payload.candidates):
        if not key(row.title) or not key(row.artist):
            continue
        aliases = identity(row)
        if seen & aliases:
            continue
        seen.update(aliases)
        features = vector(row)
        pool.append((index, key(row.artist), features, dot(features, taste), clues(row), dot(features, recency)))

    has_affinity = bool(norm and any(r[3] >= .10 for r in pool))
    dominant = next((name for name in ("cyrillic", "english") if language[name] >= .64), None)
    used_artists = Counter()
    used_styles = Counter()
    used_language = Counter()
    dominant_count = Counter(row[1] for row in pool if row[4] == dominant)
    quota = min(math.ceil(payload.limit * .65), sum(min(2, n) for n in dominant_count.values())) if dominant else 0
    chosen: list[int] = []
    while pool and len(chosen) < payload.limit:
        selectable = [row for row in pool if used_artists[row[1]] < 2]
        if not selectable:
            break
        if dominant and 0 < quota - used_language[dominant] >= payload.limit - len(chosen):
            selectable = [row for row in selectable if row[4] == dominant] or selectable

        def order(row):
            index, artist, features, affinity, lang, near = row
            style_cost = max((used_styles[field] for field in features if field.startswith("style:")), default=0)
            language_fit = .13 * language[lang] if lang != "unknown" else 0
            return (affinity + language_fit - .24 * used_artists[artist] - .035 * style_cost, near * .01, -index)

        best = max(selectable, key=order)
        pool.remove(best)
        chosen.append(best[0])
        used_artists[best[1]] += 1
        used_styles.update(field for field in best[2] if field.startswith("style:"))
        used_language[best[4]] += 1
    return {"indices": chosen, "personalized": has_affinity}
