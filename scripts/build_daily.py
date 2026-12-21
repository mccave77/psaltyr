#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Ежедневная сборка текста кафизмы.
Запускается вручную или через GitHub Actions (cron):
  python scripts/build_daily.py
Создаёт data/latest.json с текстом чтения на сегодня.

Славянский текст псалмов берётся из локального slavonic.js (все 150 псалмов,
дословно совпадают с azbyka.ru), поэтому azbyka не запрашивается — он
недоступен с раннеров GitHub Actions (403 для IP дата-центров).

Если сайт храма ещё показывает вчерашнее расписание, скрипт завершается
успешно и не трогает data/latest.json (прежние данные сохраняются).
"""
import html as html_mod
import json
import os
import re
import sys
import time
import urllib.request
from datetime import date, datetime, timedelta, timezone

READER = "Маккавеев"  # фрагмент вашей строки в расписании (фамилия)

HRAM_MAIN = "https://hram-petr-fevronia.ru/psalms/"
HRAM_KATH = "https://hram-petr-fevronia.ru/psalms/kathisma/?kathisma="

KATHISMA_PSLMS = {
    1: (1, 8), 2: (9, 16), 3: (17, 23), 4: (24, 31), 5: (32, 36), 6: (37, 45),
    7: (46, 54), 8: (55, 63), 9: (64, 69), 10: (70, 76), 11: (77, 84),
    12: (85, 90), 13: (91, 100), 14: (101, 104), 15: (105, 108), 16: (109, 117),
    17: (118, 118), 18: (119, 133), 19: (134, 142), 20: (143, 150),
}

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"}

KATHISMA_WORDS = {
    1: "первая", 2: "вторая", 3: "третья", 4: "четвёртая", 5: "пятая",
    6: "шестая", 7: "седьмая", 8: "восьмая", 9: "девятая", 10: "десятая",
    11: "одиннадцатая", 12: "двенадцатая", 13: "тринадцатая", 14: "четырнадцатая",
    15: "пятнадцатая", 16: "шестнадцатая", 17: "семнадцатая", 18: "восемнадцатая",
    19: "девятнадцатая", 20: "двадцатая",
}

WEEKDAYS = ["Понедельник", "Вторник", "Среда", "Четверг",
            "Пятница", "Суббота", "Воскресенье"]
MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня",
              "июля", "августа", "сентября", "октября", "ноября", "декабря"]
MONTH_INDEX = {name: i + 1 for i, name in enumerate(MONTHS_GEN)}


class SiteNotUpdated(Exception):
    """Сайт храма ещё показывает расписание за другой день."""


class SiteProblem(RuntimeError):
    """Вёрстка или содержимое сайта храма изменились — прочитать данные нельзя."""


class FetchError(RuntimeError):
    """Сайт храма недоступен по сети."""


def write_status(status, detail=""):
    """Пишет data/status.json — по нему приложение понимает, почему обновление не работает."""
    out_path = os.path.join("data", "status.json")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    payload = {
        "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "status": status,
        "date": moscow_today().isoformat(),
        "detail": detail,
    }
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=1)
    print(f"СТАТУС: {status}" + (f" — {detail}" if detail else ""))


def fetch(url, retries=3):
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=UA)
            return urllib.request.urlopen(req, timeout=60).read().decode("utf-8", "replace")
        except Exception as e:
            last = e
            if attempt + 1 < retries:
                time.sleep(3)
    raise FetchError(f"не удалось скачать {url}: {last}")


def moscow_today():
    return datetime.now(timezone(timedelta(hours=3))).date()


def parse_russian_date(s):
    m = re.match(r"([А-ЯЁа-яё]+),\s*(\d{1,2})\s+([а-яё]+)\s+(\d{4})\s*г?", s.strip())
    if not m:
        raise SiteProblem(f"не удалось разобрать дату с сайта: «{s}»")
    month = MONTH_INDEX.get(m.group(3).lower())
    if month is None:
        raise SiteProblem(f"неизвестное название месяца на сайте: «{m.group(3)}»")
    return date(int(m.group(4)), month, int(m.group(2)))


def to_blocks(html):
    body = html[html.find("<body"):]
    body = re.sub(r"<script.*?</script>", " ", body, flags=re.S)
    body = re.sub(r"<style.*?</style>", " ", body, flags=re.S)
    t = re.sub(r"<br\s*/?>", "\n", body, flags=re.I)
    t = re.sub(r"</p>|</div>|</h[1-6]>", "\n\n", t, flags=re.I)
    t = re.sub(r"</td>|</li>", "\n", t, flags=re.I)
    t = re.sub(r"<[^>]+>", "", t)
    t = t.replace("&nbsp;", " ")
    blocks, cur = [], []
    for raw in t.split("\n"):
        line = raw.replace("\u00a0", " ").strip()
        if line == "":
            if cur:
                blocks.append(cur)
                cur = []
        else:
            cur.append(line)
    if cur:
        blocks.append(cur)
    return blocks


ABBREV = ("патр.", "еп.", "прот.", "архим.", "иер.", "отр.", "мл.", "бол.",
          "мон.", "схимон.", "игум.", "воина")
NAME_STOP = ("и всех заповедавших", "Подаждь", "Псалтирь", "и яко Благ",
             "Темже", "Трисвятое", "Милосердный Господи", "Помяни, Господи")


def is_name(line):
    if not line or line.rstrip().endswith(":") or re.search(r"\d", line):
        return False
    if any(k in line for k in NAME_STOP):
        return False
    if not re.search(r"[А-ЯЁа-яё]", line):
        return False
    if len(line) > 60:
        return False
    if any(a in line for a in ABBREV) or "со чад" in line:
        return True
    words = line.split()
    return 1 <= len(words) <= 5 and not line[0].islower()


def cut_line(line, marker):
    i = line.find(marker)
    return line[:i].rstrip() if i != -1 else line


def collect_list_blocks(blocks):
    result = []
    for block in blocks:
        nb, ended = [], False
        for raw in block:
            line = cut_line(cut_line(raw, "и всех заповедавших"), "и яко Благ")
            if "и всех заповедавших" in raw or "и яко Благ" in raw:
                if is_name(line):
                    nb.append(line)
                ended = True
                break
            if is_name(line):
                nb.append(line)
        if nb:
            result.append(nb)
        if ended:
            break
    return result


def find_lists(content):
    living, deceased = [], []
    for i, block in enumerate(content):
        head = " ".join(block)
        if any(re.search(r"Спаси и помилуй рабов Твоих\s*:", l) for l in block):
            if len(living) < 2:
                lst = collect_list_blocks(content[i:])
                if lst:
                    living.append(lst[0])
        elif "преставльшихся рабов Твоих" in head and not deceased:
            lst = collect_list_blocks(content[i:])
            if lst:
                deceased = lst[0]
    return {"living": living, "deceased": deceased}


def load_slavonic():
    """Читает slavonic.js из корня репозитория и возвращает
    {номер псалма: [(строка, текст), ...]}.
    В файле псалмы сгруппированы по кафизмам: {кафизма: {псалом: [[ln, txt], ...]}}.
    Формат строк совпадает с тем, что раньше отдавал azbyka.ru, поэтому
    дальнейшая логика не меняется."""
    candidates = [
        os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "slavonic.js"),
        os.path.abspath("slavonic.js"),
    ]
    path = next((p for p in candidates if os.path.exists(p)), None)
    if path is None:
        raise RuntimeError("не найден slavonic.js в корне репозитория")
    with open(path, encoding="utf-8") as f:
        raw = f.read()
    m = re.search(r"SLAVONIC_PSLMS\s*=\s*(\{.*\})", raw, re.S)
    if not m:
        raise RuntimeError("не удалось разобрать slavonic.js")
    data = json.loads(m.group(1))
    psalms = {}
    for kath, ps in data.items():
        for num, rows in ps.items():
            psalms[int(num)] = sorted((int(ln), txt) for ln, txt in rows)
    missing = [n for n in range(1, 151) if n not in psalms]
    if missing:
        raise RuntimeError(f"в slavonic.js нет псалмов: {missing}")
    return psalms


TITLO = "҃"  # надстрочное титло для буквенных цифр


def slavonic_number(n):
    """Церковнославянская цифра с титлом: 1 -> а҃, 12 -> в҃і, 85 -> п҃е҃."""
    units = ("а", "в", "г", "д", "є", "ѕ", "з", "и", "ѳ")
    tens = ("і", "к", "л", "м", "н", "ѯ", "о", "п", "ч")
    hundreds = ("р", "с", "т", "у", "ф", "х", "ѱ", "ѡ")
    s = ""
    if n >= 100:
        s += hundreds[n // 100 - 1]
    r = n % 100
    if r > 0:
        if r < 10:
            s += units[r - 1]
        elif 10 < r < 20:
            s += units[r - 11] + "і"
        else:
            s += tens[r // 10 - 1]
            if r % 10:
                s += units[r % 10 - 1]
    return s + TITLO


# Надписания псалмов по эталону azbyka (span.cyn — «слова, добавленные переводчиками»). У 66
# псалмов надписание занимает в данных отдельную строку 1 (у 50/51/53/59 — строки 1–2): снимаем
# с него номер и сдвигаем нумерацию стихов. У 42/70/104 оно приклеено к началу первой строки
# перед стихом 1 — разделяем на отдельную строку.
PS_OVERLINE_LINES = {3: 1, 4: 1, 5: 1, 6: 1, 7: 1, 8: 1, 9: 1, 11: 1, 12: 1, 17: 1, 18: 1, 19: 1, 20: 1, 21: 1, 29: 1, 30: 1, 33: 1, 35: 1, 37: 1, 38: 1, 39: 1, 40: 1, 41: 1, 43: 1, 44: 1, 45: 1, 46: 1, 47: 1, 48: 1, 50: 2, 51: 2, 52: 1, 53: 2, 54: 1, 55: 1, 56: 1, 57: 1, 58: 1, 59: 2, 60: 1, 61: 1, 62: 1, 63: 1, 64: 1, 65: 1, 66: 1, 67: 1, 68: 1, 69: 1, 74: 1, 75: 1, 76: 1, 79: 1, 80: 1, 82: 1, 83: 1, 84: 1, 86: 1, 87: 1, 88: 1, 89: 1, 91: 1, 101: 1, 107: 1, 139: 1, 141: 1}
PS_OVERLINE_INLINE = {
    42: "Ѱало́мъ дв҃дꙋ, не надпи́санъ ᲂу҆ є҆врє́й,",
    70: "Дв҃дꙋ ѱало́мъ, сынѡ́въ і҆ѡнада́вовыхъ и҆ пе́рвыхъ плѣ́ньшихсѧ, не надпи́санъ ᲂу҆ є҆врє́й,",
    104: "(А҆ллилꙋ́їа.)",
}

def slavonic_psalm_lines(slav, n, start=None, end=None, with_overline=True):
    """Строки псалма как в приложении «Псалтирь»: заголовок с арабским номером,
    надписание красным (если есть), стихи с номерами славянскими цифрами.
    start/end — диапазон номеров стихов (для многочастных псалмов, кафизма 17);
    with_overline=False — статья без надписания (оно ставится только в первой статье)."""
    rows = list(slav.get(n, []))
    lines = [f"Псаломъ {n}"]
    k = PS_OVERLINE_LINES.get(n, 0)  # сколько строк данных занято надписанием
    if with_overline:
        zero = next((t for ln, t in rows if ln == 0), "")
        if zero:
            lines.append(zero)  # надписание из строки 0
        if k:
            lines.append(" ".join(t for ln, t in rows if 1 <= ln <= k))
    inline = PS_OVERLINE_INLINE.get(n)
    rest = []
    for ln, txt in rows:
        if ln == 0 or (k and ln <= k):
            continue
        if inline and txt.startswith(inline):
            if with_overline:
                lines.append(inline)  # надписание из первой строки — отдельной строкой
            rest.append((ln, txt[len(inline):]))
            inline = None
            continue
        rest.append((ln, txt))
    for ln, txt in rest:
        if start is not None and not start <= ln - k <= end:
            continue
        lines.append(slavonic_number(ln - k) + " " + txt)
    return lines


def build():
    main_html = fetch(HRAM_MAIN)
    km = re.search(re.escape(READER) + r".{0,400}?kathisma=(\d+)", main_html, re.S)
    if not km:
        raise SiteProblem(f"строка читателя «{READER}» не найдена на главной странице")
    kathisma = int(km.group(1))
    if kathisma not in KATHISMA_PSLMS:
        raise SiteProblem(f"сайт показал кафизму {kathisma}, вне диапазона 1–20")

    text_only = re.sub(r"<[^>]+>", " ", main_html)
    dm = re.search(r"(Понедельник|Вторник|Среда|Четверг|Пятница|Суббота|Воскресенье),"
                   r"\s*\d{1,2}\s+\S+\s+\d{4}\s+г\.", text_only)
    if not dm:
        raise SiteProblem("дата чтения не найдена на главной странице храма")
    date_str = dm.group(0).strip()
    site_date = parse_russian_date(date_str)
    if site_date != moscow_today():
        raise SiteNotUpdated(
            f"сайт показывает «{date_str}», а сегодня {moscow_today().isoformat()} — "
            f"расписание ещё не обновлено, файл не трогаем")

    blocks = to_blocks(fetch(HRAM_KATH + str(kathisma)))
    start = end = None
    for i, b in enumerate(blocks):
        joined = " ".join(b)
        if start is None and "Приидите, поклонимся" in joined:
            start = i
        if "Найдите нас" in joined:
            end = i
            break
    if start is None:
        raise SiteProblem("на странице кафизмы не найдено начало текста («Приидите, поклонимся»)")
    content = blocks[start:end]

    lo, hi = KATHISMA_PSLMS[kathisma]
    slav = load_slavonic()
    for n in range(lo, hi + 1):
        if n not in slav:
            raise RuntimeError(f"в slavonic.js нет псалма {n}")

    result, replaced = [], set()
    # Многочастные псалмы: один псалом встречается в кафизме несколько раз статьями
    # (кафизма 17 — псалом 118 в трёх статьях со славами и молитвами между ними).
    # Славянские стихи распределяем по статьям в порядке следования, по числу стихов
    # в каждой статье сайта; надписание — только в первой статье.
    parts_by_num = {}
    for idx, b in enumerate(content):
        if re.fullmatch(r"Псаломъ (\d+)", b[0]) and len(b) >= 10 \
                and sum(1 for x in b if re.fullmatch(r"Псаломъ (\d+)", x)) == 1:
            parts_by_num.setdefault(int(b[0].split()[1]), []).append(idx)
    ranges, part_pos = {}, {}
    for n, idxs in parts_by_num.items():
        if len(idxs) <= 1:
            continue
        k = PS_OVERLINE_LINES.get(n, 0)
        total = sum(1 for ln, _ in slav[n] if ln != 0 and not (k and ln <= k))
        counts = [len(content[i]) - 1 for i in idxs]
        if sum(counts) != total:
            raise SiteProblem(
                f"статьи псалма {n} не сходятся с текстом: на сайте {sum(counts)} строк, "
                f"в славянском тексте {total} стихов")
        rng, s = [], 0
        for c in counts:
            rng.append((s + 1, s + c))
            s += c
        ranges[n] = rng
    for b in content:
        m = re.fullmatch(r"Псаломъ (\d+)", b[0])
        if m and len(b) >= 10:
            nums = [int(x) for x in re.findall(r"^\s*Псаломъ (\d+)\s*$", "\n".join(b), re.M)]
            if nums and all(n in slav for n in nums):
                if len(nums) == 1 and ranges.get(nums[0]):
                    n = nums[0]
                    pos = part_pos.get(n, 0)
                    part_pos[n] = pos + 1
                    a, z = ranges[n][pos]
                    result.append(slavonic_psalm_lines(slav, n, a, z, with_overline=(pos == 0)))
                    replaced.add(n)
                    continue
                nb = []
                for n in nums:
                    nb.extend(slavonic_psalm_lines(slav, n))
                    nb.append("")
                nb.pop()
                result.append(nb)
                replaced.update(nums)
                continue
        result.append(b)

    # «Кафизма N» — заголовок отдельным блоком в начале текста (с пустой строкой-разделителем);
    # слово «Псалтирь» перед блоками псалмов не пишем
    out = [f"Кафизма {KATHISMA_WORDS[kathisma]}", ""]
    for b in result:
        lines = [l for l in b if l.strip() != "Псалтирь"]
        if not lines:
            continue
        out.extend(lines)
        out.append("")

    text = "\n".join(out)
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "date": date_str,
        "kathisma": kathisma,
        "psalms": [lo, hi],
        "reader": READER,
        "psalms_replaced": sorted(replaced),
        "text": text,
    }


RULES_SOURCES = [
    ("utro", "Утренние молитвы",
     "https://azbyka.ru/molitvoslov/molitvy-utrennie-bez-tolkovanij.html"),
    ("vecher", "Молитвы на сон грядущим",
     "https://azbyka.ru/molitvoslov/molitvy-na-son-gryadushhim-bez-tolkovanij.html"),
]


def _rule_text(x):
    x = re.sub(r"<a[^>]*>\s*\[\d+\]\s*</a>", "", x)
    x = re.sub(r"<[^>]+>", "", x)
    x = html_mod.unescape(x).replace("\u00a0", " ")
    x = re.sub(r"\s+", " ", x).strip()
    return x


def build_rules_file(name, title, url):
    """Раз разбирает страницу молитовслова азбуки в data/<name>.json.

    Правила статичны: если сеть недоступна или разбор не удался — старый файл
    сохраняется; при неизменившемся содержимом файл не перезаписывается
    (крон не создаёт пустых коммитов).
    """
    html_src = fetch(url)
    start = html_src.find('<section class="type-male">')
    if start == -1:
        raise SiteProblem(f"азбука {name}: не найдена основная секция")
    end = len(html_src)
    for marker in ['<div class="comments', '<footer', 'id="comments"',
                   'class="footer', 'id="footer']:
        j = html_src.find(marker, start)
        if j != -1:
            end = min(end, j)
    html_src = html_src[start:end]
    # вступительная ремарка идёт сразу после <section> без открывающего <p>
    html_src = re.sub(r'(<section class="type-male">)\s*<br\s*/?>', r"\1<p>", html_src)
    blocks = []
    for m in re.finditer(
            r'<h[2-4][^>]*>([\s\S]*?)</h[2-4]>|<p(?:\s+class="([^"]*)")?>([\s\S]*?)</p>',
            html_src):
        if m.group(1) is not None:
            t, cls, inner = "h", None, m.group(1)
        else:
            t, cls, inner = "p", m.group(2) or "", m.group(3)
        text = _rule_text(inner)
        if not text:
            continue
        if t == "h":
            text = re.sub(r"\s*[А-ЯЁа-яёA-Za-z0-9]{1,4}\.\d+:\d+\s*\)\s*$", "", text)
            text = re.sub(r"\s*\(\s*$", "", text).strip()
            kind = None
            if re.match(r"^Молитва о живых\b", text):
                kind = "lives"
            elif re.match(r"^Молитва об? ?усопших\b", text):
                kind = "repose"
            blocks.append({"t": "h", "x": text, "kind": kind})
        else:
            if cls == "translate":
                continue
            if re.match(r"^Примечание См\.", text):
                continue
            blocks.append({"t": "p" if cls == "paint" else "note", "x": text})
    # рекламный хвост азбуки
    for i, b in enumerate(blocks):
        if b["t"] == "h" and "Рекомендуем" in b["x"]:
            blocks = blocks[:i]
            break
    # мужской/женский вариант на одной странице: второй раз открывается «Во и́мя Отца́»
    openers = [i for i, b in enumerate(blocks)
               if b["t"] == "p" and b["x"].startswith("Во и́мя Отца́")]
    if len(openers) >= 2:
        blocks = blocks[:openers[1]]
    # подстрочные сноски и пояснения азбуки в хвосте — не часть последования
    def _drop_tail_note(b):
        if b["t"] != "note":
            return False
        x = b["x"]
        return (x.startswith("Выделенные от основного текста")
                or x.startswith("В молитвословах и богослужебных книгах")
                or x.startswith("В церковнославянском языке нет звука")
                or x.startswith("В Православном молитвослове")
                or x == "Примечание"
                or x.startswith("См. Что есть"))
    blocks = [b for b in blocks if not _drop_tail_note(b)]
    # молитвы с местами для имён: следующая молитва после заголовка
    for i, b in enumerate(blocks):
        if b["t"] == "h" and b.get("kind"):
            for j in range(i + 1, len(blocks)):
                if blocks[j]["t"] == "p":
                    orig = blocks[j]["x"]
                    x = re.sub(r"\s*\((?:и́|и)мя\)", "", orig).strip()
                    blocks[j] = {"t": b["kind"], "x": x, "alt": orig}
                    b["kind"] = None
                    break
    if not blocks or not any(b["t"] in ("h", "p") for b in blocks):
        raise SiteProblem(f"азбука {name}: пустой разбор")
    data = {
        "title": title,
        "source": url.replace("https://", ""),
        "generated": moscow_today().isoformat(),
        "blocks": blocks,
    }
    out_path = os.path.join("data", name + ".json")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    payload = json.dumps(data, ensure_ascii=False, indent=1)
    if os.path.exists(out_path):
        try:
            with open(out_path, encoding="utf-8") as f:
                if f.read() == payload:
                    print(f"ПРАВИЛА {name}: без изменений")
                    return True
        except Exception:
            pass  # повреждённый старый файл — перезаписываем
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(payload)
    n_slots = sum(1 for b in blocks if b["t"] in ("lives", "repose"))
    print(f"ПРАВИЛА {name}: обновлено, блоков {len(blocks)}, слотов имён {n_slots}")
    return True


def gen_rules():
    for name, title, url in RULES_SOURCES:
        try:
            build_rules_file(name, title, url)
        except (FetchError, SiteProblem) as e:
            print(f"ПРАВИЛА {name}: пропуск — {e}")
        except Exception as e:
            print(f"ПРАВИЛА {name}: пропуск — {e}")


def main():
    gen_rules()
    try:
        payload = build()
        if not payload["psalms_replaced"]:
            raise SiteProblem("псалмы не заменены — структура страницы кафизмы не распознана")
    except SiteNotUpdated as e:
        print(f"ПРОПУСК: {e}")
        write_status("ok", "сайт ещё показывает вчерашнее расписание — это норма")
        return
    except FetchError as e:
        print(f"ОШИБКА: {e}", file=sys.stderr)
        write_status("site_unreachable", str(e))
        return
    except SiteProblem as e:
        print(f"ОШИБКА: {e}", file=sys.stderr)
        write_status("site_changed", str(e))
        return
    out_path = os.path.join("data", "latest.json")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    if os.path.exists(out_path):
        try:
            with open(out_path, encoding="utf-8") as f:
                old = json.load(f)
            if old.get("text") == payload["text"] and old.get("date") == payload["date"]:
                print(f"БЕЗ ИЗМЕНЕНИЙ: данные на сегодня уже актуальны ({payload['date']})")
                write_status("ok", f"данные актуальны ({payload['date']})")
                return
        except Exception:
            pass  # повреждённый/неожиданный старый файл — просто перезаписываем
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=1)
    write_status("ok", f"{payload['date']}, кафизма {payload['kathisma']}")
    print(f"OK: {payload['date']}, кафизма {payload['kathisma']}, "
          f"псалмы {payload['psalms_replaced']}, {len(payload['text'])} знаков")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"ОШИБКА: {e}", file=sys.stderr)
        sys.exit(1)
