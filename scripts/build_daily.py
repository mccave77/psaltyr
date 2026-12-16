#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Ежедневная сборка текста кафизмы.
Запускается вручную или через GitHub Actions (cron):
  python scripts/build_daily.py
Создаёт data/latest.json с текстом чтения на сегодня.
"""
import json
import re
import sys
import urllib.request
from datetime import datetime, timezone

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


def fetch(url, retries=3):
    last = None
    for _ in range(retries):
        try:
            req = urllib.request.Request(url, headers=UA)
            return urllib.request.urlopen(req, timeout=60).read().decode("utf-8", "replace")
        except Exception as e:
            last = e
    raise RuntimeError(f"не удалось скачать {url}: {last}")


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


def slavonic_fetch(lo, hi):
    html = fetch(f"https://azbyka.ru/biblia/?Ps.{lo}-{hi}&utfcs")
    verses = re.findall(
        r'data-lang="utfcs"\s+data-chapter="(\d+)"\s+data-line="(\d+)"[^>]*>(.*?)</div>',
        html, re.S)
    slav = {}
    for ch, ln, txt in verses:
        txt = re.sub(r"<[^>]+>", "", txt)
        txt = re.sub(r"\s+", " ", txt).strip()
        slav.setdefault(int(ch), []).append((int(ln), txt))
    for ch in slav:
        slav[ch].sort()
    return slav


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


def slavonic_psalm_lines(slav, n):
    """Строки псалма как в приложении «Псалтирь»: заголовок с арабским номером,
    надписание красным (если есть), стихи с номерами славянскими цифрами.
    Если у псалма нет надписания в строке 0, а первый «стих» — короткая строка
    на запятую (Въ конецъ, ѱаломъ дв҃дꙋ,), это надписание: снимаем с него номер
    и сдвигаем нумерацию стихов на единицу."""
    rows = list(slav.get(n, []))
    zero = next((t for ln, t in rows if ln == 0), "")
    over = ""
    if not zero:
        first = next((t for ln, t in rows if ln > 0), "")
        if first and len(first) <= 60 and first.endswith(","):
            over = first
    lines = [f"Псаломъ {n}"]
    if over:
        lines.append(over)
    for ln, txt in rows:
        if over and ln == 1:
            continue
        if ln == 0:
            if txt:
                lines.append(txt)  # надписание из строки 0
            continue
        lines.append(slavonic_number(ln - 1 if over else ln) + " " + txt)
    return lines


LIVING_HDR = ("Милосердный Господи, да будет воля Твоя Святая, хотящая всем спастися "
              "и в разум истины прийти. Спаси и помилуй рабов Твоих:")
LIVING_PRAYER = ("и всех заповедавших нам молитися о них. Подаждь нам, Господи, душевный мир "
                 "и телесное здравие, прости всякое согрешение, вольное и невольное, огради "
                 "от врагов видимых и невидимых, малодушных укрепи, заблудших обрати, всех же нас "
                 "утверди в любви Твоей, да пребудем с Тобой во веки.")
DECEASED_HDR = ("Помяни, Господи, Боже наш, в вере и надежди живота вечнаго преставльшихся "
                "рабов Твоих, братий и сестер наших:")
DECEASED_PRAYER = ("и яко Благ и Человеколюбец отпущаяй грехи и потребляяй неправды, ослаби, "
                   "остави и прости вся вольная их согрешения и невольная, избави их вечная муки "
                   "и огня геенскаго и даруй им причастие и наслаждение вечных Твоих благих, "
                   "уготованных любящим Тя: аще бо и согрешиша, но не отступиша от Тебе, "
                   "и несумненно во Отца и Сына и Святаго Духа, Бога Тя в Троице славимаго "
                   "вероваша, и Единицу в Троице и Троицу во Единстве, православно даже "
                   "до последняго своего издыхания исповедаша.")
DECEASED_PRAYER_2 = ("Темже милостив тем буди, и веру, яже в Тя вместо дел вмени, и со святыми "
                     "Твоими, яко Щедр, упокой: несть бо человека, иже поживет и не согрешит. "
                     "Но Ты Един еси кроме всякаго греха, и правда Твоя, правда во веки, "
                     "и Ты еси Един Бог милостей и щедрот, и человеколюбия, и Тебе славу "
                     "возсылаем, Отцу и Сыну и Святому Духу, ныне и присно и во веки веков.")


def build():
    main_html = fetch(HRAM_MAIN)
    km = re.search(re.escape(READER) + r".{0,400}?kathisma=(\d+)", main_html, re.S)
    if not km:
        raise RuntimeError(f"строка читателя «{READER}» не найдена на главной странице")
    kathisma = int(km.group(1))

    text_only = re.sub(r"<[^>]+>", " ", main_html)
    dm = re.search(r"(Понедельник|Вторник|Среда|Четверг|Пятница|Суббота|Воскресенье),"
                   r"\s*\d{1,2}\s+\S+\s+\d{4}\s+г\.", text_only)
    date_str = dm.group(0).strip() if dm else ""

    blocks = to_blocks(fetch(HRAM_KATH + str(kathisma)))
    start = end = None
    for i, b in enumerate(blocks):
        joined = " ".join(b)
        if start is None and "Приидите, поклонимся" in joined:
            start = i
        if "Найдите нас" in joined:
            end = i
            break
    content = blocks[start:end]

    lo, hi = KATHISMA_PSLMS[kathisma]
    slav = slavonic_fetch(lo, hi)

    result, replaced = [], set()
    for b in content:
        m = re.fullmatch(r"Псаломъ (\d+)", b[0])
        if m and len(b) >= 10:
            nums = [int(x) for x in re.findall(r"^\s*Псаломъ (\d+)\s*$", "\n".join(b), re.M)]
            if nums and all(n in slav for n in nums):
                nb = []
                for n in nums:
                    nb.extend(slavonic_psalm_lines(slav, n))
                    nb.append("")
                nb.pop()
                result.append(nb)
                replaced.update(nums)
                continue
        result.append(b)

    out = [date_str,
           f"Кафизма {KATHISMA_WORDS[kathisma]}",
           f"(псалмы {', '.join(str(x) for x in range(lo, hi + 1))})", ""]
    # списки и молитвы уже в каркасе сайта — дубли не вставляем
    for b in result:
        out.extend(b)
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


def main():
    payload = build()
    import os
    os.makedirs("data", exist_ok=True)
    with open("data/latest.json", "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=1)
    # контрольные проверки
    assert payload["psalms_replaced"], "псалмы не заменены — что-то изменилось на сайте"
    print(f"OK: {payload['date']}, кафизма {payload['kathisma']}, "
          f"псалмы {payload['psalms_replaced']}, {len(payload['text'])} знаков")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"ОШИБКА: {e}", file=sys.stderr)
        sys.exit(1)
