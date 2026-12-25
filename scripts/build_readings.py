# -*- coding: utf-8 -*-
"""Генератор данных «Чтения дня» (Евангелие и Апостол по зачалам) для Псалтири.

Запускается ВРУЧНУЮ на обычном компьютере (не в GitHub Actions): azbyka.ru
отдаёт 403 на IP дата-центров, поэтому cron daily-update эти данные не тянет.
Данные помесячные: data/readings-YYYY-MM.json — приложение запрашивает файл
текущего месяца (data/readings-<год>-<месяц>.json), в декабре — декабрьский.

Использование:
    python3 scripts/build_readings.py                # текущий год целиком (с 1 января)
    python3 scripts/build_readings.py 2026-12-25 2027-12-31   # произвольный диапазон

После генерации закоммитьте data/readings-*.json в репозиторий — Pages
обновится автоматически, приложение начнёт находить новые дни.
"""
import json
import os
import re
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, timedelta

BASE = "https://azbyka.ru/biblia/days/"
EV = {"Mt", "Mk", "Lk", "Jn"}            # Евангелия
VT = {"Gen", "Is", "Ezek", "Joel", "Mal", "Prov", "Solom"}  # ветхозаветные чтения


def get(url, tries=5):
    last = None
    for a in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read().decode("utf-8", "replace")
        except Exception as e:
            last = e
            time.sleep(2 + 2 * a)
    raise last


def unesc(s):
    for a, b in (("&nbsp;", " "), ("&amp;", "&"), ("&ndash;", "–"), ("&mdash;", "—"),
                 ("&laquo;", "«"), ("&raquo;", "»")):
        s = s.replace(a, b)
    return s


def strip_tags(s):
    return re.sub(r"\s+", " ", unesc(re.sub(r"<[^>]+>", "", s))).strip()


def clean_verse(txt):
    txt = re.sub(r'\[<span class="zachala">.*?</span>\]', "", txt, flags=re.S)
    txt = re.sub(r'<span class="zachala">.*?</span>', "", txt, flags=re.S)
    txt = re.sub(r"<[^>]+>", "", txt)
    txt = re.sub(r"\s+", " ", unesc(txt)).strip()
    return re.sub(r"^\[\s*\]\s*", "", txt)


def kind(slug):
    return "ev" if slug in EV else ("vt" if slug in VT else "ap")


def parse_day(raw):
    h = raw
    day = {"subtitle": [], "sections": []}
    ms = re.search(r'class="subtitle">(.*?)</div>\s*</div>', h, re.S)
    if not ms:
        raise RuntimeError("нет блока со списком чтений")
    for p in re.findall(r"<p>(.*?)</p>", ms.group(1), re.S):
        t = strip_tags(p)
        if t:
            day["subtitle"].append(t)
    ids = [(int(m.group(1)), m.start()) for m in re.finditer(r'id="reading-(\d+)"', h)]
    if not ids:
        raise RuntimeError("нет секций чтений")
    for i, (n, pos) in enumerate(ids):
        end = ids[i + 1][1] if i + 1 < len(ids) else h.find("</body>")
        seg = h[pos:end]
        mb = re.search(r"<h2>\s*(.*?)\s*<br>", seg, re.S)
        book = strip_tags(mb.group(1)) if mb else ""
        refs = [strip_tags(x) for x in re.findall(r'class="h2-subtitle">\s*(.*?)\s*</span>', seg, re.S)]
        verses = []
        for vm in re.finditer(
                r'<div\s+data-lang="r"\s+data-chapter="(\d+)"\s+data-line="(\d+)"[^>]*class="verse[^"]*">(.*?)</div>',
                seg, re.S):
            ch, ln, txt = int(vm.group(1)), int(vm.group(2)), clean_verse(vm.group(3))
            if txt:
                verses.append([ch, ln, txt])
        mslug = re.search(r'data-book-slug="([^"]+)"', seg)
        if not book or not refs or not verses:
            raise RuntimeError(f"секция {n}: book={book!r} refs={refs} verses={len(verses)}")
        day["sections"].append({"b": book, "r": refs, "k": kind(mslug.group(1)) if mslug else "ap", "v": verses})
    return day


def build(d1, d2, outdir="data"):
    os.makedirs(outdir, exist_ok=True)
    months = {}
    fails = []
    d = d1
    dates = []
    while d <= d2:
        dates.append(d.isoformat())
        d += timedelta(days=1)
    print(f"Диапазон: {dates[0]} … {dates[-1]}, дней: {len(dates)}")

    def fetch(ds):
        return ds, get(BASE + ds)

    raws = {}
    done = 0
    with ThreadPoolExecutor(max_workers=8) as ex:
        futs = {ex.submit(fetch, ds): ds for ds in dates}
        for fu in as_completed(futs):
            ds = futs[fu]
            try:
                raws[ds] = fu.result()
            except Exception as e:
                fails.append((ds, str(e)[:100]))
            done += 1
            if done % 50 == 0:
                print(f"  скачано {done}/{len(dates)}")
    if fails:
        print("Ошибки скачивания:", fails)
        return False

    for ds in dates:
        raw = raws[ds]
        try:
            day = parse_day(raw)
        except Exception as e:
            print(f"ОШИБКА разбора {ds}: {e}")
            return False
        obj = {"s": day["subtitle"],
               "sec": day["sections"]}
        months.setdefault(ds[:7], {})[ds] = obj

    for mk in sorted(months):
        days = months[mk]
        data = {"month": mk, "generated": date.today().isoformat(), "source": "azbyka.ru/biblia/days",
                "from": min(days), "to": max(days), "days": {}}
        for ds in sorted(days):
            data["days"][ds] = days[ds]
        path = os.path.join(outdir, f"readings-{mk}.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
        print(f"  {path}: {len(days)} дней, {os.path.getsize(path)} байт")
    return True


def main():
    today = date.today()
    if len(sys.argv) == 3:
        d1, d2 = date.fromisoformat(sys.argv[1]), date.fromisoformat(sys.argv[2])
    elif len(sys.argv) == 2:
        y = int(sys.argv[1])
        d1, d2 = date(y, 1, 1), date(y, 12, 31)
    else:
        # по умолчанию: весь текущий год + декабрь предыдущего (конец предыдущего цикла)
        d1, d2 = date(today.year - 1, 12, 1), date(today.year, 12, 31)
    ok = build(d1, d2)
    if not ok:
        print("Есть ошибки — файлы не перезаписаны полностью.")
        sys.exit(1)
    print("Готово. Закоммитьте data/readings-*.json в репозиторий.")


if __name__ == "__main__":
    main()
