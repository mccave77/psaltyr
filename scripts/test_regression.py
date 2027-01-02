#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Регрессионные проверки стабильности сборки «Псалтирь».

Запуск из корня репозитория:  python3 scripts/test_regression.py
В CI — .github/workflows/regression.yml (push в main + вручную).
Код возврата 0 — все проверки пройдены.

v12.9.13 (01.01.2027): икон-кнопки .ib (книжка/стрелка/VK), галочка прочтения в меню убрана, прогресс под кафизмой.
v12.9.14.1 (01.01.2027): имена слушания листаются колонками как кафизма (без flow-view),
скролл-листенер не помечает «прочитано» в постраничном режиме (иначе ломалось «Продолжить со страницы»).
v12.9.14.2 (01.01.2027): резюме «Продолжить со страницы» больше не зависит от отметки «прочитано» —
ложная дневная отметка из старой версии держала резюме выключенным весь день.
v12.9.15 (02.01.2027): фоновое воспроизведение при блокировке экрана — MediaSession,
предзагрузка следующего трека очереди, повторы play(), сторож замершего вывода,
автоперезапуск при возврате на экран.
v12.9.16 (02.01.2027): первое нажатие запуска аудио автоскачивает все псалмы и молитвы
tекущего дня в фоне (через service worker в кэш), с прогрессом на строке офлайна.
v12.9.17 (02.01.2027): треки очереди целиком в памяти (blob) — фоновое воспроизведение
без обращения к сети, звук не пропадает при блокировке экрана после ~5–10 c.
Флаг в полёте el.__blobP против дублирования загрузок.
v12.9.18 (02.01.2027): блок слушания — один непрерывный поток из объединённого blob
(в фоне Chrome теряет вывод звука при смене источника); сторож ловит застывшее время
без условия readyState; при погашенном экране каждые 20 c переподключается вывод
(пауза→пуск — эквивалент ручной паузы/пуска); метаданные MediaSession переключаются
по времени на границах треков блока, next/prev в сессии — перематывают на границы.
v12.9.19 (02.01.2027): старт блока без подмены источника у играющего трека (исчез слышимый
повтор начала 1–2 c); восстановление позиции при подмене — тройной страховкой
(loadedmetadata + canplay + отложенная проверка); реатач вывода в фоне — только первые 60 c
после смены источника и в цепочке без потока (периодический реатач единого потока слышен
как заминка); сторож требует две подряд заминки (8 c), однократная буферная не дёргает звук.
v12.9.20 (02.01.2027): устройство — play() ещё в полёте, когда подмена ставит паузу:
обещание отклоняется (AbortError), и обработчик через 1,5 c перезагружал источник —
звук играл «заново с начала» (повтор первых 1–2 c). AbortError игнорируется, ретраи только
если трек так и не играет, перезагрузка — с восстановлением позиции. Реатач в фоне:
окно риска 60 c отсчитывается от реального старта источника (qPlay/подмены/nudge),
а не от каждого play() — иначе реатач сам продлевал окно и дёргал звук каждые 20 c.
nudge для blob — пауза+пуск без load() (без перечитывания 12+ МБ).
v12.9.21 (02.01.2027): визуальный статус единого потока: при активном потоке нативные плееры
треков блока скрываются (класс .streaming у .aud-block), играющий трек подсвечивается (.cur),
у него статус-строка «▸ м:сс / м:сс» и полоса прогресса (syncBlockMeta + тик 1 c). При выходе
из потока (ручной тап, blockJump, конец блока, перезапуск блока) — blockUIRestore возвращает
плееры треков и чистит статус; у элемента потока нативный плеер с «слепленной» длительностью
не возвращается (резюм блока — кнопкой блока).
v12.9.22 (02.01.2027): заикание ТОЛЬКО при погашенном экране раз в 10–15 c. Реатач (пауза→пуск)
в фоне — только в цепочке; у потока смены источника нет — реатач убран. Загрузка дня ждёт паузы
в прослушивании. Диагностика: счётчик waiting/stalled/nudge/реатачей и строка «Сбои звука» в
экране слушания — для снятия показаний с устройства.
"""
import ast
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)

FAILED = []


def check(name, cond, detail=""):
    if cond:
        print(f"  OK   {name}")
    else:
        FAILED.append(name)
        print(f"  FAIL {name} {(' — ' + detail) if detail else ''}")


def read(p):
    with open(p, encoding="utf-8") as f:
        return f.read()


def has_node():
    try:
        return subprocess.run(["node", "--version"], capture_output=True, text=True).returncode == 0
    except FileNotFoundError:
        return False


app = read("app.js")
html = read("index.html")
css = read("style.css")

print("== 1. Синтаксис ==")
if has_node():
    r = subprocess.run(["node", "--check", "app.js"], capture_output=True, text=True)
    check("node --check app.js", r.returncode == 0, r.stderr.strip()[:200])
else:
    print("  SKIP node недоступен")
r = subprocess.run([sys.executable, "-m", "py_compile", "scripts/build_daily.py"], capture_output=True, text=True)
check("py_compile scripts/build_daily.py", r.returncode == 0, r.stderr.strip()[:200])

print("== 2. Логика имён из v6 не потеряна ==")
for tok in ('const lineDiv', 'let inNamesList', 'const STOP_RE', '"blk names"', 'inNamesList ? "blk names"'):
    check(f'app.js содержит {tok!r}', tok in app)
check("app.js: список имён не рвётся по длине блока (ветка inNamesList)", "else if (inNamesList) {" in app)

print("== 3. Карты надписаний ==")
m = re.search(r"const PS_OVERLINE_LINES = (\{[^;]*\});", app, re.S)
over = {}
if m:
    try:
        over = ast.literal_eval(m.group(1))
    except Exception:
        pass
check("PS_OVERLINE_LINES найдена", bool(over))
check("в PS_OVERLINE_LINES ровно 66 псалмов", len(over) == 66, f"факт {len(over)}")
m2 = re.search(r"const PS_OVERLINE_INLINE = (\{[^;]*\});", app, re.S)
inline = {}
if m2:
    try:
        inline = ast.literal_eval(m2.group(1))
    except Exception:
        pass
check("PS_OVERLINE_INLINE найдена", bool(inline))
check("PS_OVERLINE_INLINE — псалмы 42, 70, 104", set(map(str, inline.keys())) == {"42", "70", "104"}, str(list(inline.keys())))

print("== 4. Проверка сайта храма (v7) ==")
for tok in ("function isFreshStatus", "function showSiteAlert", "function clearSiteAlert", "data/status.json", "(v7)"):
    check(f'app.js содержит {tok!r}', tok in app)

print("== 5. Связка app.js ↔ index.html ==")
html_ids = set(re.findall(r'id="([^"]+)"', html))
js_ids = set(re.findall(r'getElementById\("([^"]+)"\)', app))
missing = sorted(js_ids - html_ids - {"site-alert", "menu-daily", "menu-utro", "menu-vecher", "menu-readings", "menu-prayers", "menu-canonics", "btn-pray-done", "menu-remind", "kath-listen", "listen-dl", "dl-label", "listen-diag"})  # динамические кнопки меню, site-alert и диагностика звука создаются в JS
check("все getElementById есть в index.html", not missing, str(missing))
for tid in ("topbar", "exp-controls", "status-bar", "status-text", "content", "date-line", "kathisma-line",
            "page-indicator", "psalm-range-line", "btn-update", "btn-font-plus", "btn-font-minus", "btn-settings",
            "btn-page-prev", "btn-page-next", "btn-kath-start", "btn-prev-k", "btn-next-k",
            "history-list", "reader-input", "proxy-input", "reader-mode", "health-names", "repose-names",
            "manual-kathisma", "btn-manual"):
    check(f'index.html содержит id="{tid}"', tid in html_ids)

print("== 6. style.css ==")
for tok in (".topbar {", "#exp-controls {", "#exp-controls.shown", ".blk > .ln {", ".names {", "PonomarUnicode", ".overtext"):
    check(f'style.css содержит {tok!r}', tok in css)
check("старый блок header из style.css удалён", re.search(r"^header \{", css, re.M) is None)
check("старый блок .controls удалён", ".controls {" not in css)

print("== 7. Данные псалмов согласованы с картами (node) ==")
if has_node() and os.path.exists("slavonic.js"):
    node_js = r'''
const fs = require("fs"), vm = require("vm");
const app = fs.readFileSync("app.js", "utf8");
const ctx = {};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync("slavonic.js", "utf8") + "\nthis.__sl = SLAVONIC_PSLMS;", ctx);
const PSLMS = ctx.__sl;
let byPsalm = {};
for (const k of Object.keys(PSLMS)) {
  const v = PSLMS[k];
  if (Array.isArray(v)) byPsalm[k] = v;
  else for (const n of Object.keys(v)) byPsalm[n] = v[n];
}
const over = eval("(" + app.match(/const PS_OVERLINE_LINES = (\{[^;]*\});/s)[1] + ")");
const inline = eval("(" + app.match(/const PS_OVERLINE_INLINE = (\{[^;]*\});/s)[1] + ")");
const VERSE_RE = eval(app.match(/const VERSE_RE = (\/.+\/);/)[1]);
const errs = [];
const psalms = Object.keys(byPsalm);
if (psalms.length !== 150) errs.push("псалмов в slavonic.js: " + psalms.length + ", ожидается 150");
const NO_OVER = new Set([1,2,10,13,14,24,25,27,34,36,97,98,100,102,109,140]);
for (const k of psalms) {
  const n = Number(k), data = byPsalm[k];
  if (!Array.isArray(data)) { errs.push(`пс. ${k}: данные не массив`); continue; }
  const zero = data.find(d => d[0] === 0);
  if (over[n]) {
    const kk = over[n];
    for (let i = 1; i <= kk; i++) {
      const line = data.find(d => d[0] === i);
      if (!line) errs.push(`пс. ${n}: нет строки ${i} надписания`);
      else if (VERSE_RE.test(line[1])) errs.push(`пс. ${n}: строка ${i} похожа на стих, а должна быть надписанием`);
    }
    const nxt = data.find(d => d[0] === kk + 1);
    if (!nxt || !nxt[1]) errs.push(`пс. ${n}: нет строки ${kk + 1} (первый стих)`);
  } else if (inline[String(n)]) {
    const l1 = data.find(d => d[0] === 1);
    if (!l1 || !l1[1].startsWith(inline[String(n)])) errs.push(`пс. ${n}: строка 1 не начинается с надписания`);
    const rest = l1 ? l1[1].slice(inline[String(n)].length).trim() : "";
    if (!rest) errs.push(`пс. ${n}: после надписания нет стиха`);
  } else if (!NO_OVER.has(n) && (!zero || !zero[1])) {
    errs.push(`пс. ${n}: надписания нет ни в строке 0, ни в картах`);
  }
}
if (errs.length) { console.log("ОШИБКИ КАРТ:"); errs.slice(0, 25).forEach(e => console.log("  " + e)); process.exit(1); }
console.log("  OK   карты надписаний согласованы со всеми 150 псалмами");
'''
    with open("_reg_data_check.js", "w", encoding="utf-8") as f:
        f.write(node_js)
    r = subprocess.run(["node", "_reg_data_check.js"], capture_output=True, text=True)
    ok = r.returncode == 0
    check("карты надписаний ↔ slavonic.js", ok, r.stdout.strip().split("\n")[1][:120] if not ok and "\n" in r.stdout else r.stderr.strip()[:120] or r.stdout.strip()[:120])
    os.remove("_reg_data_check.js")
else:
    print("  SKIP")

print("== 8. data/latest.json ==")
if os.path.exists("data/latest.json"):
    with open("data/latest.json", encoding="utf-8") as f:
        lj = json.load(f)
    for f_ in ("generated_at", "date", "kathisma", "text"):
        check(f"latest.json: поле {f_}", f_ in lj and lj[f_])
    check("latest.json: текст непустой", len(lj.get("text", "")) > 500)
    nonempty = [l for l in lj["text"].split("\n") if l.strip()]
    if nonempty:
        check("latest.json: нет строки с датой в тексте",
              not re.match(r"^(Понедельник|Вторник|Среда|Четверг|Пятница|Суббота|Воскресенье),", nonempty[0]),
              nonempty[0][:60])
        check("latest.json: нет строки «Кафизма …» в тексте", not any(l.startswith("Кафизма ") for l in nonempty[1:6]))
        if nonempty[0].startswith("Кафизма "):
            check("latest.json: заголовок кафизмы — отдельный блок", len(lj["text"].split("\n")) > 1 and lj["text"].split("\n")[1] == "")
            check("latest.json: нет слова «Псалтирь» строкой", not any(l.strip() == "Псалтирь" for l in nonempty))
        else:
            print("  SKIP «Псалтирь»/«Кафизма»: данные ещё старого формата — пересоберутся кроном")
    psnums = [int(x) for x in re.findall(r"^Псаломъ (\d+)\s*$", lj["text"], re.M)]
    m3 = re.search(r"const KATHISMA_PSLMS = (\{[^;]*\});", app, re.S)
    if m3:
        try:
            kath_map = ast.literal_eval(m3.group(1))
            lo, hi = kath_map[int(lj["kathisma"])]
            check(f"latest.json: псалмы соответствуют кафизме {lj['kathisma']}",
                  sorted(set(psnums)) == list(range(lo, hi + 1)), f"в тексте: {psnums}")
        except Exception as e:
            print(f"  SKIP сверка псалмов: {e}")
    # многочастные псалмы (кафизма 17: пс. 118 в трёх статьях) — стихи не повторяются
    vb = {}
    for blk in lj["text"].split("\n\n"):
        if re.match(r"^Псаломъ (\d+)$", blk.split("\n")[0]):
            pn = int(blk.split("\n")[0].split()[1])
            for l in blk.split("\n")[1:]:
                if re.match(r"^[\u0400-\u04FF\uA640-\uA69F]+҃\s", l):
                    vb.setdefault(pn, []).append(re.sub(r"^[\u0400-\u04FF\uA640-\uA69F]+҃\s+", "", l))
    dup = {n: len(v) - len(set(v)) for n, v in vb.items() if len(v) != len(set(v))}
    check("latest.json: стихи псалмов не повторяются (многочастные)", not dup, str(dup))
else:
    print("  SKIP нет data/latest.json")

print("== 9. data/status.json ==")
if os.path.exists("data/status.json"):
    with open("data/status.json", encoding="utf-8") as f:
        st = json.load(f)
    check("status.json: статус из допустимых", st.get("status") in ("ok", "site_changed", "site_unreachable"),
          str(st.get("status")))
    try:
        import datetime
        datetime.datetime.fromisoformat(st.get("checked_at", "").replace("Z", "+00:00"))
        check("status.json: checked_at — ISO-дата", True)
    except Exception:
        check("status.json: checked_at — ISO-дата", False, str(st.get("checked_at")))
else:
    print("  SKIP нет data/status.json")

print("== 10. scripts/build_daily.py ==")
bd = read("scripts/build_daily.py")
check("build_daily.py: метка «ПРОПУСК»", "ПРОПУСК" in bd)
check("build_daily.py: write_status → status.json", "write_status" in bd)
check("build_daily.py: классы SiteProblem/FetchError", "class SiteProblem" in bd and "class FetchError" in bd)
check("build_daily.py: дата не пишется в текст сборки", "out = [date_str," not in bd)

print("== 11. Единый стиль и правки 20.12 ==")
check("app.js: красные номера стихов (vnum)", '<span class="vnum">' in app)
check("app.js: «Кафизма N» — заголовок текста", 'blk kathisma-title' in app)
check("app.js: слово «Псалтирь» из данных не показывается", "/^Псалтирь$/" in app)
check("build_daily.py: «Псалтирь» отфильтрован", '"Псалтирь"' in bd)
check("build_daily.py: «Кафизма N» отдельным блоком в начале текста", 'out = [f"Кафизма {KATHISMA_WORDS[kathisma]}", ""]' in bd)
check("app.js: «Кафизма N» отделяется от следующего блока (splitKathismaBlocks)", "function splitKathismaBlocks" in app)
m4 = re.search(r"\.prayer \{[^}]*\}", css)
check("style.css: .prayer без курсива", bool(m4) and "italic" not in m4.group(0))
check("style.css: .vnum красный (#a02128)", ".vnum {" in css and "#a02128" in css)
m5 = re.search(r"#content \{[^}]*\}", css)
check("style.css: текст в PonomarUnicode", bool(m5) and "PonomarUnicode" in m5.group(0))

print("== 12. Начальный экран и правила (v10) ==")
check("index.html: кнопка «Меню» в доп. панели", "btn-menu" in html_ids)
check("index.html: поле «Священнослужители» в настройках (v12.5)", "clergy-names" in html_ids)
check("index.html: сплэш убран", "splash" not in open("index.html", encoding="utf-8").read())
for tok in ("function showMenu", "function showRule", "function ruleText", "async function ensureRule",
            "LS_PROGRESS", "let viewMode", "menu-view", "menu-daily", "menu-utro", "menu-vecher"):
    check(f'app.js содержит {tok!r}', tok in app)
check("app.js: приложение открывается меню, не чтением", "showMenu();" in app)
check("app.js: ⟳ в правиле перечитывает правило", 'viewMode === "rule"' in app)
for tok in (".menu {", ".menu .card", ".menu .card button.go", "#kathisma-line { cursor: pointer; }", "body.menu-view #content"):
    check(f'style.css содержит {tok!r}', tok in css)
for name in ("utro", "vecher"):
    p = os.path.join("data", name + ".json")
    if os.path.exists(p):
        try:
            d = json.load(open(p, encoding="utf-8"))
            check(f"data/{name}.json: заголовок и блоки", bool(d.get("title")) and isinstance(d.get("blocks"), list) and len(d["blocks"]) > 20)
            n_life = sum(1 for b in d["blocks"] if b["t"] == "lives")
            n_rep = sum(1 for b in d["blocks"] if b["t"] == "repose")
            if name == "utro":
                check("data/utro.json: один слот «о живых»", n_life == 1, f"факт {n_life}")
                check("data/utro.json: один слот «об усопших»", n_rep == 1, f"факт {n_rep}")
                for b in d["blocks"]:
                    if b["t"] == "lives":
                        check("data/utro.json: в слоте нет «(имя)»", "(имя)" not in b["x"])
                        check("data/utro.json: в alt есть «(имя)»", "(имя)" in b["alt"] or "(и́мя)" in b["alt"])
            else:
                check("data/vecher.json: без слотов имён", n_life == 0 and n_rep == 0, f"{n_life}/{n_rep}")
        except Exception as e:
            check(f"data/{name}.json: читается", False, str(e))
    else:
        print(f"  SKIP нет data/{name}.json")
check("build_daily.py: генерация правил реализована", "def build_rules_file" in bd and "def gen_rules" in bd)
check("build_daily.py: слоты имён в правилах", '"lives"' in bd and '"repose"' in bd)
check("sw.js: правила в precache", os.path.exists("sw.js") and "data/utro.json" in read("sw.js") and "data/vecher.json" in read("sw.js"))

print("== 13. Чтения дня — Евангелие и Апостол (v11) ==")
for tok in ("function showReadings", "function readingsText", "function readingsFileFor",
            "async function fetchReadingsDay", "async function ensureReadings", "function moscowISODate",
            "LS_READINGS", "menu-readings", '"readings"', "data/readings-"):
    check(f'app.js содержит {tok!r}', tok in app)
check("app.js: карточка «Чтения дня» в меню", "Чтения дня" in app)
check("app.js: ⟳ в чтениях перечитывает файл месяца", 'viewMode === "readings"' in app)
check("app.js: номера стихов «гл:ст» распознаются как стихи", "\\d+:\\d+" in app)
check("app.js: метки Евангелие/Апостол/Ветхий Завет", "Евангелие" in app and "Апостол" in app and "Ветхий Завет" in app)
rd_files = sorted(p for p in (os.listdir("data") if os.path.isdir("data") else [])
                  if re.match(r"^readings-\d{4}-\d{2}\.json$", p))
if rd_files:
    ok = True
    total_days = 0
    for p in rd_files:
        try:
            d = json.load(open(os.path.join("data", p), encoding="utf-8"))
        except Exception as e:
            check(f"data/{p}: читается", False, str(e)); ok = False; continue
        days = d.get("days") or {}
        total_days += len(days)
        for ds, day in days.items():
            if not (day.get("s") or []):
                check(f"data/{p}: {ds} — подзаголовок дня", False, "пусто"); ok = False
            for sec in day.get("sec") or []:
                if not sec.get("b") or not sec.get("v"):
                    check(f"data/{p}: {ds} — секция с книгой и стихами", False, str(sec)[:80]); ok = False
                if sec.get("k") not in ("ap", "ev", "vt"):
                    check(f"data/{p}: {ds} — вид чтения", False, str(sec.get("k"))); ok = False
    check("data/readings-*: все дни с подзаголовком и секциями", ok, f"{len(rd_files)} файлов, {total_days} дней")
    try:
        import datetime as _dt
        cur = _dt.datetime.now(_dt.timezone(_dt.timedelta(hours=3)))
        curf = "data/readings-" + cur.strftime("%Y-%m") + ".json"
        if os.path.exists(curf):
            dcur = json.load(open(curf, encoding="utf-8"))
            check("data/readings-*: чтения за сегодня есть", cur.strftime("%Y-%m-%d") in (dcur.get("days") or {}),
                  cur.strftime("%Y-%m-%d"))
        else:
            check("data/readings-*: файл текущего месяца", False, curf)
    except Exception as e:
        print(f"  SKIP проверка сегодняшнего месяца: {e}")
else:
    print("  SKIP нет data/readings-*.json")
check("scripts/build_readings.py: генератор чтений на месте", os.path.exists("scripts/build_readings.py"))
if os.path.exists("sw.js"):
    check("sw.js: месячные чтения не в precache (грузятся по мере использования)", "readings-" not in read("sw.js"))

print("== 14. Компактное меню, статусы, красные молитвенные строки, отметки прочитанного (v12) ==")
app = read("app.js")
for tok in ("LS_DONE", "function markDone", "function doneState", "function sectionId",
            "RED_FULL_RE", "RED_START_RE", "RED_PREFIX_RE", "function markLine",
            "let resumePage", "m-red", "upd-ok", "upd-bad", "mrow",
            "Прочитано ", "mprog", "Обновлено сегодня", "Не обновлено",
            "addEventListener(\"scroll\"", "showPage(Math.min(p, pageCount - 1))"):
    check("app.js: " + tok, tok in app)
check("app.js: тост «Начальный экран» убран (v12)", "Начальный экран: чтение дня" not in app)
check("app.js: тост «Данные на сегодня… собраны» убран (v12)", "setStatus(\"Данные на сегодня" not in app)
check("app.js: тост чтений при входе убран (v12)", "Загружаю чтения дня…" not in app.split("async function showReadings")[1].split("function showMenu")[0] if "async function showReadings" in app else False)
check("app.js: полоса прогресса меню убрана (компакт)", "plabel\">Прочитано" not in app)
check("app.js: красные строки только не в правилах", "if (!viewingRule)" in app)
check("app.js: чтения дня — фоновой проверка в меню (v12.6)", "fetchReadingsDay(ds)" in app.split("function showMenu")[1])
check("app.js: окончание молитвы после имён — цветом «Милосердый Господи» (v12.7)",
      "/^(и всех заповедавших|и яко Благ|Темже милостив)/" in app and "tailIdx" in app)
check("slavonic.js: «посмѣют ми ся» раздельно (v12.7)",
      "посмѣю́т ми сѧ" in read("slavonic.js") and "посмѣю́тмисѧ" not in read("slavonic.js"))
check("slavonic.js: «порадуют ми ся» раздельно (v12.7)",
      "пора́дꙋют ми сѧ" in read("slavonic.js") and "пора́дꙋютмисѧ" not in read("slavonic.js"))
check("app.js: правила без бейджей готовности (v12.6)", "badge(ruleOk" not in app and "const ruleOk" not in app)
check("app.js: дата на главном экране (.menu-date)", '<div class="menu-date">' in app)
check("app.js: дата на одной строке (подгонка шрифта)", 'dateEl.style.whiteSpace = "nowrap"' in app)
check("app.js: список священнослужителей (v12.5)", "psalt_names_clergy" in app and "clergy-names" in "".join([app]))
check("app.js: священнослужители в конец первого блока об упокоении (патр. Алексия)", "патр. Алексия" in app)
check("app.js: священнослужители в молитву за усопших иереев (правило)", "святе\\u0301йшия патриа\\u0301рхи" in app)
check("app.js: пояснения правил бледнее (маркер ///)", 'b.t === "note" ? "///" : ""' in app and '"blk note"' in app)

print("== 15. Молитвы на потребу (v12.9) ==")
for tok in ("const PRAYERS", "function showPrayers", "function openPrayer", "function prayersDue",
            "function prayerDue", "function schedLabel", "sched: [[9, 19], [11, 21]]",
            "Молитва Архистратигу Михаилу", "Молитва за усопших Архангелу Михаилу", "mihail-usopshie",
            "inline-repose", "LS_NAMES_REPOSE", "menu-prayers", "btn-pray-done",
            "Отметить прочитанной", "О здравии:", "в полночь (00:00)", "setBack(false)", "flow-view",
            "curPage > 0) prevPage()", "viewMode !== \"menu\" && viewMode !== \"prayers\") showMenu()", "viewMode !== \"menu\" && viewMode !== \"prayers\" && dx > 55", "viewMode === \"prayer\") { if (dx > 0) showMenu()"):
    check("app.js: " + tok, tok in app)
iu = app.find('id="menu-utro"')
id_ = app.find('id="menu-daily"')
ir = app.find('id="menu-readings"')
iv = app.find('id="menu-vecher"')
ip = app.find('id="menu-prayers"')
check("app.js: порядок меню — утро → кафизма → чтения → вечер → молитвы",
      0 < iu < id_ < ir < iv < ip, f"{iu},{id_},{ir},{iv},{ip}")
check("app.js: кнопка «Слушать (VK)» в карточке утреннего правила", 'id="menu-utro-vk"' in app and "audio-2001240055_36240055" in app)
check("app.js: кнопка «Слушать (VK)» в карточке вечернего правила", 'id="menu-vecher-vk"' in app and "audio-2001240054_36240054" in app)
check("app.js: бейдж молитв — цифра у названия строки (v12.9.13)", 'class="mbadge"' in app)
check("app.js: строки меню с крестиками и икон-кнопками (v12.9.13)", "mcr" in app and 'class="ib' in app and "mprog" in app and "mtitle" in app)
check("app.js: икон-кнопка «слушать» в кафизме — стрелка (v12.9.13)", 'id="kath-listen"' in app and "ib-i" in app)
check("app.js: молитва открывается по названию в списке", "openPrayer(el.dataset.pr)" in app)
check("app.js: напоминание за 15 минут накануне (v12.9)", "function prayerReminder" in app and '"menu-remind"' in app and "Через 15 минут" in app)
check("index.html: кнопка «‹ Назад» на месте", 'id="btn-back"' in html)
for tok in (".due {", ".pitem {", ".pname {", ".psub {", ".tick-done", ".btn-accent", "body.flow-view #content", ".remind {", ".r-t"):
    check("style.css: " + tok, tok in css)
if os.path.exists("style.css"):
    css = read("style.css")
    for tok in ("--ok: #2e7d32", "--bad: #b3261e", ".m-red", ".upd-ok", ".upd-bad",
                ".chead", ".done-line", "span.mark", "#a02128"):
        check("style.css: " + tok, tok in css)
    check("style.css: .slava красный #a02128 (v12)", ".slava" in css and "#8a1f1f" not in css)
    check("style.css: компактные строки меню + икон-кнопки (v12.9.13)",
          ".mrow {" in css and ".mt {" in css and ".mprog" in css and ".menu .mrow .ib {" in css
          and ".menu-date" in css and "white-space: nowrap" in css
          and ".blk.note" in css and "color: #45423c" in css)
    check("style.css: сплэш убран (возврат к обычной загрузке)", "#splash" not in css and ".s-burst" not in css)

print("== 16. Каноны и акафисты дня, часы, Причастие (v12.9.4) ==")
for tok in ("const LS_DATA", "psalt_data_", "async function ensureData(name)", "function renderList(",
            "function showCanonics()", "function showHours()", "async function openRuleView(file, doneKey, subKey, backFn)",
            'id="menu-canonics"', "const DOW_RU", "Канон дня", "Акафист дня", "Молитвы по часам",
            "Правило ко Причастию", "openRuleView(\"kanony\", \"canon\", dow", "openRuleView(\"akafisty\", \"akathist\", dow",
            'openRuleView("chasy", "hours_h1"', "openRuleView(\"prichastie\", \"prichastie\"",
            "Тексты не загрузились"):
    check("app.js: " + tok, tok in app)
iu = app.find('id="menu-utro"')
id_ = app.find('id="menu-daily"')
ir = app.find('id="menu-readings"')
iv = app.find('id="menu-vecher"')
ip = app.find('id="menu-prayers"')
ibc = app.find('id="menu-canonics"')
check("app.js: порядок меню — … молитвы → каноны (v12.9.4)", 0 < iu < id_ < ir < iv < ip < ibc, f"{iu},{id_},{ir},{iv},{ip},{ibc}")
# данные: каноны/акафисты по дням недели (0 = воскресенье), часы h1/h3/h6/h9, причастие — блоки
DATA_FILES = {"kanony.json": None, "akafisty.json": None, "chasy.json": ("h1", "h3", "h6", "h9"), "prichastie.json": None}
for fname, keys in DATA_FILES.items():
    pth = os.path.join("data", fname)
    ok = os.path.exists(pth)
    doc = None
    if ok:
        try:
            doc = json.loads(read(pth))
        except Exception:
            ok = False
    if ok and keys is None and fname == "prichastie.json":
        ok = isinstance(doc, dict) and isinstance(doc.get("blocks"), list) and len(doc["blocks"]) > 0
    elif ok and keys is None:
        ok = isinstance(doc, dict) and sorted(doc.keys()) == [str(i) for i in range(7)]
        if ok:
            ok = all(isinstance(doc[str(i)], dict) and isinstance(doc[str(i)].get("blocks"), list) and doc[str(i)]["blocks"] for i in range(7))
    elif ok and keys is not None:
        ok = isinstance(doc, dict) and all(isinstance(doc.get(k), dict) and isinstance(doc[k].get("blocks"), list) and doc[k]["blocks"] for k in keys)
    check("data/" + fname + ": структура " + ("дни недели 0–6" if keys is None and fname != "prichastie.json" else ""), ok, "файл есть: " + str(os.path.exists(pth)))
check("app.js: свайп назад из нового чтения — тоже действует (v12.9.4)",
      "viewMode !== \"menu\" && viewMode !== \"prayers\" && dx > 55" in app)

print("== 17. Слушание кафизмы дня (v12.9.5) ==")
for tok in ("function buildListenSteps", "async function showListen", "function showListenStep",
            "function showNames", "const AUD_BASE", "pridite-poklonimsya.mp3", "trisvyatoe.mp3",
            "gospodi-pomiluj-40.mp3", "118-", 'id="kath-listen"', "О здравии", "Об упокоении",
            "На главный экран", 'AUD_BASE + "psalms/"', 'AUD_BASE + "slava.mp3"',
            'tropari-po-" + kath', 'molitva-po-" + kath', "data-alt", "Молитва по кафизме",
            "Тропари по кафизме", "psalms/118-", "aud-block", "listen-play", "Прослушать блок",
            "Окончание"):
    check("app.js: " + tok, tok in app)
check("app.js: пагинация не трогает listen-экраны", 'viewMode === "listen"' in app)
check("app.js: свайпы listen — ветки есть",
      'if (viewMode === "listen" || viewMode === "listen-names") {' in app)
check("app.js: аудио не предзагружается", 'preload="none"' in app)
check("app.js: свежесть кэша в слушании (v12.9.10)", "l.date === todayStr" in app and "saveToday(data)" in app)
check("app.js: хвост молитвы после имён собирается (v12.9.10)", "TAIL_STOP_RE" in app and app.count("tails.push") >= 2)
check("app.js: заголовок слушания в одну строку", "listen-title" in app and "scrollWidth > tt.clientWidth" in app)
check("app.js: кнопка «скачать всё для офлайна»", "listen-dl" in app and "dl-label" in app and "DL_ICON" in app and "LS_AUDIO_DAY" in app)
check("style.css: шрифт меню отделён от шрифта чтения (v12.9.14)", "--menu-size" in css and "var(--menu-size)" in css and "--menu-fs" not in css and "listen-dl" in css)
check("app.js: шрифт меню — своя настройка (v12.9.14)", "LS_FONT_MENU" in app and "setMenuFont" in app and '(viewMode === "menu" ? setMenuFont : setFont)(+1)' in app)
check("app.js: имена в слушании постранично (v12.9.14)", "if (readingPaged()) { curPage = 0; paginateCore(); }" in app and "else if (curPage > 0) prevPage();" in app)
check("app.js: имена — колонки как в кафизме, без flow-view (v12.9.14.1)",
      "v12.9.14.1: БЕЗ flow-view" in app and 'document.body.classList.remove("flow-view");' in app)
check("app.js: скролл-листенер не помечает прочитанным в постраничном режиме (v12.9.14.1)",
      "if (readingPaged()) return; // v12.9.14.1" in app)
check("app.js: резюме «Продолжить со страницы» не зависит от отметки прочитано (v12.9.14.2)",
      'prs.page < prs.total - 1) ? prs.page : null;' in app and '&& !doneState("daily")) ? prs.page : null;' not in app)
check("style.css: стили .aud/.btnrow/.aud-t", ".aud {" in css and ".btnrow {" in css and ".aud-t {" in css)
check("style.css: статус играющего трека в потоке (v12.9.21)",
      ".aud-item.cur .aud-cur { display: block; }" in css and
      ".aud-block.streaming .aud-item audio { display: none; }" in css and
      ".aud-item.cur .aud-cur-bar i {" in css)
check("app.js: MediaSession для фонового воспроизведения (v12.9.15)",
      '"mediaSession" in navigator' in app and 'new MediaMetadata' in app and 'setActionHandler("nexttrack"' in app and 'setActionHandler("pause"' in app)
check("app.js: предзагрузка очереди целиком в память (blob) (v12.9.17)",
      'function mediaBlob' in app and 'URL.createObjectURL' in app and 'function mediaApplyBlob' in app and
      'for (let j = idx; j < list.length; j++) mediaPreloadBlob(list[j], j !== idx);' in app and
      '.startsWith("blob:")) return; // v12.9.17: blob не имеет alt-fallback' in app)
check("app.js: повтор play() при отказе (v12.9.15, скорректирован в v12.9.20)",
      'if (e && e.name === "AbortError") return;' in app and
      'setTimeout(() => { try { if (!el.paused) return; const t = el.currentTime || 0; el.load(); resumeAt(el, t, true); el.play(); } catch (e2) {} }, 1500);' in app)
check("app.js: AbortError от нашей паузы не перезапускает звук с начала (v12.9.20)",
      'AbortError' in app and 'if (!el.paused) return; el.play();' in app)
check("app.js: окно риска реатача — от реального старта источника (v12.9.20)",
      'lastSourceAt = Date.now(); // v12.9.20: реальный старт источника' in app and
      'lastSourceAt = Date.now(); // v12.9.20: подмена источника' in app and
      'lastSourceAt = Date.now();\n      const p = el.play();' in app)
check("app.js: nudge для blob без load() — пауза+пуск (v12.9.20)",
      'el.currentSrc.startsWith("blob:")) {' in app and
      '// v12.9.20: у blob-источника позиция и данные уже в памяти' in app)
check("app.js: в разметке блока есть статус-строка трека (v12.9.21)",
      '<div class="aud-cur"><span class="aud-cur-t"></span><div class="aud-cur-bar"><i></i></div></div>' in app)
check("app.js: поток скрывает нативные плееры треков и возвращает их после (v12.9.21)",
      'bEl.classList.add("streaming")' in app and 'bEl.classList.remove("streaming")' in app and
      'blockUIDisable(list); // v12.9.21' in app and 'function blockUIRestore' in app)
check("app.js: подсветка и прогресс играющего трека в потоке (v12.9.21)",
      'it.classList.toggle("cur", i === idx)' in app and
      'bar.style.width = Math.round(100 * pos / dur) + "%"' in app and
      'function fmtMS' in app and
      'setInterval(() => { if (streamActive && blockStream && blockStream.el && !blockStream.el.paused) syncBlockMeta(); audioDiagUpdate(); }, 1000);' in app)
check("app.js: выход из потока возвращает плееры (v12.9.21)",
      app.count('blockUIRestore(') >= 4 and
      'blockUIRestore(blockStream.list); return; }' in app and
      'blockUIRestore(blockStream.list); } // v12.9.18' in app and
      'blockUIRestore(blockStream.list); // v12.9.21' in app and
      'blockUIRestore(list); // v12.9.21' in app)
check("app.js: возобновление потока кнопкой блока возвращает статус (v12.9.21)",
      'blockUIDisable(list); // v12.9.21: возобновили поток' in app)
check("app.js: автозагрузка дня не во время потока и с паузой между файлами (v12.9.21)",
      'if (streamActive) return; // v12.9.21: не гонять загрузку прямо во время потока блока' in app and
      'await new Promise((r) => setTimeout(r, 400)); // v12.9.21' in app)
check("app.js: реатач в фоне не трогает единый поток (v12.9.22)",
      'if (streamActive) return; // v12.9.22: поток не трогаем' in app and
      'audioDiag.reattach++; audioDiag.last = Date.now(); // v12.9.22' in app)
check("app.js: диагностика сбоев звука waiting/stalled/nudge и строка в слушании (v12.9.22)",
      'let audioDiag = { waits: 0, nudge: 0, reattach: 0, last: 0 };' in app and
      app.count('if (Date.now() - lastSourceAt < 2000) return;') >= 2 and
      'audioDiag.nudge++; audioDiag.last = Date.now(); // v12.9.22' in app and
      '<div class="listen-diag" id="listen-diag">' in app and
      'function audioDiagUpdate' in app)
check("app.js: загрузка дня ждёт паузы в прослушивании (v12.9.22)",
      'while (mediaEl && !mediaEl.paused && !mediaEl.ended) await new Promise((r) => setTimeout(r, 2000));' in app)
check("style.css: строка диагностики сбоев звука (v12.9.22)", '.listen-diag {' in css)
check("app.js: сторож требует две подряд заминки (v12.9.19)",
      'if (mediaStall >= 1) mediaNudge(el);' in app and 'let mediaStall = 0;' in app and
      'else mediaStall = 0;' in app)
check("app.js: старт блока без подмены источника у играющего трека (v12.9.19)",
      'mediaPreloadBlob(list[j], j !== idx)' in app and 'if (apply === false) return;' in app)
check("app.js: восстановление позиции тройной страховкой (v12.9.19)",
      'function resumeAt' in app and 'el.addEventListener("canplay", fix, { once: true });' in app and
      '}, 400);' in app)
check("app.js: реатач вывода — только цепочка, поток не трогается (v12.9.19→22)",
      'if (streamActive) return; // v12.9.22: поток не трогаем' in app and 'lastSourceAt = Date.now();' in app)
check("app.js: сбой потока — трек в память как fallback (v12.9.19)",
      'mediaBlob(list[0]).then((u) => { if (u) mediaApplyBlob(list[0], u); })' in app)
check("app.js: play-обработчик не подменяет src играющему треку блока (v12.9.19)",
      'if (!au.closest(".aud-block") || (!blockBuildPending && !streamActive)) {' in app and
      'let blockBuildPending = null;' in app and
      '.finally(() => { blockBuildPending = null; });' in app)
check("app.js: автоперезапуск вывода при возврате на экран (v12.9.15)",
      'document.addEventListener("visibilitychange"' in app and 'if (!document.hidden) mediaNudge(mediaEl);' in app)
check("app.js: автоскачивание аудио дня при первом запуске (v12.9.16)",
      'function maybeAutoDownload' in app and 'function downloadDayAudio' in app and
      '(listenSteps || []).forEach' in app and
      app.count('maybeAutoDownload();') >= 1 and 'dayDlRunning = false;' in app)
check("app.js: блок — единый непрерывный поток из blob (v12.9.18)",
      'function buildBlockStream' in app and 'function applyBlockStream' in app and 'function stripId3' in app and
      'if (streamActive || mediaQi !== 0) return;' in app and
      'if (streamActive && blockStream && blockStream.el === a)' in app and
      'bs.some((x) => !x)) return null;' in app)
check("app.js: сторож ловит застывшее время без readyState + переподключение вывода в фоне (v12.9.18)",
      'if (mediaWatch >= 0 && now === mediaWatch) {' in app and
      '}, 20000);' in app and 'if (!document.hidden) return;' in app)
check("app.js: метаданные единого потока по границам треков (v12.9.18)",
      'function syncBlockMeta' in app and 'blockStream.bounds[idx + 1]' in app and
      'function mp3ScanDur' in app)
check("app.js: Info-заголовок склейки правится на суммарный счётчик кадров (v12.9.18)",
      'dv.setUint32(tagPos + 8, total);' in app and 'tagPos >= 0 && tagPos + 16 <= head.length' in app)
check("app.js: next/prev в сессии — переход к треку блока своим blob (v12.9.18)",
      'if (streamActive && blockJump(-1)) return;' in app and 'if (streamActive && blockJump(1)) return;' in app and
      'function blockJump' in app and 'mediaChain.play(k);' in app)
check("app.js: blob сохраняется для потока и освобождается при выходе (v12.9.18)",
      'el.__blobB = b;' in app and 'URL.revokeObjectURL(blockStream.url); blockStream = null;' in app)
idm = app.find('id="kath-listen"')
idread = app.find('id="menu-daily"')
check("app.js: кнопка «Слушать» рядом с «Читать»", idm > 0 and abs(idm - idread) < 200, str((idm, idread)))
sw = read("sw.js") if os.path.exists("sw.js") else ""
check("sw.js: аудио репо — cache-first + Range-срезы",
      "AUDIO_CACHE" in sw and "audioFromCache" in sw and '.mp3"' in sw and "Content-Range" in sw)
check("sw.js: храмовый fallback не перехватывается", "hram-petr-fevronia.ru" not in sw)
check("sw.js: активация не удаляет кэш аудио", "k !== CACHE && k !== AUDIO_CACHE" in sw)

print()
if FAILED:
    print(f"ПРОВАЛЕНО ПРОВЕРОК: {len(FAILED)}")
    for f in FAILED:
        print(" - " + f)
    sys.exit(1)
print("ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ")
