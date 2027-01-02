"use strict";

/* v12.9.13 (01.01.2027): главный экран — строки с икон-кнопками: книжка «читать» (синяя), стрелка «слушать» (золотая, кафизма) и VK (золотая, утро/вечер); галочка прочтения в меню убрана; прогресс — под блоком кафизмы */

/* v12.9.18 (02.01.2027): блок слушания — один непрерывный поток из объединённого blob (в фоне
   смена источника теряет вывод звука), сторож ловит и «застывшее время», при погашенном экране
   каждые 20 c переподключается вывод (пауза→пуск), метаданные MediaSession — по времени на границах */

/* v12.9.19 (02.01.2027): старт блока без подмены источника у играющего трека (исчез слышимый
   повтор начала 1–2 c); восстановление позиции при подмене — тройная страховка
   (loadedmetadata + canplay + отложенная проверка); реатач вывода в фоне — только первые 60 c
   после смены источника и в цепочке без потока (периодический реатач единого потока слышен
   как заминка); сторож требует две подряд заминки (8 c), однократная буферная не глушит звук */

/* v12.9.20 (02.01.2027): на устройстве play() ещё в полёте, когда подмена источника ставит
   паузу — обещание отклоняется (AbortError), старый обработчик через 1,5 c перезагружал
   источник, и звук играл «заново с начала» (повтор первых 1–2 c). Теперь AbortError
   игнорируется, ретраи — только если трек так и не играет. Реатач в фоне: окно риска 60 c
   теперь отсчитывается от РЕАЛЬНОГО старта источника (qPlay/подмены/nudge), а не от каждого
   play() — иначе реатач сам продлевал окно и дёргал звук каждые 20 c (периодическая заминка).
   nudge для blob-источника — пауза+пуск без load(): без перечитывания 12+ МБ */

/* v12.9.21 (02.01.2027): визуальный статус единого потока. Пользователь видит «слепленный»
   плеер первого трека (его src = весь блок), а что играет — не видно. Теперь: у треков блока
   при активном потоке убираются нативные плееры, вместо них — статус-строка текущего трека
   (▸ время/длительность + полоса прогресса), играющий трек подсвечивается; при выходе из
   потока (ручной тап, blockJump, конец блока) нативные плееры возвращаются. Обновление —
   раз в секунду, только пока поток играет.
   Плюс разгрузка на случай сетевого заедания: автозагрузка дня не запускается во время
   потока, файлы качаются с паузой 400 мс между треками. */

/* v12.9.22 (02.01.2027): фон-диагностика заикания. Отзыв: заикание ТОЛЬКО при погашенном
   экране, раз в 10–15 c; на переднем плане чисто. Действия: (1) реатач (пауза→пуск) в фоне
   применяем ТОЛЬКО в цепочке — у потока смены источника нет, реатач дёргал звук (и через
   цикл stall→nudge→окно заново повторялся); (2) загрузка дня ждёт паузы в прослушивании —
   сеть и запись кэша не конкурируют с воспроизведением; (3) счётчик сбоев (waiting/stalled/
   nudge/реатач) выводится в экране слушания — снимаем показания с устройства. */

/* ---------- Константы ---------- */
const HRAM_MAIN = "https://hram-petr-fevronia.ru/psalms/";
const HRAM_KATH = "https://hram-petr-fevronia.ru/psalms/kathisma/?kathisma=";

const KATHISMA_PSLMS = {
  1: [1, 8], 2: [9, 16], 3: [17, 23], 4: [24, 31], 5: [32, 36], 6: [37, 45],
  7: [46, 54], 8: [55, 63], 9: [64, 69], 10: [70, 76], 11: [77, 84],
  12: [85, 90], 13: [91, 100], 14: [101, 104], 15: [105, 108], 16: [109, 117],
  17: [118, 118], 18: [119, 133], 19: [134, 142], 20: [143, 150],
};

const KATHISMA_WORDS = {
  1: "первая", 2: "вторая", 3: "третья", 4: "четвёртая", 5: "пятая",
  6: "шестая", 7: "седьмая", 8: "восьмая", 9: "девятая", 10: "десятая",
  11: "одиннадцатая", 12: "двенадцатая", 13: "тринадцатая", 14: "четырнадцатая",
  15: "пятнадцатая", 16: "шестнадцатая", 17: "семнадцатая", 18: "восемнадцатая",
  19: "девятнадцатая", 20: "двадцатая",
};

const DEFAULT_PROXIES = [
  "https://corsproxy.io/?url={url}",
  "https://api.allorigins.win/raw?url={url}",
  "https://api.codetabs.com/v1/proxy?quest={url}",
];

const LS_READER = "psalt_reader";
const LS_PROXIES = "psalt_proxies";
const LS_FONT = "psalt_font";
const LS_FONT_MENU = "psalt_font_menu"; // v12.9.14: отдельный шрифт главного экрана — на блоки не влияет
const LS_AUDIO_DAY = "psalt_audio_day";     // отметка «аудио дня скачано для офлайна»
const LS_HISTORY = "psalt_history";
const LS_CACHE_TODAY = "psalt_today";
const LS_LISTS = "psalt_lists_"; // + номер кафизмы
const LS_PROGRESS = "psalt_progress";      // позиция чтения дня: {date, kathisma, page, total}
const LS_RULE_UTRO = "psalt_rule_utro";     // кэш утреннего правила (офлайн)
const LS_RULE_VECHER = "psalt_rule_vecher"; // кэш вечернего правила (офлайн)
const LS_READINGS = "psalt_readings";
const LS_DONE = "psalt_done"; // v12: отметки «прочитано» за сегодня: {date, done:{daily,readings,utro,vecher,prayer_<id>}}
const LS_DATA = "psalt_data_"; // v12.9.4: офлайн-кэш данных «Каноны и акафисты»: psalt_data_<name>

/* ---------- Молитвы на потребу (v12.9) ---------- */
// sched: [[месяц 1-12, день]] — дни, когда молитва читается обязательно (в timeLabel).
// Бейдж на кнопке главного экрана появляется только в эти дни; исчезает,
// когда все молитвы дня отмечены прочитанными.
const PRAYERS = [
  {
    id: "mihail",
    title: "Молитва Архистратигу Михаилу",
    sched: [[9, 19], [11, 21]],
    timeLabel: "00:00",
    note: "Читается в полночь (00:00): 19 сентября — Чудо Архистратига в Хонех, 21 ноября — Собор Архистратигов",
    namesMode: "after", // имена «О здравии» из настроек подставляются блоком после молитвы
    blocks: [
      "Святы́й и вели́кий Арха́нгеле Бо́жий Михаи́ле, неисповеди́мыя и пресу́щественныя Тро́ицы пе́рвый во А́нгелех предстоя́телю, ро́да же челове́ческаго приста́вниче и храни́телю, сокруши́вый с во́инствы свои́ми главу́ прего́рдаго денни́цы на небеси́ и посрамля́яй вы́ну зло́бу и кова́рства его́ на земли́!",
      "К тебе́ прибега́ем с ве́рою и тебе́ мо́лимся с любо́вию: бу́ди щит несокруши́м и забра́ло тве́рдо Святе́й Це́ркви и Правосла́вному Оте́чествию на́шему, огражда́я их молниено́сным мече́м твои́м от всех враг, ви́димых и неви́димых.",
      "Бу́ди наставник прему́др и споспе́шник всем правосла́вным христиа́ном, износя́ им от Престо́ла Царя́ ца́рствующих просвеще́ние и си́лу, ра́дость, мир и утеше́ние.",
      "Бу́ди вождь и сора́тай непобеди́м христолюби́вому во́инству на́шему, венча́я его́ сла́вою и побе́дами над супоста́ты, да позна́ют вси противля́ющиися нам, я́ко с на́ми Бог и святи́и А́нгели Его!",
      "Не оста́ви же, о Арха́нгеле Бо́жий, по́мощию и заступле́нием твои́м и нас, прославля́ющих дне́сь свято́е и́мя твое́: се бо, а́ще и многогре́шни есмы́, оба́че не хо́щем в беззако́ниих на́ших поги́бнути, но е́же обрати́тися ко Го́споду и оживле́нным бы́ти от Него́ на дела́ блага́я.",
      "Озари́ у́бо ум наш све́том лица́ Бо́жия, и́же вы́ну сия́ет на молниеви́днем челе́ твое́м, да возмо́жем разуме́ти, что есть во́ля Бо́жия о нас, блага́я и соверше́нная, и ве́дети вся, я́же подоба́ет нам твори́ти и я́же презира́ти и оставля́ти.",
      "Укрепи́ благода́тию Госпо́днею сла́бую во́лю и немощно́е произволе́ние на́ше, да, утверди́вшеся в зако́не Госпо́днем, преста́нем про́чее вла́ятися земны́ми по́мыслы и похоте́ньми пло́ти, увлека́ющеся по подо́бию несмы́сленных дете́й скороги́бнущими красо́тами ми́ра сего́, я́ко ра́ди тле́ннаго и земна́го безу́мне забыва́ти ве́чная и небе́сная.",
      "Над все́ми же си́ми испроси́ нам свы́ше дух и́стиннаго покая́ния, нелицеме́рную печа́ль по Бо́зе и сокруше́ние о гресе́х на́ших, да остаю́щее нам число́ дней вре́меннаго живота́ на́шего иждиве́м не во угожде́нии чу́вств и рабо́те страсте́м на́шим, но во изглажде́ние зол, соде́янных на́ми, слеза́ми ве́ры и сокруше́ния серде́чнаго, по́двигами чистоты́ и святы́ми дела́ми милосе́рдия.",
      "Егда́ же прибли́зится час сконча́ния на́шего и свобожде́ния от уз бре́ннаго сего́ телесе́, не оста́ви нас, Арха́нгеле Бо́жий, беззащи́тных проти́ву духо́в зло́бы поднебе́сных, обы́кших прегражда́ти душе́ челове́честей восхо́д в го́рняя, да, охраня́еми тобо́ю, безпреткнове́нно дости́гнем о́ных пресла́вных селе́ний ра́йских, иде́же не́сть печа́ль, ни воздыха́ние, но жизнь безконе́чная, и, сподо́бльшеся узре́ти пресве́тлое лице́ Всеблага́го Го́спода и Влады́ки на́шего, па́дше со слеза́ми у ног Его́, в ра́дости и умиле́нии воскли́кнем: сла́ва Тебе́, дража́йший Искупи́телю наш, И́же за премно́гую любо́вь Твою́ к нам, недосто́йным, благоволи́л еси́ посла́ти А́нгелы Твоя́ в служе́ние спасе́нию на́шему! Ами́нь.",
    ],
  },
  {
    id: "mihail-usopshie",
    title: "Молитва за усопших Архангелу Михаилу",
    sched: [[9, 19], [11, 21]],
    timeLabel: "00:00",
    note: "Читается в полночь (00:00): 19 сентября — Чудо Архистратига в Хонех, 21 ноября — Собор Архистратигов. По преданию Архистратиг в эти ночи опускает крыло в огненное озеро и выводит души тех, о ком молятся на земле. Предание апокрифическое; церковное поминовение усопших — записки на Литургию, панихида, милостыня",
    namesMode: "inline-repose", // «(имена усопших…)» в тексте подставляются из настроек «Об упокоении»
    blocks: [
      "Святы́й Арха́нгеле Бо́жий Михаи́ле, е́сли мои́ сро́дники (имена усопших… и сро́дников по пло́ти до Ада́мова коле́на) нахо́дятся в огне́нном о́зере, то вы́веди их из ве́чного огня́ свои́м благослове́нным кры́лом и приведи́ их ко Престо́лу Бо́жию и умоли́ Го́спода на́шего Иису́са Христа́, что́бы прости́л им их грехи́. Ами́нь.",
    ],
  },
];

/* ---------- Утилиты ---------- */
function esc(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
function decodeEntities(s) {
  return s
    .replace(/&#8212;/g, "—").replace(/&#8230;/g, "…").replace(/&#183;/g, "·")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function getSettings() {
  return {
    reader: localStorage.getItem(LS_READER) || "Маккавеев",
    proxies: JSON.parse(localStorage.getItem(LS_PROXIES) || "null") || DEFAULT_PROXIES.slice(),
  };
}

/* ---------- Разбор страниц ---------- */
function stripToBlocks(html) {
  let body = html.slice(Math.max(0, html.indexOf("<body")));
  body = body.replace(/<script[\s\S]*?<\/script>/gi, " ")
             .replace(/<style[\s\S]*?<\/style>/gi, " ");
  let t = body
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6])>/gi, "\n\n")
    .replace(/<\/(td|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  t = decodeEntities(t);
  const blocks = [];
  let cur = [];
  for (const raw of t.split("\n")) {
    const line = raw.replace(/\u00a0/g, " ").trim();
    if (line === "") { if (cur.length) { blocks.push(cur); cur = []; } }
    else cur.push(line);
  }
  if (cur.length) blocks.push(cur);
  return blocks;
}

function parseMainPage(html, reader) {
  // дата из шапки
  const textOnly = decodeEntities(html.replace(/<[^>]+>/g, " "));
  const dm = textOnly.match(/(Понедельник|Вторник|Среда|Четверг|Пятница|Суббота|Воскресенье),\s*\d{1,2}\s+\S+\s+\d{4}\s+г\./);
  const dateStr = dm ? dm[0].trim() : "";
  // номер кафизмы у нужного читателя
  const km = html.match(new RegExp(escapeRegExp(reader) + "[\\s\\S]{0,400}?kathisma=(\\d+)"));
  return { date: dateStr, kathisma: km ? parseInt(km[1], 10) : null };
}

function isName(line) {
  const ABBREV = ["патр.", "еп.", "прот.", "архим.", "иер.", "отр.", "мл.", "бол.", "мон.", "схимон.", "игум.", "воина"];
  const STOP = ["и всех заповедавших", "Подаждь", "Псалтирь", "и яко Благ", "Темже", "Трисвятое", "Милосердный Господи", "Помяни, Господи"];
  if (!line || line.endsWith(":") || /\d/.test(line)) return false;
  if (STOP.some(k => line.includes(k))) return false;
  if (!/[А-ЯЁа-яё]/.test(line)) return false;
  if (line.length > 60) return false;
  if (ABBREV.some(a => line.includes(a)) || line.includes("со чад")) return true;
  const words = line.split(/\s+/);
  return words.length >= 1 && words.length <= 5 && line[0] !== line[0].toLowerCase() && line[0] !== "и";
}

function cutLine(line, marker) {
  const i = line.indexOf(marker);
  return i === -1 ? line : line.slice(0, i).trim();
}

function collectListBlocks(blocks) {
  const result = [];
  for (const block of blocks) {
    const nb = [];
    let ended = false;
    for (const raw of block) {
      let line = cutLine(cutLine(raw, "и всех заповедавших"), "и яко Благ");
      if (raw.includes("и всех заповедавших") || raw.includes("и яко Благ")) {
        if (isName(line)) nb.push(line);
        ended = true;
        break;
      }
      if (isName(line)) nb.push(line);
    }
    if (nb.length) result.push(nb);
    if (ended) break;
  }
  return result;
}

function findListBlocks(contentBlocks) {
  const lists = { living: [], deceased: [] };
  for (let i = 0; i < contentBlocks.length; i++) {
    const block = contentBlocks[i];
    const head = block.join(" ");
    let start = -1;
    for (let j = 0; j < block.length; j++) {
      if (/Спаси и помилуй рабов Твоих\s*:/.test(block[j])) { start = j; break; }
    }
    if (start !== -1) {
      const lst = collectListBlocks(contentBlocks.slice(i));
      if (lst.length && lists.living.length < 2) lists.living.push(lst[0]);
      continue;
    }
    if (head.includes("преставльшихся рабов Твоих") && lists.deceased.length === 0) {
      const lst = collectListBlocks(contentBlocks.slice(i));
      if (lst.length) lists.deceased = lst[0];
    }
  }
  return lists;
}

/* ---------- Сборка текста ---------- */
function slavonicNumber(n) {
  // церковнославянская цифра с титлом: 1 -> а҃, 12 -> в҃і, 85 -> п҃е҃
  const units = ["а", "в", "г", "д", "є", "ѕ", "з", "и", "ѳ"];
  const tens = ["і", "к", "л", "м", "н", "ѯ", "о", "п", "ч"];
  const hundreds = ["р", "с", "т", "у", "ф", "х", "ѱ", "ѡ"];
  let s = "";
  if (n >= 100) s += hundreds[Math.floor(n / 100) - 1];
  const r = n % 100;
  if (r > 0) {
    if (r < 10) s += units[r - 1];
    else if (r > 10 && r < 20) s += units[r - 11] + "і";
    else {
      s += tens[Math.floor(r / 10) - 1];
      if (r % 10) s += units[(r % 10) - 1];
    }
  }
  return s + "҃";
}

// slavonic.js хранит псалмы по кафизмам: {кафизма: {псалом: [[номер, текст], ...]}}.
// Разворачиваем в единый индекс по номерам псалмов — иначе slavonicPsalmLines
// находит вместо стихов объект кафизмы и падает ("find is not a function").
const SLAVONIC_BY_PSALM = {};
for (const kath of Object.values(SLAVONIC_PSLMS || {})) {
  for (const [ps, rows] of Object.entries(kath)) {
    if (!(ps in SLAVONIC_BY_PSALM)) SLAVONIC_BY_PSALM[ps] = rows;
  }
}

// Надписания псалмов по эталону azbyka: там надписание обёрнуто в <span class="cyn">
// («слова, добавленные переводчиками»). У 66 псалмов оно занимает в данных отдельную
// строку 1 (у 50/51/53/59 — строки 1–2): снимаем с него номер и сдвигаем нумерацию
// стихов на число строк надписания. У 42/70/104 надписание приклеено к началу первой
// строки перед стихом 1 — разделяем его на отдельную строку. У остальных надписание
// лежит в строке 0 данных (или отсутствует — псалмы 1, 2, 10, 13, 14, 24, 25, 27,
// 34, 36, 97, 98, 100, 102, 109, 140).
const PS_OVERLINE_LINES = {3:1,4:1,5:1,6:1,7:1,8:1,9:1,11:1,12:1,17:1,18:1,19:1,20:1,21:1,29:1,30:1,33:1,35:1,37:1,38:1,39:1,40:1,41:1,43:1,44:1,45:1,46:1,47:1,48:1,50:2,51:2,52:1,53:2,54:1,55:1,56:1,57:1,58:1,59:2,60:1,61:1,62:1,63:1,64:1,65:1,66:1,67:1,68:1,69:1,74:1,75:1,76:1,79:1,80:1,82:1,83:1,84:1,86:1,87:1,88:1,89:1,91:1,101:1,107:1,139:1,141:1};
const PS_OVERLINE_INLINE = {"42":"Ѱало́мъ дв҃дꙋ, не надпи́санъ ᲂу҆ є҆врє́й,","70":"Дв҃дꙋ ѱало́мъ, сынѡ́въ і҆ѡнада́вовыхъ и҆ пе́рвыхъ плѣ́ньшихсѧ, не надпи́санъ ᲂу҆ є҆врє́й,","104":"(А҆ллилꙋ́їа.)"};

function slavonicPsalmLines(n) {
  // строки псалма: заголовок с арабским номером, надписание, стихи с буквенными цифрами.
  // Надписание по эталону azbyka (span.cyn): в строке 0 данных; либо отдельной строкой 1
  // (у 50/51/53/59 — строки 1–2) — снимаем номер и сдвигаем нумерацию стихов; либо
  // приклеено к началу первой строки перед стихом 1 (42/70/104) — разделяем.
  const data = SLAVONIC_BY_PSALM[String(n)];
  if (!data) return null;
  const lines = ["Псаломъ " + n];
  const zero = data.find(d => d[0] === 0);
  if (zero && zero[1]) lines.push(zero[1]); // надписание из строки 0
  const k = PS_OVERLINE_LINES[n] || 0; // сколько строк данных занято надписанием
  if (k) lines.push(data.filter(d => d[0] >= 1 && d[0] <= k).map(d => d[1]).join(" "));
  const inlineOver = PS_OVERLINE_INLINE[String(n)];
  const rest = [];
  for (const [ln, txt] of data) {
    if (ln === 0 || (k && ln <= k)) continue;
    if (inlineOver && txt.startsWith(inlineOver)) {
      lines.push(inlineOver);
      lines.push(slavonicNumber(ln) + " " + txt.slice(inlineOver.length));
      continue;
    }
    rest.push([ln, txt]);
  }
  for (const [ln, txt] of rest) lines.push(slavonicNumber(ln - k) + " " + txt);
  return lines;
}

function buildTextFromParts(kathisma, frameBlocks, dateStr) {
  // каркас с сайта храма уже содержит списки и молитвы — заменяем только блоки псалмов
  const lo = KATHISMA_PSLMS[kathisma][0], hi = KATHISMA_PSLMS[kathisma][1];
  const out = [];
  if (dateStr) out.push(dateStr);
  out.push("Кафизма " + KATHISMA_WORDS[kathisma]);
  const ps = [];
  for (let p = lo; p <= hi; p++) ps.push(String(p));
  out.push("(псалмы " + ps.join(", ") + ")");
  out.push("");

  for (const block of frameBlocks) {
    const m = block.length && block[0].match(/^Псаломъ (\d+)$/);
    if (m && block.length >= 10) {
      const nums = [];
      for (const line of block) {
        const pm = line.match(/^Псаломъ (\d+)$/);
        if (pm) nums.push(parseInt(pm[1], 10));
      }
      if (nums.length) {
        for (const n of nums) {
          const ls = slavonicPsalmLines(n);
          if (ls) out.push(...ls, "");
        }
        continue;
      }
    }
    out.push(...block, "");
  }
  return out.join("\n");
}

function buildManualText(kathisma, lists, dateStr) {
  // офлайн/ручная сборка: каркас минимальный, списки берём из кэша
  const lo = KATHISMA_PSLMS[kathisma][0], hi = KATHISMA_PSLMS[kathisma][1];
  const out = [];
  if (dateStr) out.push(dateStr);
  out.push("Кафизма " + KATHISMA_WORDS[kathisma]);
  out.push("");
  out.push("Приидите, поклонимся Цареви нашему Богу. (поклон)",
           "Приидите, поклонимся и припадем Христу, Цареви нашему Богу. (поклон)",
           "Приидите, поклонимся и припадем Самому Христу, Цареви и Богу нашему. (поклон)", "");
  for (let n = lo; n <= hi; n++) {
    const ls = slavonicPsalmLines(n);
    if (ls) out.push(...ls, "");
  }
  const LIVING_HDR = "Милосердный Господи, да будет воля Твоя Святая, хотящая всем спастися и в разум истины прийти. Спаси и помилуй рабов Твоих:";
  const LIVING_PRAYER = "и всех заповедавших нам молитися о них. Подаждь нам, Господи, душевный мир и телесное здравие, прости всякое согрешение, вольное и невольное, огради от врагов видимых и невидимых, малодушных укрепи, заблудших обрати, всех же нас утверди в любви Твоей, да пребудем с Тобой во веки.";
  const DECEASED_HDR = "Помяни, Господи, Боже наш, в вере и надежди живота вечнаго преставльшихся рабов Твоих, братий и сестер наших:";
  const DECEASED_PRAYER = "и яко Благ и Человеколюбец отпущаяй грехи и потребляяй неправды, ослаби, остави и прости вся вольная их согрешения и невольная, избави их вечная муки и огня геенскаго и даруй им причастие и наслаждение вечных Твоих благих, уготованных любящим Тя: аще бо и согрешиша, но не отступиша от Тебе, и несумненно во Отца и Сына и Святаго Духа, Бога Тя в Троице славимаго вероваша, и Единицу в Троице и Троицу во Единстве, православно даже до последняго своего издыхания исповедаша.";
  const living = (lists && lists.living) || [];
  const deceased = (lists && lists.deceased) || [];
  let inserted = 0;
  for (let s = 0; s < 3; s++) {
    out.push("Слава:", "");
    if (s < 2 && living[s]) {
      out.push(LIVING_HDR, "");
      for (const b of living[s]) out.push(...b, "");
      out.push(LIVING_PRAYER, "");
    } else if (s === 2 && deceased.length) {
      out.push(DECEASED_HDR, "");
      for (const b of deceased) out.push(...b, "");
      out.push(DECEASED_PRAYER, "");
      out.push("Темже милостив тем буди, и веру, яже в Тя вместо дел вмени, и со святыми Твоими, яко Щедр, упокой: несть бо человека, иже поживет и не согрешит. Но Ты Един еси кроме всякаго греха, и правда Твоя, правда во веки, и Ты еси Един Бог милостей и щедрот, и человеколюбия, и Тебе славу возсылаем, Отцу и Сыну и Святому Духу, ныне и присно и во веки веков.", "");
    } else {
      out.push("[Список имён недоступен — нет связи с сайтом храма]", "");
    }
    inserted++;
  }
  return out.join("\n");
}

function frameOnlyPsalms(kathisma, note) {
  // каркас без списков: только начало и славянские псалмы (офлайн-вариант)
  const lo = KATHISMA_PSLMS[kathisma][0], hi = KATHISMA_PSLMS[kathisma][1];
  const out = ["", "Кафизма " + KATHISMA_WORDS[kathisma], "", "(псалмы " + lo + "–" + hi + ")", ""];
  out.push("Приидите, поклонимся Цареви нашему Богу. (поклон)",
           "Приидите, поклонимся и припадем Христу, Цареви нашему Богу. (поклон)",
           "Приидите, поклонимся и припадем Самому Христу, Цареви и Богу нашему. (поклон)", "");
  for (let n = lo; n <= hi; n++) {
    const ls = slavonicPsalmLines(n);
    if (ls) out.push(...ls, "");
  }
  out.push(note || "[Списки имён недоступны офлайн — включите связь и обновите]");
  return out.join("\n");
}

/* ---------- Сеть через прокси ---------- */
async function fetchViaProxies(url, timeoutMs) {
  const { proxies } = getSettings();
  for (const tpl of proxies) {
    const target = tpl.replace("{url}", encodeURIComponent(url));
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs || 30000);
      const resp = await fetch(target, { signal: ctrl.signal, headers: { "Accept": "text/html,*/*" } });
      clearTimeout(timer);
      if (!resp.ok) continue;
      const text = await resp.text();
      if (text && text.length > 500) return text;
    } catch (e) { /* следующий прокси */ }
  }
  return null;
}

/* ---------- Обновление дня ---------- */
const WEEKDAYS = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"];
const MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня",
                    "июля", "августа", "сентября", "октября", "ноября", "декабря"];

function moscowDateStr() {
  // «Пятница, 18 декабря 2026 г.» — в формате расписания сайта храма
  const d = new Date(Date.now() + (180 + new Date().getTimezoneOffset()) * 60000);
  return WEEKDAYS[(d.getUTCDay() + 6) % 7] + ", " + d.getUTCDate() + " " +
         MONTHS_GEN[d.getUTCMonth()] + " " + d.getUTCFullYear() + " г.";
}

async function updateDaily(force) {
  viewMode = "daily";
  viewingRule = null;
  viewingManual = null; // ⟳ по умолчанию — обновление чтения дня
  const settings = getSettings();
  const todayStr = moscowDateStr();

  // 1) автообновлённый файл — всегда первым, без прокси
  let latest = null;
  try {
    const r = await fetch("data/latest.json", { cache: "no-store" });
    if (r.ok) latest = await r.json();
  } catch (e) { /* нет файла — норм */ }

  // статус ночной автосборки: сообщила ли она, что вёрстка сайта храма изменилась
  let serverStatus = null;
  try {
    const sr = await fetch("data/status.json", { cache: "no-store" });
    if (sr.ok) serverStatus = await sr.json();
  } catch (e) { /* нет файла — норм */ }

  if (latest && latest.text && latest.date === todayStr) {
    saveToday({ date: latest.date, kathisma: latest.kathisma, text: latest.text, source: "автообновление", ts: Date.now() });
    render(latest.text, latest.date, latest.kathisma, "автообновлённый файл");
    clearSiteAlert();
    return;
  }

  // 2) свежего файла нет — сначала показываем сохранённое, потом пробуем сайт храма через прокси
  const cached = JSON.parse(localStorage.getItem(LS_CACHE_TODAY) || "null");
  if (cached && cached.text) {
    render(cached.text, cached.date, cached.kathisma, "кэш");
    setStatus("Показано сохранённое чтение; пробую обновить с сайта храма…");
  } else {
    setStatus("Обновляю данные с сайта храма…");
  }
  const mainHtml = await fetchViaProxies(HRAM_MAIN, 12000);
  if (mainHtml) {
    const { date, kathisma } = parseMainPage(mainHtml, settings.reader);
    if (!kathisma || !KATHISMA_PSLMS[kathisma] || !date) {
      // страница загрузилась, но узнаваемых элементов нет — вёрстка сайта храма изменилась
      const r = (latest && latest.kathisma) || (cached && cached.kathisma) || 1;
      if (cached && cached.text) {
        setStatus("Сайт храма изменился — обновление не работает. Нужна новая версия программы. Показано чтение «" + (cached.date || "без даты") + "».");
      } else {
        render(frameOnlyPsalms(r), latest ? latest.date : "", r, "офлайн");
        setStatus("Сайт храма изменился — обновление не работает. Нужна новая версия программы.");
      }
      showSiteAlert(!kathisma || !KATHISMA_PSLMS[kathisma]
        ? "на главной странице расписания не найдена строка читателя «" + (settings.reader || "") + "» с кафизмой" + (!date ? " и дата чтения" : "")
        : "не удалось разобрать дату чтения на главной странице расписания");
      return;
    }
    const kHtml = await fetchViaProxies(HRAM_KATH + kathisma, 12000);
    if (kHtml) {
      const blocks = stripToBlocks(kHtml);
      const s = blocks.findIndex(b => b.join(" ").includes("Приидите, поклонимся"));
      const psalmBlocks = blocks.filter(b => /^Псаломъ \d+$/.test(b[0]) && b.length >= 10);
      if (s === -1 || psalmBlocks.length === 0) {
        const r = kathisma || (latest && latest.kathisma) || (cached && cached.kathisma) || 1;
        if (cached && cached.text) {
          setStatus("Сайт храма изменился — обновление не работает. Нужна новая версия программы. Показано чтение «" + (cached.date || "без даты") + "».");
        } else {
          render(frameOnlyPsalms(r), latest ? latest.date : "", r, "офлайн");
          setStatus("Сайт храма изменился — обновление не работает. Нужна новая версия программы.");
        }
        showSiteAlert(s === -1
          ? "на странице кафизмы не найдено начало текста («Приидите, поклонимся»)"
          : "на странице кафизмы не найдены блоки псалмов");
        return;
      }
      const e = blocks.findIndex(b => b.join(" ").includes("Найдите нас"));
      const content = blocks.slice(s, e > s ? e : undefined);
      const lists = findListBlocks(content);
      localStorage.setItem(LS_LISTS + kathisma, JSON.stringify(lists));
      const text = buildTextFromParts(kathisma, content, date);
      saveToday({ date, kathisma, text, source: "сайт храма (через прокси)", ts: Date.now() });
      render(text, date, kathisma, "напрямую с сайта");
      clearSiteAlert();
      setStatus("Обновлено с сайта храма: " + (date || todayStr));
      return;
    }
  }

  // 3) прокси не помогли — сохранённые данные не трогаем
  const changed = serverReportedChange(serverStatus);
  if (cached && cached.text) {
    render(cached.text, cached.date, cached.kathisma, "кэш от " + new Date(cached.ts).toLocaleString("ru-RU"));
    setStatus(changed
      ? "Сайт храма изменился — обновление не работает. Нужна новая версия программы. Показано чтение «" + (cached.date || "без даты") + "»."
      : "Сайт храма недоступен — показано чтение «" + (cached.date || "без даты") + "». Повторите обновление позже.");
    if (changed) showSiteAlert("ночная автосборка сообщила: «" + (serverStatus.detail || "вёрстка сайта изменилась") + "»");
    return;
  }

  // 4) и кэша нет — офлайн-каркас без списков
  setStatus(changed
    ? "Сайт храма изменился — обновление не работает. Нужна новая версия программы. Псалмы показаны без списков имён."
    : "Нет связи с сайтом храма. Псалмы показаны без списков имён.");
  if (changed) showSiteAlert("ночная автосборка сообщила: «" + (serverStatus.detail || "вёрстка сайта изменилась") + "»");
  const n = (latest && latest.kathisma) || (cached && cached.kathisma) || 1;
  render(frameOnlyPsalms(n), latest ? latest.date : "", n, "офлайн");
}

function saveToday(entry) {
  localStorage.setItem(LS_CACHE_TODAY, JSON.stringify(entry));
  const hist = JSON.parse(localStorage.getItem(LS_HISTORY) || "[]");
  const withoutSame = hist.filter(h => h.date !== entry.date);
  withoutSame.unshift(entry);
  localStorage.setItem(LS_HISTORY, JSON.stringify(withoutSame.slice(0, 60)));
}

/* ---------- Отображение ---------- */
let curKath = 1;
let viewingManual = null; // номер кафизмы, открытой вручную: ⟳ обновляет её списки, не возвращая к чтению дня
let showKathSeq = 0;      // защита от гонки: фоновая загрузка списков не перекрывает более новый выбор
let viewMode = "daily";   // menu | daily | kathisma | rule | readings — где мы сейчас
let viewingRule = null;   // "utro" | "vecher" — открытое правило; ⟳ перечитывает его
const VERSE_RE = /^(?:[\u0400-\u04FF\uA640-\uA69F]+҃|\d+:\d+)\s/; // строка начинается с буквенной цифры + титло или номера стиха «гл:ст» (чтения дня)

let inNamesList = false;
const STOP_RE = /^(Псаломъ|Слава|И ныне:|Псалтирь|Трисвятое|Таже|Господи|Приидите|Благодарим|и яко Благ|Темже милостив|\(Поклон)/;
const lineDiv = (l) => '<div class="ln">' + esc(l) + "</div>";
/* строка стиха: номер стиха в начале строки выделяем красным, как надписания */
const verseDiv = (l) => {
  const m = l.match(VERSE_RE);
  if (!m) return lineDiv(l);
  return '<div class="ln"><span class="vnum">' + esc(m[0].trim()) + "</span> " + esc(l.slice(m[0].length)) + "</div>";
};

/* v12: красные молитвенные строки в кафизмах — как подзаголовки псалмов.
   В правилах (utro/vecher) те же строки не красим: там это обычный текст. */
const RED_FULL_RE = /^(Слава, и ныне:|Слава:|И ныне:|Трисвятое по Отче наш:)$/;
const RED_START_RE = /^(Аллилу[иі]а|Слава Тебе, Боже|Господи, помилуй)/;
const RED_PREFIX_RE = /^(Таже тропари, глас \d+:|Тропарь, глас \d+:|Тропари, глас \d+:|Слава:|И ныне:)\s/;
function markLine(l) {
  if (!viewingRule) {
    const lp = l.replace(/\u0301/g, "");
    if (RED_FULL_RE.test(lp) || RED_START_RE.test(lp)) {
      return '<div class="ln m-red">' + esc(l) + "</div>";
    }
    const pm = RED_PREFIX_RE.exec(lp);
    if (pm) {
      const cut = pm[1].length;
      return '<div class="ln"><span class="mark">' + esc(l.slice(0, cut)) + "</span>" + esc(l.slice(cut)) + "</div>";
    }
  }
  return VERSE_RE.test(l) ? verseDiv(l) : lineDiv(l);
}

function shortDate(s) {
  const W = { "Понедельник": "Пн", "Вторник": "Вт", "Среда": "Ср", "Четверг": "Чт", "Пятница": "Пт", "Суббота": "Сб", "Воскресенье": "Вс" };
  const M = { "января": "01", "февраля": "02", "марта": "03", "апреля": "04", "мая": "05", "июня": "06", "июля": "07", "августа": "08", "сентября": "09", "октября": "10", "ноября": "11", "декабря": "12" };
  const m = s.match(/^(Понедельник|Вторник|Среда|Четверг|Пятница|Суббота|Воскресенье),\s*(\d{1,2})\s+(\S+)\s*(\d{4})?/);
  if (!m || !M[m[3]]) return s;
  return W[m[1]] + ", " + m[2] + "." + M[m[3]];
}

/* «Кафизма N» — отдельный блок: если сборка приклеила заголовок к следующему блоку, разделяем */
function splitKathismaBlocks(text) {
  const blocks = text.split("\n\n");
  let need = false;
  const out = [];
  for (const b of blocks) {
    const lines = b.split("\n");
    if (lines.length > 1 && /^Кафизма /.test(lines[0])) {
      out.push(lines[0], lines.slice(1).join("\n"));
      need = true;
    } else out.push(b);
  }
  return need ? out.join("\n\n") : text;
}

function render(text, dateStr, kathisma, source) {
  text = splitKathismaBlocks(text);
  document.getElementById("date-line").textContent = dateStr ? shortDate(dateStr) : "";
  document.getElementById("kathisma-line").textContent = typeof kathisma === "string"
    ? ((dateStr ? "· " : "") + kathisma)
    : (kathisma ? ((dateStr ? "· " : "") + "Кафизма " + kathisma) : "");
  const pr = document.getElementById("psalm-range-line");
  if (pr) pr.textContent = KATHISMA_PSLMS[kathisma]
    ? "Псалмы " + KATHISMA_PSLMS[kathisma][0] + "–" + KATHISMA_PSLMS[kathisma][1] : "";
  if (typeof kathisma === "number") curKath = kathisma;
  const c = document.getElementById("content");
  c.innerHTML = "";
  inNamesList = false;
  let headDone = false;
  for (const block of text.split("\n\n")) {
    const lines = block.split("\n");
    if (!headDone) {
      headDone = true;
      // шапка: дата / кафизма / список псалмов — только если она есть в данных;
      // иначе первый блок (например «Кафизма N») рендерится как обычный блок текста
      if (lines[0] && /^(Понедельник|Вторник|Среда|Четверг|Пятница|Суббота|Воскресенье),/.test(lines[0])) {
        ["date-line", "kathisma-title", "psalm-range"].forEach((cls, i) => {
          if (i >= lines.length) return;
          const d = document.createElement("div");
          d.className = "blk " + cls;
          d.textContent = lines[i];
          c.appendChild(d);
        });
        continue;
      }
    }
    const div = document.createElement("div");
    const t = lines.join(" ");
    if (/^Псалтирь$/.test(t.trim())) continue; // слово «Псалтирь» из данных не показываем
    if (/^Псаломъ (\d+)$/.test(lines[0])) {
      div.className = "blk psalm";
      let inner = '<div class="psalm-top"><div class="psalm-header">Псаломъ <span class="psnum">' + RegExp.$1 + "</span></div>";
      let verses = lines.slice(1);
      if (verses.length && !VERSE_RE.test(verses[0])) {
        inner += '<div class="overtext">' + lineDiv(verses[0]) + "</div>";
        verses = verses.slice(1);
      }
      inner += "</div>";
      inner += verses.map(verseDiv).join("");
      div.innerHTML = inner;
    } else {
      if (lines[0] && lines[0].startsWith("///")) {
        div.className = "blk note";
        div.innerHTML = lines.map((l) => markLine(l.replace(/^\/\/\/ ?/, ""))).join("");
        c.appendChild(div);
        continue;
      }
      const tPlain = t.replace(/\u0301/g, ""); // без ударений: молитвы правил с ударениями попадают в те же классы
      if (/^Слава:?\s*$/.test(tPlain)) div.className = "blk slava";
      else if (/^Кафизма /.test(tPlain)) div.className = "blk kathisma-title";
      else if (/^(Утренние молитвы|Молитвы на сон грядущим|Чтения дня)$/.test(tPlain)) { div.className = "blk kathisma-title"; inNamesList = false; }
      else if (t.length < 120 && /^(Молитва|Начало обычное|Тропари|Песнь|Символ веры|Окончание молитв|Молитвенное призывание|Апостол:|Евангелие:|Ветхий Завет:)/.test(tPlain)) { div.className = "blk block-title"; inNamesList = false; }
      else if (/^(Милосердный Господи|Помяни, Господи|Спаси, Господи|Упокой, Господи)/.test(tPlain)) {
        div.className = "blk list-header";
        div.innerHTML = lineDiv(lines[0]);
        c.appendChild(div);
        if (lines.length > 1) {
          const d2 = document.createElement("div");
          d2.className = "blk names";
          d2.innerHTML = lines.slice(1).map(lineDiv).join("");
          c.appendChild(d2);
        }
        inNamesList = true;
        continue;
      }
      else if (inNamesList) {
        // в списке имён остаёмся в шрифте имён до маркера конца списка —
        // добавленные свои имена не должны переключать стиль у последующих блоков
        const tailIdx = lines.findIndex((l) => l.indexOf("и всех заповедавших нам молитися о них.") !== -1);
        if (tailIdx !== -1) {
          // имя и окончание молитвы слиты одной строкой — разделяем:
          // имя остаётся в шрифте имён, окончание — цветом «Милосердый Господи»
          const m2 = /^(.*\S) (и всех заповедавших нам молитися о них\..*)$/.exec(lines[tailIdx]);
          const head = lines.slice(0, tailIdx).filter((l) => l.trim());
          if (head.length) {
            const dn = document.createElement("div");
            dn.className = "blk names";
            dn.innerHTML = head.map(lineDiv).join("");
            c.appendChild(dn);
          }
          if (m2) {
            const dn2 = document.createElement("div");
            dn2.className = "blk names";
            dn2.innerHTML = lineDiv(m2[1]);
            c.appendChild(dn2);
            const dt = document.createElement("div");
            dt.className = "blk list-header";
            dt.innerHTML = lineDiv(m2[2]);
            c.appendChild(dt);
          } else {
            const dt = document.createElement("div");
            dt.className = "blk list-header";
            dt.innerHTML = lineDiv(lines[tailIdx]);
            c.appendChild(dt);
          }
          const rest = lines.slice(tailIdx + 1).filter((l) => l.trim());
          if (rest.length) {
            const dn3 = document.createElement("div");
            dn3.className = "blk names";
            dn3.innerHTML = rest.map(lineDiv).join("");
            c.appendChild(dn3);
          }
          inNamesList = false;
          continue;
        }
        if (/^(и всех заповедавших|и яко Благ|Темже милостив)/.test(t)) { inNamesList = false; div.className = "blk list-header"; }
        else if (STOP_RE.test(t)) { inNamesList = false; div.className = "blk prayer"; }
        else div.className = "blk names";
      }
      else if (/^(и всех заповедавших|и яко Благ|Темже милостив)/.test(t)) { div.className = "blk list-header"; inNamesList = false; }
      else if (/^Приидите/.test(t)) { div.className = "blk prayer"; inNamesList = false; }
      else if (t.length > 250) { div.className = "blk psalm"; inNamesList = false; }
      else {
        if (STOP_RE.test(t)) inNamesList = false;
        div.className = inNamesList ? "blk names" : "blk";
      }
      div.innerHTML = lines.map((l) => markLine(l)).join("");
    }
    c.appendChild(div);
  }
  window.scrollTo({ top: 0 });
}

let statusTimer = null;
function setStatus(msg) {
  const bar = document.getElementById("status-bar");
  const t = document.getElementById("status-text");
  if (!bar || !t) return;
  t.textContent = msg || "";
  if (msg) {
    bar.classList.add("shown");
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => bar.classList.remove("shown"), 6000);
  } else {
    bar.classList.remove("shown");
    clearTimeout(statusTimer);
  }
}

/* ---------- Предупреждение об изменении сайта храма (v7) ---------- */
function isFreshStatus(st) {
  try { return Date.now() - new Date(st.checked_at).getTime() < 72 * 3600 * 1000; } catch (e) { return false; }
}

function serverReportedChange(st) {
  return st && st.status === "site_changed" && isFreshStatus(st);
}

function showSiteAlert(detail) {
  let el = document.getElementById("site-alert");
  if (!el) {
    el = document.createElement("div");
    el.id = "site-alert";
    el.style.cssText = "background:#fdecea;border:1px solid #e39a94;color:#7a1c14;" +
      "padding:10px 14px;margin:8px 0;border-radius:8px;font-size:0.95em;line-height:1.45;";
    const c = document.getElementById("content");
    c.parentNode.insertBefore(el, c);
  }
  el.innerHTML = "<b>Сайт храма изменился.</b> " + esc(detail || "") +
    ". Обновление данных больше не работает, показано сохранённое чтение. <b>Нужна новая версия программы.</b>";
}

function clearSiteAlert() {
  const el = document.getElementById("site-alert");
  if (el) el.remove();
}

/* ---------- Настройки и история ---------- */
function openModal(id) { document.getElementById(id).classList.remove("hidden"); }
function closeModal(id) { document.getElementById(id).classList.add("hidden"); }

function showHistory() {
  const hist = JSON.parse(localStorage.getItem(LS_HISTORY) || "[]");
  const list = document.getElementById("history-list");
  list.innerHTML = "";
  if (!hist.length) { list.textContent = "Пока пусто — записи появятся после первых обновлений."; return; }
  for (const h of hist) {
    const item = document.createElement("div");
    item.className = "hist-item";
    item.innerHTML = "<b>" + esc(h.date || "(дата неизвестна)") + "</b> — кафизма " + h.kathisma +
      "<br><small>" + new Date(h.ts).toLocaleString("ru-RU") + "</small>";
    item.addEventListener("click", () => {
      closeModal("history-modal");
      viewingManual = null;
      viewMode = "kathisma";
      render(h.text, h.date, h.kathisma, "история");
      setStatus("Показана запись истории за " + (h.date || ""));
    });
    list.appendChild(item);
  }
}

/* ---------- Инициализация ---------- */
document.getElementById("btn-update").addEventListener("click", () => {
  // в кафизме, открытой вручную («След. ›», «← Каф.», «Показать»), ⟳ обновляет
  // списки имён именно её и остаётся на месте; чтение дня это не сбрасывает
  if (viewingManual != null) {
    const n = viewingManual;
    setStatus("Обновляю списки имён кафизмы " + n + " с сайта храма…");
    fetchKathLists(n).then((fresh) => {
      if (viewingManual !== n) return; // пока грузилось, перешли в другую кафизму
      if (fresh) {
        localStorage.setItem(LS_LISTS + n, JSON.stringify(fresh));
        render(buildManualText(n, fresh, ""), "", n, "с сайта храма");
        setStatus("Кафизма " + n + ": списки имён обновлены с сайта храма.");
      } else {
        setStatus("Сайт храма недоступен — списки имён не обновились. Остались в кафизме " + n + ".");
      }
    });
    return;
  }
  // в открытом правиле ⟳ просто перечитывает его с текущими именами из настроек
  if (viewMode === "rule" && viewingRule) {
    const which = viewingRule;
    const data = rulesCache[which];
    if (data) {
      const label = (which === "utro" ? "Утреннее" : "Вечернее") + " правило";
      render(ruleText(data), "", label, "правило");
      setStatus(label + " перечитано с текущими именами из настроек.");
    } else showRule(which);
    return;
  }
  // в чтениях дня ⟳ перезагружает файл месяца
  if (viewMode === "readings") {
    const ds = moscowISODate();
    setStatus("Загружаю чтения дня…");
    ensureReadings(ds, true).then((day) => {
      if (viewMode !== "readings") return;
      if (day) {
        render(readingsText(day), moscowDateStr(), "Чтения дня", "чтения дня");
        setStatus("Чтения дня обновлены.");
      } else {
        setStatus("Чтения дня недоступны: нет сети и кэша за этот день.");
      }
    });
    return;
  }
  updateDaily(true);
});
document.getElementById("btn-font-plus").addEventListener("click", () => (viewMode === "menu" ? setMenuFont : setFont)(+1));
document.getElementById("btn-font-minus").addEventListener("click", () => (viewMode === "menu" ? setMenuFont : setFont)(-1));
(function () { const bh = document.getElementById("btn-history"); if (bh) bh.addEventListener("click", showHistory); })();
document.getElementById("btn-settings").addEventListener("click", () => {
  const s = getSettings();
  document.getElementById("reader-input").value = s.reader;
  document.getElementById("proxy-input").value = s.proxies.join("\n");
  const hn = document.getElementById("health-names");
  if (hn) hn.value = localStorage.getItem(LS_NAMES_HEALTH) || "";
  const rn = document.getElementById("repose-names");
  if (rn) rn.value = localStorage.getItem(LS_NAMES_REPOSE) || "";
  const cn = document.getElementById("clergy-names");
  if (cn) cn.value = localStorage.getItem(LS_NAMES_CLERGY) || "";
  openModal("settings-modal");
});
document.querySelectorAll(".close").forEach(b => b.addEventListener("click", () => closeModal(b.dataset.close)));
document.getElementById("btn-manual").addEventListener("click", () => {
  const n = parseInt(document.getElementById("manual-kathisma").value, 10);
  if (!(n >= 1 && n <= 20)) return;
  closeModal("settings-modal");
  viewMode = "kathisma";
  showKathisma(n);
});

async function fetchKathLists(n) {
  // списки имён лежат на странице кафизмы сайта храма; для «чужих» кафизм
  // (не сегодняшней) их раньше никто не кэшировал — поэтому и не показывались
  const kHtml = await fetchViaProxies(HRAM_KATH + n, 12000);
  if (!kHtml) return null;
  const blocks = stripToBlocks(kHtml);
  const s = blocks.findIndex(b => b.join(" ").includes("Приидите, поклонимся"));
  if (s === -1) return null;
  const e = blocks.findIndex(b => b.join(" ").includes("Найдите нас"));
  const content = blocks.slice(s, e > s ? e : undefined);
  const lists = findListBlocks(content);
  return (lists && (lists.living.length || lists.deceased.length)) ? lists : null;
}

function showKathisma(n) {
  if (!(n >= 1 && n <= 20)) return;
  viewMode = "kathisma";
  viewingManual = n;
  const seq = ++showKathSeq;
  const lists = JSON.parse(localStorage.getItem(LS_LISTS + n) || "null");
  const haveLists = !!(lists && (lists.living.length || lists.deceased.length));
  if (haveLists) {
    render(buildManualText(n, lists, ""), "", n, "вручную (кэш списков)");
    setStatus("Показана кафизма " + n + " со списками из кэша. Обновляю списки с сайта храма…");
  } else {
    render(frameOnlyPsalms(n, "[Списки имён этой кафизмы ещё не загружены — подгружаю с сайта храма, нажмите ⟳ для повтора]"), "", n, "офлайн");
    setStatus("Кафизма " + n + ": псалмы показаны, списки имён подгружаю с сайта храма…");
  }
  fetchKathLists(n).then((fresh) => {
    if (seq !== showKathSeq || viewingManual !== n) return; // перешли в другую кафизму
    if (fresh) {
      localStorage.setItem(LS_LISTS + n, JSON.stringify(fresh));
      render(buildManualText(n, fresh, ""), "", n, "с сайта храма");
      setStatus("Кафизма " + n + ": списки имён обновлены с сайта храма.");
    } else if (haveLists) {
      setStatus("Показана кафизма " + n + " со списками из кэша (сайт храма недоступен).");
    } else {
      setStatus("Не удалось загрузить списки имён с сайта храма. Нажмите ⟳, чтобы повторить.");
    }
  });
}
document.getElementById("btn-prev-k").addEventListener("click", () => showKathisma(curKath - 1));
document.getElementById("btn-next-k").addEventListener("click", () => showKathisma(curKath + 1));

function manualFrame(n) {
  return [
    ["Приидите, поклонимся Цареви нашему Богу. (поклон)",
     "Приидите, поклонимся и припадем Христу, Цареви нашему Богу. (поклон)",
     "Приидите, поклонимся и припадем Самому Христу, Цареви и Богу нашему. (поклон)"],
    ["Псалтирь"],
    ["Слава:"], ["Слава:"], ["Слава:"],
  ];
}

function setFont(delta) {
  let px = parseInt(localStorage.getItem(LS_FONT) || "18", 10) + delta * 2;
  px = Math.max(13, Math.min(44, px));
  localStorage.setItem(LS_FONT, String(px));
  document.documentElement.style.setProperty("--font-size", px + "px");
}
/* v12.9.14: шрифт главного экрана — своя настройка; кнопки в меню меняют только его,
   шрифты внутри блоков (чтение, правило, слушание) остаются как настроены в блоке */
function setMenuFont(delta) {
  let px = parseInt(localStorage.getItem(LS_FONT_MENU) || "18", 10) + delta * 2;
  px = Math.max(13, Math.min(44, px));
  localStorage.setItem(LS_FONT_MENU, String(px));
  document.documentElement.style.setProperty("--menu-size", px + "px");
}
setFont(0);
setMenuFont(0);

document.getElementById("settings-modal").addEventListener("change", (e) => {
  if (e.target.id === "reader-input") localStorage.setItem(LS_READER, e.target.value.trim() || "Маккавеев");
  if (e.target.id === "proxy-input") {
    const list = e.target.value.split("\n").map(x => x.trim()).filter(Boolean);
    if (list.length) localStorage.setItem(LS_PROXIES, JSON.stringify(list));
  }
  if (e.target.id === "health-names") localStorage.setItem(LS_NAMES_HEALTH, e.target.value.trim());
  if (e.target.id === "repose-names") localStorage.setItem(LS_NAMES_REPOSE, e.target.value.trim());
  if (e.target.id === "clergy-names") localStorage.setItem(LS_NAMES_CLERGY, e.target.value.trim());
});


/* ============================================================
   Постраничный режим (CSS-колонки), режим чтения, тапы и свои имена (v5)
   ============================================================ */
const LS_PAGER = "psalt_pager";
const LS_NAMES_HEALTH = "psalt_names_health";
const LS_NAMES_REPOSE = "psalt_names_repose";
const LS_NAMES_CLERGY = "psalt_names_clergy";
let curPage = 0;
let pageCount = 1;
let lastRenderArgs = null;  // [text, dateStr, kathisma, source] — исходный текст
let lastInjected = null;    // текст с добавленными своими именами
let columnsOK = true;       // поддержка column-fill:auto у браузера

function readingPaged() {
  return columnsOK && (localStorage.getItem(LS_PAGER) || "paged") !== "scroll";
}

/* ---------- Свои имена из настроек ---------- */
/* Вставляются по одному в строку в конец блока
   «Александра / бол. Ирину / Димитрия / отр. Георгия / Ирину / Ксению» (о здравии)
   и блока «Виктора / Михаила / Валентину» (об упокоении). */
const HEALTH_SIG = ["Александра", "бол. Ирину", "Димитрия"];
const REPOSE_SIG = ["Виктора", "Михаила", "Валентину"];

function parseNames(raw) {
  return (raw || "").split(/[\n,;]+/).map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean);
}

function injectNames(raw) {
  let text = raw;
  try {
    const health = parseNames(localStorage.getItem(LS_NAMES_HEALTH));
    const repose = parseNames(localStorage.getItem(LS_NAMES_REPOSE));
    const clergy = parseNames(localStorage.getItem(LS_NAMES_CLERGY));
    if (!health.length && !repose.length && !clergy.length) return text;
    const blocks = text.split("\n\n");
    const patch = (sig, names) => {
      for (let i = 0; i < blocks.length; i++) {
        const lines = blocks[i].split("\n");
        let ok = true;
        for (let k = 0; k < sig.length; k++) {
          if ((lines[k] || "").trim() !== sig[k]) { ok = false; break; }
        }
        if (!ok) continue;
        const have = {};
        lines.forEach((l) => { have[l.trim()] = 1; });
        const add = names.filter((n) => !have[n]);
        if (add.length) lines.push(...add);
        blocks[i] = lines.join("\n");
        break;
      }
    };
    const patchClergy = () => {
      for (let i = 0; i < blocks.length; i++) {
        if (blocks[i].indexOf("патр. Алексия") === -1
            && !blocks[i].startsWith("Помяни, Господи, Боже наш, в вере и надежди")) continue;
        const lines = blocks[i].split("\n");
        const have = {};
        lines.forEach((l) => { have[l.trim()] = 1; });
        const add = clergy.filter((n) => !have[n]);
        if (add.length) lines.push(...add);
        blocks[i] = lines.join("\n");
        break;
      }
    };
    if (health.length) patch(HEALTH_SIG, health);
    if (repose.length) patch(REPOSE_SIG, repose);
    if (clergy.length) patchClergy();
    text = blocks.join("\n\n");
  } catch (e) { /* без имён */ }
  return text;
}

/* ---------- Постраничный режим на CSS-колонках ---------- */
const baseRender = render;
let resumePage = null; // v12: восстановление «Продолжить со страницы N»
function applyResume() {
  if (resumePage == null) return;
  const p = resumePage;
  resumePage = null;
  if (pageCount > 1 && p > 0) showPage(Math.min(p, pageCount - 1));
}

/* v12: отметки «прочитано» — для зелёных галочек на кнопках меню */
function sectionId() {
  if (viewMode === "rule" && viewingRule) return viewingRule;
  if (viewMode === "readings") return "readings";
  if (viewMode === "daily") return "daily";
  return null;
}
function markDone(section) {
  if (!section) return;
  try {
    const ds = moscowISODate();
    const cur = JSON.parse(localStorage.getItem(LS_DONE) || "null");
    const d = cur && cur.date === ds ? cur : { date: ds, done: {} };
    d.done[section] = true;
    localStorage.setItem(LS_DONE, JSON.stringify(d));
  } catch (e) { /* без отметок */ }
}
function doneState(section) {
  try {
    const ds = moscowISODate();
    const cur = JSON.parse(localStorage.getItem(LS_DONE) || "null");
    return !!(cur && cur.date === ds && cur.done && cur.done[section]);
  } catch (e) { return false; }
}

function contentInner(content) {
  const cs = getComputedStyle(content);
  return Math.max(200,
    content.clientWidth - parseFloat(cs.paddingLeft || "0") - parseFloat(cs.paddingRight || "0"));
}

function clearColumnStyles(content) {
  content.style.height = "";
  content.style.columnWidth = "";
  content.style.columnGap = "";
  content.style.columnFill = "";
}

function updateIndicator() {
  const pi = document.getElementById("page-indicator");
  if (pi) pi.textContent = readingPaged() ? ((curPage + 1) + " / " + pageCount) : "—";
}

/* меряем и раскладываем контент на колонки-страницы */
function paginateCore() {
  if (!readingPaged()) return;
  const content = document.getElementById("content");
  window.scrollTo(0, 0);
  const top = content.getBoundingClientRect().top;
  // высоту задаём ДО замера ширины: иначе появление скроллбара у тела
  // меняет ширину и ломает подсчёт страниц
  content.style.height = Math.max(180, window.innerHeight - top - 14) + "px";
  const inner = contentInner(content);
  content.style.columnWidth = inner + "px";
  content.style.columnGap = "32px";
  content.style.columnFill = "auto";
  // если колонки не работают (контент уходит вниз, а не вправо) — режим прокрутки
  const works = content.scrollWidth > inner + 4 ||
                content.scrollHeight <= content.clientHeight + 8;
  if (!works) {
    columnsOK = false;
    document.body.classList.add("scroll-mode");
    clearColumnStyles(content);
    updateIndicator();
    return;
  }
  const step = inner + 32;
  // точное число колонок: контент занимает scrollWidth; лишняя пустая колонка
  // при округлении появлялась как пустая последняя страница (v12)
  pageCount = Math.max(1, Math.ceil(content.scrollWidth / step));
  showPage(curPage);
}

/* переразбивка всегда строит контент заново из исходного текста —
   иначе повторный прогон вкладывает страницы в страницы и текст исчезает */
function paginate(reset) {
  if (viewMode === "menu" || viewMode === "prayers" || viewMode === "prayer" || viewMode === "listen" || viewMode === "listen-names") return; // эти экраны листаются прокруткой
  if (!readingPaged()) {
    clearColumnStyles(document.getElementById("content"));
    return;
  }
  if (!lastInjected) return;
  baseRender(lastInjected, lastRenderArgs[1], lastRenderArgs[2], lastRenderArgs[3]);
  if (reset !== false) curPage = 0;
  paginateCore();
  applyResume();
}

function showPage(n) {
  const content = document.getElementById("content");
  if (readingPaged()) {
    curPage = Math.max(0, Math.min(n, pageCount - 1));
    content.scrollTo({ left: curPage * (contentInner(content) + 32), behavior: "smooth" });
  } else {
    curPage = 0;
  }
  updateIndicator();
  if (pageCount > 1 && curPage >= pageCount - 1) markDone(sectionId());
  if (viewMode === "daily" && lastRenderArgs) {
    // запоминаем позицию чтения дня — для карточки «Продолжить» в меню
    try {
      localStorage.setItem(LS_PROGRESS, JSON.stringify({ date: lastRenderArgs[1], kathisma: lastRenderArgs[2], page: curPage, total: pageCount }));
    } catch (e) { /* без прогресса */ }
  }
  window.scrollTo({ top: 0 });
}
function nextPage() { if (curPage < pageCount - 1) showPage(curPage + 1); }
function prevPage() { if (curPage > 0) showPage(curPage - 1); }

/* v12: в режиме прокрутки конец контента тоже считается «прочитано» */
(function () {
  const c = document.getElementById("content");
  if (!c) return;
  let scTimer = null;
  c.addEventListener("scroll", () => {
    if (scTimer) return;
    scTimer = setTimeout(() => {
      scTimer = null;
      if (viewMode === "menu") return;
      if (readingPaged()) return; // v12.9.14.1: постранично — отметка в showPage; горизонтальный скролл колонок не о прочтении
      try {
        if (c.scrollHeight - c.scrollTop - c.clientHeight < 60) markDone(sectionId());
      } catch (e) { /* без отметок */ }
    }, 400);
  }, { passive: true });
})();

/* режим чтения: класс на body + перерисовка последнего текста */
function applyMode() {
  document.body.classList.toggle("scroll-mode", !readingPaged());
  clearColumnStyles(document.getElementById("content"));
  if (lastRenderArgs) {
    try {
      if (readingPaged()) paginate(true);
      else {
        lastInjected = injectNames(lastRenderArgs[0]);
        baseRender(lastInjected, lastRenderArgs[1], lastRenderArgs[2], lastRenderArgs[3]);
      }
    } catch (e) { /* остаётся как есть */ }
  }
  updateIndicator();
}

/* обёртка render: запоминаем исходный текст, добавляем свои имена,
   при постраничном режиме собираем страницы */
(function () {
  const base = render;
  render = function (text, dateStr, kathisma, source) {
    document.body.classList.remove("menu-view"); // любой реальный рендер — обычный режим чтения
    document.body.classList.remove("flow-view");
    setBack(false);
    lastRenderArgs = [text, dateStr, kathisma, source];
    lastInjected = injectNames(text);
    if (!readingPaged()) clearColumnStyles(document.getElementById("content"));
    base(lastInjected, dateStr, kathisma, source);
    curPage = 0;
    try { paginateCore(); } catch (e) { /* если страницы не собрались — прокрутка */ }
    try { applyResume(); } catch (e) { /* без восстановления */ }
  };

  /* перерисовка при смене шрифта: всегда заново из исходного текста */
  const baseSetFont = setFont;
  setFont = function (delta) {
    baseSetFont(delta);
    try { paginate(false); } catch (e) { /* без пересборки */ }
  };
})();

let resizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { try { paginate(false); } catch (e) {} }, 150);
});

if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(() => { try { paginate(false); } catch (e) {} }).catch(() => {});
}

const bPagePrev = document.getElementById("btn-page-prev");
const bPageNext = document.getElementById("btn-page-next");
if (bPagePrev) bPagePrev.addEventListener("click", prevPage);
if (bPageNext) bPageNext.addEventListener("click", nextPage);

/* дополнительное управление: скрытая панель, показывается тапом по центру текста */
const expBar = document.getElementById("exp-controls");
let expTimer = null;
function showExpControls() {
  if (!expBar) return;
  expBar.classList.add("shown");
  clearTimeout(expTimer);
  expTimer = setTimeout(() => expBar.classList.remove("shown"), 3500);
}
function toggleExpControls() {
  if (!expBar) return;
  if (expBar.classList.contains("shown")) {
    expBar.classList.remove("shown");
    clearTimeout(expTimer);
  } else showExpControls();
}
const piTap = document.getElementById("page-indicator");
if (piTap) piTap.addEventListener("click", () => {
  if (readingPaged()) showPage(0);
  else window.scrollTo({ top: 0, behavior: "smooth" });
});

const bKathStart = document.getElementById("btn-kath-start");
if (bKathStart) bKathStart.addEventListener("click", () => {
  if (readingPaged()) showPage(0);
  else window.scrollTo({ top: 0, behavior: "smooth" });
});

/* переключатель режима чтения в настройках */
document.getElementById("settings-modal").addEventListener("change", (e) => {
  if (e.target.id === "reader-mode") {
    if (e.target.value === "paged") columnsOK = true; // ещё раз пробуем колонки
    localStorage.setItem(LS_PAGER, e.target.value);
    applyMode();
  }
});
document.getElementById("btn-settings").addEventListener("click", () => {
  const sel = document.getElementById("reader-mode");
  if (sel) sel.value = readingPaged() ? "paged" : "scroll";
});
document.body.classList.toggle("scroll-mode", !readingPaged());

/* перелистывание: тап по правой трети — вперёд, по левой трети — назад,
   свайп влево/вправо — как раньше */
let tapX = null, tapY = null, tapOK = false;
document.addEventListener("touchstart", (e) => {
  tapOK = e.target.closest ? !e.target.closest("button, input, textarea, select, .modal, .topbar, #exp-controls, #status-bar") : true;
  tapX = e.touches[0].clientX;
  tapY = e.touches[0].clientY;
}, { passive: true });
document.addEventListener("touchend", (e) => {
  if (tapX === null || !tapOK) { tapX = null; return; }
  const dx = e.changedTouches[0].clientX - tapX;
  const dy = e.changedTouches[0].clientY - tapY;
  const x = e.changedTouches[0].clientX;
  tapX = null;
  if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
    if (readingPaged()) {
      const w = window.innerWidth || document.documentElement.clientWidth;
      if (x > w * 0.66) nextPage();
      else if (x < w * 0.34) prevPage();
      else toggleExpControls(); // тап по центру текста — показать/скрыть доп. управление
      return;
    }
    toggleExpControls(); // в режиме прокрутки тап по тексту — только панель
    return;
  }
  if (viewMode === "listen" || viewMode === "listen-names") {
    if (Math.abs(dx) > 55 && Math.abs(dx) > 1.6 * Math.abs(dy)) {
      if (viewMode === "listen-names") {
        // v12.9.14: свайпы листают страницы имён; вправо на первой — назад к шагу слушания
        if (readingPaged()) {
          if (dx < 0) nextPage();
          else if (curPage > 0) prevPage();
          else showListenStep(listenPage);
        } else if (dx > 0) showListenStep(listenPage);
      }
      else if (dx > 0) { if (listenPage > 0) showListenStep(listenPage - 1); else showMenu(); }
      else if (listenSteps && listenPage < listenSteps.length - 1) showListenStep(listenPage + 1);
    }
    return;
  }
  if (!readingPaged()) {
    // v12.9.2: в режиме прокрутки смахивание вправо в начале чтения — на главный экран
    if (viewMode !== "menu" && viewMode !== "prayers" && dx > 55 && Math.abs(dx) > 1.6 * Math.abs(dy)
        && (document.getElementById("content").scrollTop || 0) < 24) showMenu();
    return;
  }
  if (Math.abs(dx) > 55 && Math.abs(dx) > 1.6 * Math.abs(dy)) {
    if (viewMode === "prayer") { if (dx > 0) showMenu(); return; }
    if (dx < 0) nextPage();
    else {
      if (curPage > 0) prevPage();
      else if (viewMode !== "menu" && viewMode !== "prayers") showMenu(); // первая страница чтения — на главный экран (v12.9.2)
    }
  }
}, { passive: true });

/* ============================================================
   Начальный экран (меню) и утреннее/вечернее правило (v10)
   ============================================================ */
let rulesCache = {};

async function ensureRule(which) {
  if (rulesCache[which]) return rulesCache[which];
  try {
    const r = await fetch("data/" + which + ".json", { cache: "no-store" });
    if (r.ok) {
      const data = await r.json();
      if (data && Array.isArray(data.blocks)) {
        rulesCache[which] = data;
        try { localStorage.setItem(which === "utro" ? LS_RULE_UTRO : LS_RULE_VECHER, JSON.stringify(data)); } catch (e) {}
        return data;
      }
    }
  } catch (e) { /* нет файла — пробуем кэш */ }
  try {
    rulesCache[which] = JSON.parse(localStorage.getItem(which === "utro" ? LS_RULE_UTRO : LS_RULE_VECHER) || "null");
  } catch (e) { rulesCache[which] = null; }
  return rulesCache[which];
}

function ruleText(data) {
  const health = parseNames(localStorage.getItem(LS_NAMES_HEALTH));
  const repose = parseNames(localStorage.getItem(LS_NAMES_REPOSE));
  const clergy = parseNames(localStorage.getItem(LS_NAMES_CLERGY));
  let reposeUsed = false;
  let clergyUsed = false;
  const out = [data.title, ""];
  for (const b of data.blocks) {
    if (b.t === "lives") {
      // молитва о живых: если имена о здравии заполнены — чистый текст без «(имя)» и список имён
      if (health.length) out.push(b.x, health.join("\n"), "(Поклон)", "");
      else out.push(b.alt, "");
    } else if (b.t === "repose") {
      if (reposeUsed) {
        if (repose.length) out.push(b.x, repose.join("\n"), "(Поклон)", "");
        else out.push(b.alt, "");
      } else {
        reposeUsed = true;
        if (repose.length) out.push(b.x, repose.join("\n"), "(Поклон)", "");
        else out.push(b.alt, "");
      }
    } else out.push((b.t === "note" ? "///" : "") + b.x, "");
    // священнослужители — в молитву за усопших иереев («Помяни, Господи, от жития сего отшедшия святейшия патриархи… во иерейстем же и в причте церковнем…»)
    if (clergy.length && !clergyUsed && b.t === "p"
        && b.x.indexOf("святе\u0301йшия патриа\u0301рхи") !== -1
        && b.x.indexOf("иере\u0301йстем") !== -1) {
      clergyUsed = true;
      out.push(clergy.join("\n"), "");
    }
  }
  return out.join("\n\n");
}

async function showRule(which) {
  viewMode = "rule";
  viewingManual = null;
  viewingRule = which;
  const seq = ++showKathSeq;
  const data = await ensureRule(which);
  if (seq !== showKathSeq || viewMode !== "rule" || viewingRule !== which) return;
  const label = which === "utro" ? "Утреннее правило" : "Вечернее правило";
  if (!data) { setStatus("Молитвы не загрузились — при первой загрузке нужна связь. Нажмите ⟳."); return; }
  render(ruleText(data), "", label, "правило");
}

/* ---------- Чтения дня: Евангелие и Апостол по зачалам (v11) ---------- */
let readingsCache = null; // {date, data} — чтения текущего дня
let showReadingsSeq = 0;

function moscowISODate() {
  const d = new Date(Date.now() + (180 + new Date().getTimezoneOffset()) * 60000);
  return d.getUTCFullYear() + "-" + ("0" + (d.getUTCMonth() + 1)).slice(-2) + "-" + ("0" + d.getUTCDate()).slice(-2);
}

function readingsFileFor(ds) {
  return "data/readings-" + ds.slice(0, 7) + ".json";
}

function readingsLabel(k) {
  return k === "ev" ? "Евангелие" : (k === "vt" ? "Ветхий Завет" : "Апостол");
}

function readingsText(day) {
  const out = ["Чтения дня", ""];
  for (const ln of day.s || []) out.push(ln, "");
  for (const sec of day.sec || []) {
    out.push(readingsLabel(sec.k) + ": " + (sec.r || []).join(", ") + " — " + sec.b, "");
    for (const v of sec.v || []) out.push(v[0] + ":" + v[1] + " " + v[2]);
    out.push("");
  }
  return out.join("\n\n");
}

async function fetchReadingsDay(ds) {
  const r = await fetch(readingsFileFor(ds), { cache: "no-store" });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const data = await r.json();
  const day = data && data.days ? data.days[ds] : null;
  if (!day) return null;
  try { localStorage.setItem(LS_READINGS, JSON.stringify({ date: ds, data: day })); } catch (e) {}
  return day;
}

// force=true — ⟳: перечитать файл месяца, даже если кэш в памяти или localStorage
async function ensureReadings(ds, force) {
  if (!force && readingsCache && readingsCache.date === ds) return readingsCache.data;
  if (force) readingsCache = null;
  let day = null;
  try { day = await fetchReadingsDay(ds); } catch (e) { /* сеть недоступна — офлайн-кэш */ }
  if (!day) {
    try {
      const cached = JSON.parse(localStorage.getItem(LS_READINGS) || "null");
      if (cached && cached.date === ds) day = cached.data;
    } catch (e) {}
  }
  if (day) readingsCache = { date: ds, data: day };
  return day;
}

async function showReadings() {
  viewMode = "readings";
  viewingManual = null;
  viewingRule = null;
  const seq = ++showReadingsSeq;
  const ds = moscowISODate();
  const day = await ensureReadings(ds, false);
  if (seq !== showReadingsSeq || viewMode !== "readings") return;
  if (!day) {
    render("Чтения дня недоступны\n\nНет сети, и в кэше нет данных за этот день. Проверьте связь и обновите ⟳.", "", "Чтения дня", "чтения дня");
    return;
  }
  render(readingsText(day), moscowDateStr(), "Чтения дня", "чтения дня");
}

/* ---------- Молитвы на потребу: список и сама молитва (v12.9) ---------- */
function schedLabel(p) {
  return p.sched.map(([m, d]) => d + " " + MONTHS_GEN[m - 1] + ", " + p.timeLabel).join(" · ");
}

function prayerDue(p, ds) {
  const d = ds || moscowISODate();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const m = parseInt(d.slice(5, 7), 10), day = parseInt(d.slice(8, 10), 10);
  return p.sched.some(([sm, sd]) => sm === m && sd === day);
}

// молитвы, читаемые в этот день и ещё не отмеченные прочитанными
function prayersDue(ds) {
  return PRAYERS.filter((p) => prayerDue(p, ds) && !doneState("prayer_" + p.id));
}

// напоминание за 15 минут до молитвы: окно 23:45–00:00 накануне обязательного дня
function prayerReminder() {
  const now = new Date(Date.now() + (180 + new Date().getTimezoneOffset()) * 60000);
  if (now.getUTCHours() !== 23 || now.getUTCMinutes() < 45) return null;
  const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const mm = dt.getUTCMonth() + 1, dd = dt.getUTCDate();
  for (const p of PRAYERS) {
    if (p.sched.some(([sm, sd]) => sm === mm && sd === dd) && !doneState("prayer_" + p.id)) return p;
  }
  return null;
}

/* кнопка «‹ Назад» в верхней панели — только в экранах молитв */
const btnBack = document.getElementById("btn-back");
function setBack(visible, handler) {
  if (!btnBack) return;
  btnBack.style.display = visible ? "" : "none";
  btnBack.onclick = handler || null;
}

function showPrayers() {
  viewMode = "prayers";
  viewingManual = null;
  viewingRule = null;
  const c = document.getElementById("content");
  clearColumnStyles(c);
  document.body.classList.remove("menu-view");
  document.body.classList.add("flow-view");
  const pi = document.getElementById("page-indicator");
  if (pi) pi.textContent = "—";
  const pr = document.getElementById("psalm-range-line");
  if (pr) pr.textContent = "";
  document.getElementById("date-line").textContent = shortDate(moscowDateStr());
  document.getElementById("kathisma-line").textContent = "Молитвы на потребу";
  let html = '<div class="flow"><div class="kathisma-title">Молитвы на потребу</div>';
  for (const p of PRAYERS) {
    html += '<div class="pitem" data-pr="' + esc(p.id) + '"><div><div class="pname">' + esc(p.title) +
      (doneState("prayer_" + p.id) ? '<span class="tick-done">✓</span>' : "") +
      '</div><div class="psub">' + esc(schedLabel(p)) + '</div></div><div class="parrow">›</div></div>';
  }
  html += "</div>";
  c.innerHTML = html;
  setBack(true, () => showMenu());
  window.scrollTo({ top: 0 });
  c.querySelectorAll(".pitem").forEach((el) => el.addEventListener("click", () => openPrayer(el.dataset.pr)));
}

function openPrayer(id) {
  const p = PRAYERS.find((x) => x.id === id);
  if (!p) return;
  viewMode = "prayer";
  viewingManual = null;
  viewingRule = null;
  const c = document.getElementById("content");
  clearColumnStyles(c);
  document.body.classList.remove("menu-view");
  document.body.classList.add("flow-view");
  const pi = document.getElementById("page-indicator");
  if (pi) pi.textContent = "—";
  const pr = document.getElementById("psalm-range-line");
  if (pr) pr.textContent = "";
  document.getElementById("date-line").textContent = shortDate(moscowDateStr());
  document.getElementById("kathisma-line").textContent = p.title;
  let html = '<div class="flow"><div class="kathisma-title">' + esc(p.title) + "</div>" +
    '<div class="blk note"><div class="ln">' + esc(p.note) + "</div></div>";
  html += p.blocks.map((t) => {
    let txt = t;
    // «(имена усопших…)» — подстановка имён из настроек «Об упокоении»
    if (p.namesMode === "inline-repose") {
      const nm = parseNames(localStorage.getItem(LS_NAMES_REPOSE));
      if (nm.length) txt = txt.replace(/\(имена усопших[^)]*\)/, nm.join(", "));
    }
    return '<div class="blk pray"><div class="ln">' + esc(txt) + "</div></div>";
  }).join("");
  // имена из настроек: если в молитве есть «(имена)» — подставляем в текст,
  // иначе после молитвы блок «О здравии:» с именами «О здравии»
  if (p.namesMode === "after") {
    const names = parseNames(localStorage.getItem(LS_NAMES_HEALTH));
    if (names.length) {
      html += '<div class="blk list-header">О здравии:</div>' +
        '<div class="blk names">' + names.map(lineDiv).join("") + "</div>";
    }
  }
  const isDone = doneState("prayer_" + p.id);
  html += '<button class="btn-accent" id="btn-pray-done">' + (isDone ? "Прочитано ✓" : "Отметить прочитанной") + "</button></div>";
  c.innerHTML = html;
  setBack(true, () => showPrayers());
  window.scrollTo({ top: 0 });
  const b = document.getElementById("btn-pray-done");
  if (b && !isDone) b.addEventListener("click", () => {
    markDone("prayer_" + p.id);
    b.textContent = "Прочитано ✓";
    setStatus("Молитва отмечена прочитанной.");
  });
}

/* ---------- Каноны и акафисты дня, часы, Причастие (v12.9.4) ---------- */
const DOW_RU = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
let dataCache = {};

async function ensureData(name) {
  if (dataCache[name]) return dataCache[name];
  try {
    const r = await fetch("data/" + name + ".json", { cache: "no-store" });
    if (r.ok) {
      const data = await r.json();
      if (data) {
        dataCache[name] = data;
        try { localStorage.setItem(LS_DATA + name, JSON.stringify(data)); } catch (e) {}
        return data;
      }
    }
  } catch (e) { /* нет файла — пробуем кэш */ }
  try {
    dataCache[name] = JSON.parse(localStorage.getItem(LS_DATA + name) || "null");
  } catch (e) { dataCache[name] = null; }
  return dataCache[name];
}

function renderList(title, items, backFn) {
  viewMode = "prayers";
  viewingManual = null;
  viewingRule = null;
  const c = document.getElementById("content");
  clearColumnStyles(c);
  document.body.classList.remove("menu-view");
  document.body.classList.add("flow-view");
  const pi = document.getElementById("page-indicator");
  if (pi) pi.textContent = "—";
  const pr = document.getElementById("psalm-range-line");
  if (pr) pr.textContent = "";
  document.getElementById("date-line").textContent = shortDate(moscowDateStr());
  document.getElementById("kathisma-line").textContent = title;
  let html = '<div class="flow"><div class="kathisma-title">' + esc(title) + "</div>";
  for (const it of items) {
    html += '<div class="pitem" data-sec="' + esc(it.sec) + '"><div><div class="pname">' + esc(it.name) +
      (doneState(it.sec) ? '<span class="tick-done">✓</span>' : "") +
      '</div><div class="psub">' + esc(it.sub) + '</div></div><div class="parrow">›</div></div>';
  }
  html += "</div>";
  c.innerHTML = html;
  setBack(true, backFn || (() => showMenu()));
  window.scrollTo({ top: 0 });
  c.querySelectorAll(".pitem").forEach((el) => el.addEventListener("click", () => {
    const it = items.find((x) => x.sec === el.dataset.sec);
    if (it) it.act();
  }));
}

function showCanonics() {
  const dow = new Date().getDay();
  renderList("Каноны и акафисты", [
    { sec: "canon", name: "Канон дня", sub: DOW_RU[dow], act: () => openRuleView("kanony", "canon", dow, () => showCanonics()) },
    { sec: "akathist", name: "Акафист дня", sub: DOW_RU[dow], act: () => openRuleView("akafisty", "akathist", dow, () => showCanonics()) },
    { sec: "hours", name: "Молитвы по часам", sub: "1-й, 3-й, 6-й и 9-й час", act: () => showHours() },
    { sec: "prichastie", name: "Правило ко Причастию", sub: "каноны и последование", act: () => openRuleView("prichastie", "prichastie", null, () => showCanonics()) },
  ], () => showMenu());
}

function showHours() {
  renderList("Молитвы по часам", [
    { sec: "hours_h1", name: "Час первый", sub: "≈ 7:00", act: () => openRuleView("chasy", "hours_h1", "h1", () => showCanonics()) },
    { sec: "hours_h3", name: "Час третий", sub: "≈ 9:00", act: () => openRuleView("chasy", "hours_h3", "h3", () => showCanonics()) },
    { sec: "hours_h6", name: "Час шестой", sub: "≈ 12:00", act: () => openRuleView("chasy", "hours_h6", "h6", () => showCanonics()) },
    { sec: "hours_h9", name: "Час девятый", sub: "≈ 15:00", act: () => openRuleView("chasy", "hours_h9", "h9", () => showCanonics()) },
  ], () => showCanonics());
}

async function openRuleView(file, doneKey, subKey, backFn) {
  viewMode = "rule";
  viewingManual = null;
  viewingRule = doneKey;
  const seq = ++showKathSeq;
  const root = await ensureData(file);
  if (seq !== showKathSeq || viewMode !== "rule" || viewingRule !== doneKey) return;
  if (!root) { setStatus("Тексты не загрузились — при первой загрузке нужна связь. Нажмите ⟳."); return; }
  let doc;
  if (root.blocks) doc = root; // цельный документ (Последование ко Причастию)
  else doc = subKey ? root[subKey] : root[String(new Date().getDay())]; // часы — по ключу, каноны/акафисты — по дню недели
  if (!doc || !Array.isArray(doc.blocks)) { setStatus("Тексты не загрузились — при первой загрузке нужна связь. Нажмите ⟳."); return; }
  render(ruleText(doc), "", doc.title, "канон");
  setBack(true, backFn || (() => showMenu()));
}

/* ---------- Слушание кафизмы дня: аудио с сайта храма (v12.9.5) ----------
   Сайт даёт один плеер на треть (запись первого псалма трети), плеер
   «Приидите, поклонимся», Трисвятого и «Господи, помилуй» (40 раз);
   у кафизмы 17 — записи трёх слав псалма 118 (118-1/2/3).
   Между частями — молитвы над именами: имена открываются отдельным окном. */
const AUD_BASE = "audio/wp-content/uploads/psalms/";
const AUD_FALLBACK = "https://hram-petr-fevronia.ru/psalms/wp-content/uploads/psalms/";
const LISTEN_STOP_RE = /^(Псаломъ|Слава, и ныне|Слава:|И ныне:|Псалтирь|Трисвятое|Таже|Господи, помилуй\. \(40|Приидите|Подаждь|и яко Благ|Темже|\(Поклон\)|Милосердный Господи|Помяни, Господи)/;
// стоп хвостовой молитвы после имён: следующая структурная строка (v12.9.10)
const TAIL_STOP_RE = /^(Псаломъ|Слава|И ныне:|Трисвятое|Таже|Господи, помилуй|Приидите|Милосердный Господи|Помяни, Господи|Спаси и помилуй|Псалтирь|Кафизма|\(поклон\))/;
let listenSteps = null;
let listenPage = 0;
let listenKath = "";

function psalmAudio(n) {
  return AUD_BASE + "psalms/" + String(n).padStart(3, "0") + ".mp3";
}

function buildListenSteps(text, kath) {
  // одна страница: аудиоблоки с подписями, тексты не выводим, имена — по кнопке
  const lines = text.split("\n");
  let i = 0;
  const items = [];
  let block = null;
  let part118 = 0;
  let firstPs = null, lastPs = null;
  let priditeDone = false;
  let waitMolitva = false;
  let title = kath ? "Слушаем кафизму " + kath : "Слушаем кафизму";
  const closeBlock = () => {
    if (block) {
      if (!block.title && firstPs !== null)
        block.title = lastPs !== firstPs ? "Псалмы " + firstPs + "–" + lastPs : "Псалом " + firstPs;
      items.push({ b: block });
      block = null; firstPs = null; lastPs = null;
    }
  };
  const openBlock = (t) => { closeBlock(); block = { title: t || "", auds: [] }; };
  const addAud = (u, lbl, alt) => {
    if (!block) openBlock("");
    const o = [u, lbl];
    if (alt) o.push(alt);
    block.auds.push(o);
  };
  while (i < lines.length) {
    const t = lines[i].trim();
    if (!t) { i++; continue; }
    if (/^Приидите, поклонимся/.test(t) || /^\(поклон\)/.test(t)) {
      if (t.indexOf("Приидите") === 0 && !priditeDone) {
        priditeDone = true;
        items.push({ a: [AUD_BASE + "pridite-poklonimsya.mp3", "Приидите, поклонимся"] });
      }
      i++;
      continue;
    }
    const pm = /^Псаломъ (\d+)$/.exec(t);
    if (pm) {
      const n = +pm[1];
      if (n === 118) { // каждая слава 118 — отдельный блок
        part118++;
        openBlock("Псалом 118 (слава " + part118 + ")");
        addAud(AUD_BASE + "psalms/118-" + part118 + ".mp3", "Псаломъ 118");
      } else {
        if (!block) openBlock("");
        if (firstPs === null) firstPs = n;
        lastPs = n;
        addAud(psalmAudio(n), "Псаломъ " + n);
      }
      i++;
      continue;
    }
    if (/^Слава, и ныне:/.test(t)) {
      if (block) { addAud(AUD_BASE + "slava.mp3", "Слава"); closeBlock(); }
      i++;
      continue;
    }
    if (/^Трисвятое/.test(t)) {
      closeBlock();
      openBlock("Окончание");
      addAud(AUD_BASE + "trisvyatoe.mp3", "Трисвятое по Отче наш");
      i++;
      continue;
    }
    if (/^Таже тропари/.test(t)) {
      const gm = /^Таже тропари, глас (\d+)/.exec(t);
      if (gm) addAud(AUD_BASE + "tropari-po-" + kath + "-j-kafizme-glas-" + gm[1] + ".mp3",
        "Тропари по кафизме, глас " + gm[1], AUD_BASE + "tropari-po-" + kath + "-j-kafizme-glas.mp3");
      else addAud(AUD_BASE + "tropari-po-" + kath + "-j-kafizme-glas.mp3", "Тропари по кафизме");
      i++;
      continue;
    }
    if (/^Господи, помилуй\. \(40 раз\)/.test(t)) {
      addAud(AUD_BASE + "gospodi-pomiluj-40.mp3", "Господи, помилуй (40 раз)");
      waitMolitva = true;
      i++;
      continue;
    }
    if (waitMolitva) { // молитва по кафизме — только аудио, текст не нужен
      addAud(AUD_BASE + "molitva-po-" + kath + "-j-kafizme.mp3", "Молитва по кафизме");
      waitMolitva = false;
      i++;
      continue;
    }
    if (/^Кафизма /.test(t)) {
      if (!priditeDone && items.length === 0) title = t; // «Кафизма шестая»
      i++;
      continue;
    }
    if (/^И ныне:/.test(t) || /^Таже/.test(t) || /^Псалтирь/.test(t)) { i++; continue; }
    let kind = null;
    if (t.indexOf("Спаси и помилуй рабов Твоих") !== -1) kind = "health";
    else if (/^Помяни, Господи/.test(t)) kind = "repose";
    if (kind) {
      const ci = t.lastIndexOf(":");
      const head = ci !== -1 ? t.slice(0, ci + 1) : t;
      const nm = [], tails = [];
      let j = i + 1;
      for (; j < lines.length; j++) {
        const t2 = lines[j].trim();
        if (!t2) continue;
        if (t2.indexOf("и всех заповедавших") !== -1) {
          const mt = /^(.*\S) (и всех заповедавших нам молитися о них\.)(.*)$/.exec(t2);
          if (mt) {
            nm.push(mt[1]); nm.push(mt[2]);
            if (mt[3].trim()) tails.push(mt[3].trim());
          } else {
            const k2 = t2.indexOf("о них.");
            if (k2 !== -1) {
              nm.push(t2.slice(0, k2 + 6));
              const tail = t2.slice(k2 + 6).trim();
              if (tail) tails.push(tail);
            } else nm.push(t2);
          }
          j++;
          break;
        }
        if (LISTEN_STOP_RE.test(t2)) break;
        nm.push(t2);
      }
      // хвост молитвы после имён: «Подаждь…» / «и яко Благ…» / «Темже милостив…» —
      // собираем до следующего структурного заголовка (раньше хвост упокоения терялся)
      for (; j < lines.length; j++) {
        const t3 = lines[j].trim();
        if (!t3) continue;
        if (TAIL_STOP_RE.test(t3)) break;
        tails.push(t3);
      }
      closeBlock();
      items.push({ n: [kind, nm, head, tails] });
      i = j;
      continue;
    }
    i++; // прочие тексты не выводим
  }
  closeBlock();
  return [{ title: title, items: items }];
}

async function showListen() {
  viewMode = "listen";
  const seq = ++showKathSeq;
  const todayStr = moscowDateStr();
  let data = null;
  try { data = JSON.parse(localStorage.getItem(LS_CACHE_TODAY) || "null"); } catch (e) { data = null; }
  const fresh = !!(data && data.text && data.date === todayStr);
  if (!fresh) {
    // кэша нет или он вчерашний — догружаем актуальную кафизму дня (v12.9.10)
    try {
      const r = await fetch("data/latest.json", { cache: "no-store" });
      if (r.ok) {
        const l = await r.json();
        if (l && l.text && l.date === todayStr) {
          data = { date: l.date, kathisma: l.kathisma, text: l.text };
          saveToday(data);
        }
      }
    } catch (e) { /* нет файла или офлайн */ }
  }
  if (seq !== showKathSeq || viewMode !== "listen") return;
  if (!data || !data.text) { setStatus("Кафизма дня не загружена — при первом открытии нужна связь. Нажмите ⟳."); return; }
  listenKath = data.kathisma || "";
  listenSteps = buildListenSteps(injectNames(data.text), listenKath);
  listenPage = 0;
  showListenStep(0);
}

// Иконка кнопки «скачать всё для офлайна»: дискета + бумажный самолёт
const DL_ICON = '<svg class="dl-ico" width="21" height="14" viewBox="0 0 34 22" aria-hidden="true"><path d="M2 2h14l4 4v14H2z" fill="currentColor" opacity=".92"/><rect x="5.2" y="3.6" width="7" height="5.4" rx="1" fill="#fff"/><rect x="4.2" y="13.4" width="9.6" height="5.6" rx="1" fill="#fff"/><path d="M20 17.5l12.5-5.8L20 5.8v3.8l7.4 2.1-7.4 2.1z" fill="currentColor"/></svg>';
function dlState() {
  try {
    const d = JSON.parse(localStorage.getItem(LS_AUDIO_DAY) || "null");
    if (d && d.date === moscowDateStr() && String(d.kathisma) === String(listenKath)) return "✓ Аудио дня скачано — офлайн";
  } catch (e) {}
  return "Скачать все блоки для офлайна";
}

/* v12.9.15: фоновое воспроизведение. При блокировке экрана текущий трек доигрывает, а следующий
   стартует без звука: у него preload="none" (сеть в фоне тормозится) и вывод не подключён.
   Комплекс: (1) MediaSession — сессия для ОС и кнопки на экране блокировки;
   (2) предзагрузка следующего трека очереди, пока играет текущий;
   (3) повтор play() при отказе; (4) сторож «время стоит при готовом буфере»;
   (5) возврат на экран — автоперезапуск вывода (то, что раньше делали вручную паузой). */
let mediaEl = null, mediaChain = null, mediaQi = -1, mediaWatch = -1;
let blockStream = null, streamActive = false; // v12.9.18: блок — единый непрерывный поток из blob
function mediaTitle(el) {
  const it = el.closest ? el.closest(".aud-item, .aud") : null;
  const t = it ? it.querySelector(".aud-t") : null;
  return (t && t.textContent.trim()) || "Слушание";
}
function setMediaSession(el) {
  mediaEl = el;
  // v12.9.20: lastSourceAt здесь НЕ обновляем — setMediaSession срабатывает на каждый
  // play (в т.ч. на пуски после реатача), и окно риска 60 c никогда бы не закрылось
  if (!("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: mediaTitle(el), artist: "Маккавеев А. В.", album: "Псалтирь — слушание"
    });
    navigator.mediaSession.playbackState = "playing";
  } catch (e) { /* без сессии */ }
}
function mediaState(state) {
  if (!("mediaSession" in navigator)) return;
  try { navigator.mediaSession.playbackState = state; } catch (e) { /* без сессии */ }
}
/* автоперезапуск вывода с сохранением позиции (эквивалент ручной паузы → пуска).
   v12.9.17: с blob-источником load() берёт файл из памяти — работает и в фоне. */
function mediaNudge(el) {
  if (!el || el.paused || el.ended) return;
  const t = el.currentTime || 0;
  audioDiag.nudge++; audioDiag.last = Date.now(); // v12.9.22: диагностика
  try {
    el.pause();
    if (el.currentSrc.startsWith("blob:")) {
      // v12.9.20: у blob-источника позиция и данные уже в памяти — хватит пауза+пуск,
      // load() перечитывал 12+ МБ и давал слышимый провал
      lastSourceAt = Date.now();
      const p = el.play();
      if (p && p.catch) p.catch(() => {});
    } else {
      lastSourceAt = Date.now();
      el.load();
      el.addEventListener("loadedmetadata", () => { try { el.currentTime = t; } catch (e) {} }, { once: true });
      const p = el.play();
      if (p && p.catch) p.catch(() => {});
    }
  } catch (e) { /* не смогли */ }
}
if ("mediaSession" in navigator) {
  try {
    navigator.mediaSession.setActionHandler("play", () => { if (mediaEl) mediaEl.play(); });
    navigator.mediaSession.setActionHandler("pause", () => { if (mediaEl) mediaEl.pause(); });
    navigator.mediaSession.setActionHandler("previoustrack", () => {
      if (streamActive && blockJump(-1)) return; // v12.9.18: единый поток — к предыдущему треку
      if (!streamActive && mediaChain && mediaQi > 0) { mediaQi -= 1; mediaChain.play(mediaQi); }
    });
    navigator.mediaSession.setActionHandler("nexttrack", () => {
      if (streamActive && blockJump(1)) return; // v12.9.18: единый поток — к следующему треку
      if (!streamActive && mediaChain && mediaQi + 1 < mediaChain.list.length) { mediaQi += 1; mediaChain.play(mediaQi); }
    });
  } catch (e) { /* без обработчиков */ }
}
/* сторож: трек «играет», но время стоит — тихий сбой вывода или stall без данных;
   перезапускаем без условия по readyState: в фоне сеть тормозится и буфер кончается.
   v12.9.18: при едином потоке блока заодно переключаем титул MediaSession по времени */
/* сторож: трек «играет», но время стоит два тика подряд (8 c) — сбой вывода или stall;
   перезапускаем с сохранением позиции. Однократная заминка буфера не дёргает звук.
   v12.9.18: при едином потоке блока заодно переключаем титул MediaSession по времени */
let mediaStall = 0;
setInterval(() => {
  const el = mediaEl;
  if (!el || el.paused || el.ended) { mediaWatch = -1; mediaStall = 0; return; }
  const now = el.currentTime || 0;
  if (mediaWatch >= 0 && now === mediaWatch) { if (mediaStall >= 1) mediaNudge(el); mediaStall++; }
  else mediaStall = 0;
  mediaWatch = now;
  if (streamActive && blockStream) syncBlockMeta();
}, 4000);
/* v12.9.21: ежесекундное обновление статуса играющего трека (полоса/время), пока поток играет */
setInterval(() => { if (streamActive && blockStream && blockStream.el && !blockStream.el.paused) syncBlockMeta(); audioDiagUpdate(); }, 1000);
/* v12.9.22: диагностика фоновых сбоев звука. Счётчики: ожиданий (waiting/stalled — кончился буфер)
   и вмешательств (nudge по заморозке времени). Показывается в экране слушания — пользователь
   снимает показания после заблокированного экрана. */
let audioDiag = { waits: 0, nudge: 0, reattach: 0, last: 0 };
function audioDiagUpdate() {
  const d = document.getElementById("listen-diag");
  if (!d) return;
  const ago = audioDiag.last ? Math.round((Date.now() - audioDiag.last) / 1000) : 0;
  d.textContent = "Сбои звука: ожиданий " + audioDiag.waits + " · вмешательств " + (audioDiag.nudge + audioDiag.reattach) + (ago ? " · последнее " + ago + " с назад" : "");
}
/* v12.9.19→22: при погашенном экране переподключаем вывод (пауза → пуск) ТОЛЬКО в цепочке:
   у неё смена источника на границе треков — там вывод может отвалиться. У единого потока
   источника в фоне нет — реатач там только дёргал звук (слышимое «заикание» каждые ~20 c,
   а через цикл stall → nudge → окно заново — чаще). */
let lastSourceAt = 0; // момент последнего старта источника (обновляется в setMediaSession)
setInterval(() => {
  if (!document.hidden) return;
  const el = mediaEl;
  if (!el || el.paused || el.ended) return;
  if (streamActive) return; // v12.9.22: поток не трогаем — вывод у него не отваливается, а пауза/пуск слышны
  try {
    el.pause();
    audioDiag.reattach++; audioDiag.last = Date.now(); // v12.9.22: диагностика
    const p = el.play();
    if (p && p.catch) p.catch(() => {});
  } catch (e) { /* не смогли */ }
}, 20000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) mediaNudge(mediaEl); });

/* v12.9.16: автоскачивание аудио дня. Первое нажатие запуска аудио докачивает все
   псалмы и молитвы текущего дня в фоновом режиме (fetch проходит через service worker
   и оседает в кэше): офлайн-кнопка становится необязательной, а фоновому
   воспроизведению гарантирован буфер без сетевой зависимости. */
let dayDlRunning = false;
async function downloadDayAudio() {
  if (dayDlRunning) return;
  dayDlRunning = true;
  try {
    const urls = [];
    (listenSteps || []).forEach((s) => s.items.forEach((it) => {
      if (it.a) urls.push(it.a[0]);
      else if (it.b) it.b.auds.forEach((au) => urls.push(au[0]));
    }));
    const uniq = [...new Set(urls)];
    const label = document.getElementById("dl-label");
    let done = 0;
    for (const u of uniq) {
      // v12.9.22: не качаем прямо во время прослушивания — сеть и запись кэша могут рвать звук в фоне; ждём паузы
      while (mediaEl && !mediaEl.paused && !mediaEl.ended) await new Promise((r) => setTimeout(r, 2000));
      try { await fetch(u); } catch (e) { /* пропускаем недоступные */ }
      done++;
      if (label) label.textContent = "Скачано " + done + "/" + uniq.length + "…";
      await new Promise((r) => setTimeout(r, 400)); // v12.9.21: не «выжигаем» сеть подряд — меньше нагрузки при играющем аудио
    }
    try { localStorage.setItem(LS_AUDIO_DAY, JSON.stringify({ date: moscowDateStr(), kathisma: listenKath })); } catch (e) {}
    if (label) label.textContent = dlState();
  } finally { dayDlRunning = false; }
}
function maybeAutoDownload() {
  if (streamActive) return; // v12.9.21: не гонять загрузку прямо во время потока блока
  try {
    const d = JSON.parse(localStorage.getItem(LS_AUDIO_DAY) || "null");
    if (d && d.date === moscowDateStr() && String(d.kathisma) === String(listenKath)) return;
  } catch (e) {}
  downloadDayAudio();
}

/* v12.9.17: полный буфер трека (blob). В фоне сеть тормозится: у следующего трека играет
   только предзагруженные ~5–10 c, дальше stall — вывод отключается («играет без звука»).
   Решение: трек целиком в память (blob через тот же кэш service worker),
   воспроизведение без обращения к сети. */
async function mediaBlob(el) {
  if (el.dataset.blobUrl) return el.dataset.blobUrl;
  if (el.__blobP) return el.__blobP; // уже грузится — не дублируем
  const u = el.getAttribute("src") || "";
  if (!u || u.startsWith("blob:")) return null;
  el.__blobP = fetch(u).then((r) => {
    if (!r.ok) throw new Error("no blob");
    return r.blob();
  }).then((b) => {
    const url = URL.createObjectURL(b);
    el.dataset.blobUrl = url;
    el.__blobB = b; // v12.9.18: сам blob — для объединённого потока блока
    el.__blobP = null;
    return url;
  }).catch(() => { el.__blobP = null; return null; });
  return el.__blobP;
}
/* v12.9.19: восстановление позиции при подмене источника — тройная страховка
   (loadedmetadata + canplay + отложенная проверка): на Android Chrome позиция иногда сбрасывается */
function resumeAt(el, t, wasPlaying) {
  const fix = () => { try { if (t > 0.3 && el.currentTime < Math.max(0.05, t - 0.05)) el.currentTime = t; } catch (e) {} };
  el.addEventListener("loadedmetadata", () => { fix(); if (wasPlaying) { const p = el.play(); if (p && p.catch) p.catch(() => {}); } }, { once: true });
  el.addEventListener("canplay", fix, { once: true });
  setTimeout(() => { try { if (wasPlaying && el.paused && !el.ended) { fix(); const p = el.play(); if (p && p.catch) p.catch(() => {}); } } catch (e) {} }, 400);
}
function mediaApplyBlob(el, url) {
  if (!url || el.ended || el.currentSrc.startsWith("blob:")) return;
  const t = el.currentTime || 0;
  const wasPlaying = !el.paused;
  try {
    if (wasPlaying) el.pause();
    lastSourceAt = Date.now(); // v12.9.20: подмена источника — окно риска
    el.src = url;
    resumeAt(el, t, wasPlaying);
    el.load();
  } catch (e) { /* остаёмся на исходном src */ }
}
function mediaPreloadBlob(el, apply) {
  mediaBlob(el).then((url) => {
    if (!url) return;
    if (apply === false) return; // v12.9.19: играющему треку src не подменяем — единый поток подменит один раз
    if (el.ended || el.currentSrc.startsWith("blob:")) return;
    mediaApplyBlob(el, url);
  });
}

/* v12.9.18: блок слушания — один непрерывный поток. В фоне Chrome теряет вывод звука
   при смене источника (трек «играет» без звука до ручной паузы/пуска). Решение: треки блока
   объединяем в один blob (мимо ID3-заголовков, чтобы декодер не спотыкался) и играем одним
   элементом — внутри блока смены источника нет вовсе. Титулы MediaSession переключаем
   по времени на границах треков. Недоступный трек (нет в кэше и в репо) — поток не строим,
   держим обычную цепочку с alt-fallback. */
function stripId3(b) {
  return b.slice(0, 10).arrayBuffer().then((ab) => {
    const h = new Uint8Array(ab);
    if (h[0] === 0x49 && h[1] === 0x44 && h[2] === 0x33) { // "ID3"
      const n = ((h[6] & 127) << 21) | ((h[7] & 127) << 14) | ((h[8] & 127) << 7) | (h[9] & 127);
      if (n > 0 && 10 + n < b.size) return b.slice(10 + n);
    }
  }, () => null).then((x) => x || b);
}
/* точная длительность MP3 по кадрам: суммарно кадры × сэмплы / частота (VBR без Xing даёт точный результат) */
function mp3ScanDur(b) {
  return b.arrayBuffer().then((ab) => {
    const v = new Uint8Array(ab);
    const n = v.length;
    const BIT = { 3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0],
                  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0] };
    const SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
    let i = 0, frames = 0, sr = 0, spf = 1152;
    while (i < n - 4) {
      if (v[i] === 0xFF && (v[i + 1] & 0xE0) === 0xE0) {
        const ver = (v[i + 1] >> 3) & 3, layer = (v[i + 1] >> 1) & 3;
        if (layer === 1) {
          const bri = (v[i + 2] >> 4) & 15, sri = (v[i + 2] >> 2) & 3;
          const br = (BIT[ver === 3 ? 3 : 2] || [])[bri] || 0;
          const srl = SR[ver] || [0, 0, 0];
          const sr0 = sri < 3 ? (srl[sri] || 0) : 0;
          if (br && sr0) {
            const pad = (v[i + 2] >> 1) & 1;
            const fs = Math.floor((ver === 3 ? 144 : 72) * br * 1000 / sr0) + pad;
            frames++; spf = ver === 3 ? 1152 : 576; sr = sr0;
            i += fs; continue;
          }
        }
      }
      i++;
    }
    return (frames && sr) ? { frames: frames, sr: sr, spf: spf } : null;
  }).catch(() => null);
}
async function buildBlockStream(list) {
  const bs = await Promise.all(list.map((el) =>
    mediaBlob(el).then((u) => (u && el.__blobB) ? el.__blobB : null, () => null)));
  if (bs.some((x) => !x)) return null; // есть недоступный трек — обычная цепочка
  const parts = [];
  for (let i = 0; i < bs.length; i++) parts.push(await stripId3(bs[i]));
  const meta = [];
  for (const p of parts) { const m = await mp3ScanDur(p); if (!m) return null; meta.push(m); }
  const bounds = [];
  let acc = 0;
  for (const m of meta) { bounds.push(acc); acc += m.frames * m.spf / m.sr; }
  // Chrome считает длительность потока по Info/Xing первого трека — без правки поток мог бы
  // «заканчиваться» на первом треке. Правим счётчик кадров на суммарный, TOC — линейный.
  let head = new Uint8Array(await parts[0].slice(0, 256).arrayBuffer());
  let tagPos = -1;
  for (let i = 0; i < head.length - 8; i++) {
    if (head[i] === 0x49 && head[i + 1] === 0x6e && head[i + 2] === 0x66 && head[i + 3] === 0x6f) { tagPos = i; break; } // "Info"
    if (head[i] === 0x58 && head[i + 1] === 0x69 && head[i + 2] === 0x6e && head[i + 3] === 0x67) { tagPos = i; break; } // "Xing"
  }
  let outParts = parts;
  if (tagPos >= 0 && tagPos + 16 <= head.length) {
    let total = 0; for (const m of meta) total += m.frames;
    let size = 0; for (const p of parts) size += p.size;
    const dv = new DataView(head.buffer);
    dv.setUint32(tagPos + 8, total);
    dv.setUint32(tagPos + 12, size);
    for (let i = 0; i < 100 && tagPos + 16 + i < head.length; i++) head[tagPos + 16 + i] = Math.floor(256 * i / 100);
    outParts = [new Blob([head]), parts[0].slice(256)].concat(parts.slice(1));
  }
  const big = new Blob(outParts, { type: "audio/mpeg" });
  return { url: URL.createObjectURL(big), bounds: bounds, titles: list.map((el) => mediaTitle(el)) };
}
function fmtMS(s) {
  s = Math.max(0, Math.round(s));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
/* v12.9.21: визуальный статус потока — у треков блока убираем нативные плееры (иначе видно
   «слепленный» плеер первого трека на весь блок), показываем статус играющего трека */
function blockUIDisable(list) {
  list.forEach((a) => { try { a.controls = false; } catch (e) {} });
  const bEl = list[0] ? list[0].closest(".aud-block") : null;
  if (bEl) { bEl.classList.add("streaming"); bEl.querySelectorAll(".aud-item").forEach((it) => it.classList.remove("cur")); }
}
function blockUIRestore(list) {
  list.forEach((a) => {
    if (blockStream && blockStream.el === a) return; // src потока остаётся — резюм кнопкой блока; нативный плеер с «слепленной» длительностью не показываем
    try { a.controls = true; } catch (e) {}
  });
  const bEl = list[0] ? list[0].closest(".aud-block") : null;
  if (bEl) {
    bEl.classList.remove("streaming");
    bEl.querySelectorAll(".aud-item").forEach((it) => {
      it.classList.remove("cur");
      const bar = it.querySelector(".aud-cur-bar i"); if (bar) bar.style.width = "0%";
      const tt = it.querySelector(".aud-cur-t"); if (tt) tt.textContent = "";
    });
  }
}
function applyBlockStream(list, st) {
  if (streamActive || mediaQi !== 0) return; // уже ушли с первого трека — обычная цепочка
  const el = list[0];
  if (!el || !el.isConnected) return;
  streamActive = true;
  blockStream = { el: el, list: list, url: st.url, bounds: st.bounds, titles: st.titles, metaIdx: -1 };
  blockUIDisable(list); // v12.9.21: нативные плееры треков блока уступают место статусу потока
  const t = el.currentTime || 0;
  const wasPlaying = !el.paused;
  try {
    if (wasPlaying) el.pause();
    if (el.dataset.blobUrl) { URL.revokeObjectURL(el.dataset.blobUrl); delete el.dataset.blobUrl; el.__blobB = null; }
    el.src = st.url;
    lastSourceAt = Date.now(); // v12.9.20: подмена источника — окно риска
    resumeAt(el, t, wasPlaying);
    el.load();
  } catch (e) { streamActive = false; blockStream = null; }
}
let blockBuildPending = null; // v12.9.19: идёт сборка единого потока — играющему треку src не подменяем
function syncBlockMeta() {
  if (!blockStream || !blockStream.bounds.length) return;
  const t = blockStream.el.currentTime || 0;
  let idx = 0;
  while (idx + 1 < blockStream.bounds.length && t >= blockStream.bounds[idx + 1]) idx++;
  if (idx !== blockStream.metaIdx) {
    blockStream.metaIdx = idx;
    if ("mediaSession" in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({ title: blockStream.titles[idx], artist: "Маккавеев А. В.", album: "Псалтирь — слушание" });
        navigator.mediaSession.playbackState = "playing";
      } catch (e) { /* без сессии */ }
    }
    // v12.9.21: подсветить трек, который играет именно сейчас
    if (blockStream.el.isConnected) {
      const bEl = blockStream.el.closest(".aud-block");
      if (bEl) bEl.querySelectorAll(".aud-item").forEach((it, i) => {
        if (it.classList.contains("cur") !== (i === idx)) it.classList.toggle("cur", i === idx);
      });
    }
  }
  // v12.9.21: полоса прогресса и время текущего трека (дёшево, вызывается раз в секунду)
  if (blockStream.el.isConnected) {
    const bEl = blockStream.el.closest(".aud-block");
    if (bEl) {
      const b = blockStream.bounds;
      const end = idx + 1 < b.length ? b[idx + 1] : (blockStream.el.duration || b[b.length - 1]);
      const dur = end - b[idx];
      const it = bEl.querySelectorAll(".aud-item")[idx];
      if (it && dur > 0) {
        const pos = Math.min(Math.max(t - b[idx], 0), dur);
        const bar = it.querySelector(".aud-cur-bar i");
        if (bar) bar.style.width = Math.round(100 * pos / dur) + "%";
        const tt = it.querySelector(".aud-cur-t");
        if (tt) tt.textContent = "▸ " + fmtMS(pos) + " / " + fmtMS(dur);
      }
    }
  }
}
function blockJump(dir) {
  // v12.9.18: переход к соседнему треку блока из единого потока — трек играем своим blob
  // (время-перематка потока опирается на оценку Chrome по VBR и может быть неточной)
  if (!blockStream || !blockStream.bounds.length || !mediaChain) return false;
  const t = blockStream.el.currentTime || 0;
  let idx = 0;
  while (idx + 1 < blockStream.bounds.length && t >= blockStream.bounds[idx + 1]) idx++;
  const k = dir > 0 ? idx + 1 : (t - blockStream.bounds[idx] > 3 ? idx : idx - 1);
  if (k < 0 || k >= blockStream.list.length) return false;
  streamActive = false;
  blockUIRestore(blockStream.list); // v12.9.21: ручной переход — возвращаем нативные плееры треков
  blockStream.list.forEach((a) => a.pause());
  mediaQi = k;
  mediaChain.play(k);
  return true;
}

function showListenStep(i) {
  const steps = listenSteps;
  if (!steps || !steps.length) return;
  viewMode = "listen";
  listenPage = Math.max(0, Math.min(i, steps.length - 1));
  const st = steps[listenPage];
  // v12.9.17: освобождаем blob у вышедших из DOM и уже не играющих элементов
  try {
    document.querySelectorAll("audio[data-blob-url]").forEach((el) => {
      if (!el.isConnected && el.paused) { URL.revokeObjectURL(el.dataset.blobUrl); delete el.dataset.blobUrl; }
    });
    // v12.9.18: единый поток блока, вышедший из DOM и остановленный — освобождаем
    if (blockStream && !blockStream.el.isConnected && blockStream.el.paused) {
      URL.revokeObjectURL(blockStream.url); blockStream = null; streamActive = false;
    }
  } catch (e) {}
  const c = document.getElementById("content");
  clearColumnStyles(c);
  document.body.classList.remove("menu-view");
  document.body.classList.add("flow-view");
  const pi = document.getElementById("page-indicator");
  if (pi) pi.textContent = "—";
  document.getElementById("kathisma-line").textContent = listenKath ? "Слушаем кафизму " + listenKath : "Слушаем кафизму";
  let html = '<div class="flow"><div class="kathisma-title listen-title">' + esc(st.title) + "</div>";
  html += '<div class="dl-row"><button class="go listen-dl" id="listen-dl">' + DL_ICON + '<span id="dl-label">' + dlState() + "</span></button></div>";
  for (const it of st.items) {
    if (it.a) html += '<div class="aud"><div class="aud-t">' + esc(it.a[1]) + '</div><audio controls preload="none" src="' + esc(it.a[0]) + '" data-alt="' + esc(it.a[0].replace(/^audio\/wp-content\/uploads\/psalms\//, AUD_FALLBACK)) + '"></audio></div>';
    else if (it.b) {
      html += '<div class="aud-block"><div class="aud-block-t">' + esc(it.b.title) + '</div><button class="go gold listen-play">▶ Прослушать блок</button>';
      for (const au of it.b.auds) {
        html += '<div class="aud-item"><div class="aud-t">' + esc(au[1]) + '</div>' +
          '<div class="aud-cur"><span class="aud-cur-t"></span><div class="aud-cur-bar"><i></i></div></div>' +
          '<audio controls preload="none" src="' + esc(au[0]) + '"' +
          (au[2] ? ' data-alt="' + esc(au[2].replace(/^audio\/wp-content\/uploads\/psalms\//, AUD_FALLBACK)) + '"' : ' data-alt="' + esc(au[0].replace(/^audio\/wp-content\/uploads\/psalms\//, AUD_FALLBACK)) + '"') + '></audio></div>';
      }
      html += "</div>";
    }
    else if (it.n) {
      html += '<button class="go gold names-btn" data-kind="' + it.n[0] + '" data-idx="' + st.items.indexOf(it) + '">' +
        (it.n[0] === "health" ? "О здравии" : "Об упокоении") + " (" + it.n[1].length + " имён) →</button>";
    }
  }
  html += '<button class="go accent next-btn">На главный экран</button>';
  html += '<div class="listen-diag" id="listen-diag">Сбои звука: ожиданий 0 · вмешательств 0</div>';
  html += '</div><div class="aud-note">Аудио хранится в приложении; прослушанное остаётся в кэше и работает офлайн.</div>';
  c.innerHTML = html;
  // заголовок слушания: одна строка, автоподгон размера (v12.9.10)
  const tt = document.querySelector("#content .listen-title");
  if (tt) {
    tt.style.whiteSpace = "nowrap";
    let fs = 19;
    tt.style.fontSize = fs + "px";
    while (tt.scrollWidth > tt.clientWidth && fs > 13) { fs -= 0.5; tt.style.fontSize = fs + "px"; }
  }
  // «скачать всё для офлайна»: догружаем все аудио текущего дня — перехватится service worker
  const dl = document.getElementById("listen-dl");
  if (dl) dl.addEventListener("click", () => downloadDayAudio());
  const allA = c.querySelectorAll("audio");
  allA.forEach((au) => {
    au.addEventListener("play", () => {
      allA.forEach((b) => { if (b !== au) b.pause(); });
      if (streamActive && blockStream && blockStream.el !== au) { streamActive = false; blockUIRestore(blockStream.list); } // v12.9.18: ручной трек — выходим из потока
      if (au.closest(".aud")) { mediaChain = null; mediaQi = -1; } // одиночный трек — без очереди
      setMediaSession(au);
      // v12.9.19: пока блок строит/держит единый поток — играющему треку src не подменяем
      // (иначе слышен повтор начала); после конца потока или ручного тапа — как раньше
      if (!au.closest(".aud-block") || (!blockBuildPending && !streamActive)) {
        mediaPreloadBlob(au); // v12.9.17: одиночный трек — тоже целиком в память
      }
      maybeAutoDownload(); // v12.9.16: первое нажатие запуска — докачать аудио дня в фоне
    });
    if (au.hasAttribute("data-alt")) au.addEventListener("error", () => {
      if ((au.getAttribute("src") || "").startsWith("blob:")) return; // v12.9.17: blob не имеет alt-fallback
      if (au.getAttribute("src") !== au.getAttribute("data-alt")) { au.setAttribute("src", au.getAttribute("data-alt")); au.load(); }
    });
    // v12.9.22: диагностика — ждём (буфер кончился) и stalled (прерывистая подача);
    // старт источника и конец данных — не считаем сбоем
    au.addEventListener("waiting", () => {
      if (au.paused || au.ended) return;
      if (Date.now() - lastSourceAt < 2000) return;
      if (au.duration && au.duration - au.currentTime < 0.5) return;
      audioDiag.waits++; audioDiag.last = Date.now();
    });
    au.addEventListener("stalled", () => {
      if (au.paused || au.ended) return;
      if (Date.now() - lastSourceAt < 2000) return;
      if (au.duration && au.duration - au.currentTime < 0.5) return;
      audioDiag.waits++; audioDiag.last = Date.now();
    });
  });
  c.querySelectorAll(".aud-block").forEach((bEl) => {
    const list = Array.from(bEl.querySelectorAll("audio"));
    const btn = bEl.querySelector(".listen-play");
    if (!btn || !list.length) return;
    let qi = -1;
    // v12.9.15: следующий трек буферизуем заранее — при блокировке экрана сеть тормозится,
    // и незагруженный следующий стартует без звука
    const qPlay = (idx) => {
      const el = list[idx];
      if (!el) return;
      mediaChain = { list: list, play: qPlay };
      mediaQi = idx;
      // v12.9.19: играющему треку src не подменяем (иначе слышен повтор начала) —
      // остальные треки грузим в память для потока; поток подменит источник один раз
      for (let j = idx; j < list.length; j++) mediaPreloadBlob(list[j], j !== idx);
      const p = el.play();
      lastSourceAt = Date.now(); // v12.9.20: реальный старт источника — окно риска реатача
      if (p && p.catch) p.catch((e) => {
        // v12.9.20: на устройстве подмена источника успевает поставить паузу, пока play()
        // ещё в полёте — обещание отклоняется (AbortError), и старый обработчик через 1,5 c
        // делал load() — источник перезагружался и звук «играл заново с начала».
        // Отклонение из-за нашей же паузы игнорируем; ретраи — только если трек так и не играет.
        if (e && e.name === "AbortError") return;
        setTimeout(() => { try { if (!el.paused) return; el.play(); } catch (e2) {} }, 400);
        setTimeout(() => { try { if (!el.paused) return; const t = el.currentTime || 0; el.load(); resumeAt(el, t, true); el.play(); } catch (e2) {} }, 1500);
      });
    };
    btn.addEventListener("click", () => {
      // v12.9.18: блок уже играл единым потоком — пауза/продолжение (или заново с начала)
      if (blockStream && blockStream.list === list) {
        const el = blockStream.el;
        streamActive = true;
        blockUIDisable(list); // v12.9.21: возобновили поток — снова статус вместо плееров
        if (!el.paused && !el.ended) { el.pause(); mediaState("paused"); return; }
        if (el.ended) { try { el.currentTime = 0; } catch (e) {} }
        mediaState("playing");
        const p = el.play();
        if (p && p.catch) p.catch(() => {});
        return;
      }
      list.forEach((a) => a.pause());
      qi = 0; streamActive = false; blockStream = null;
      blockUIRestore(list); // v12.9.21: чистим статус прошлого запуска
      qPlay(0);
      blockBuildPending = list;
      buildBlockStream(list).then((st) => {
        if (st) applyBlockStream(list, st);
        else if (list[0]) mediaBlob(list[0]).then((u) => { if (u) mediaApplyBlob(list[0], u); }); // v12.9.19: поток не вышел — хотя бы трек в память
      }).finally(() => { blockBuildPending = null; });
    });
    list.forEach((a, idx) => {
      a.addEventListener("play", () => {
        if (streamActive && blockStream && blockStream.el !== a) streamActive = false; // v12.9.18: ручной трек — выходим из потока
        if (qi >= 0 && idx !== qi) qi = idx;
      });
      a.addEventListener("ended", () => {
        // v12.9.18: единый поток дошёл до конца блока — стоп; в блоке смены источника нет
        if (streamActive && blockStream && blockStream.el === a) { qi = -1; streamActive = false; mediaState("paused"); blockUIRestore(blockStream.list); return; }
        if (streamActive) return;
        if (qi >= 0 && idx === qi) {
          qi = idx + 1;
          if (qi < list.length) qPlay(qi); else { qi = -1; mediaState("paused"); }
        }
      });
    });
  });
  c.querySelectorAll(".names-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const it2 = st.items[+btn.dataset.idx];
      if (it2 && it2.n) showNames(it2.n[0], it2.n[1], it2.n[2], it2.n[3]);
    });
  });
  const nb = c.querySelector(".next-btn");
  if (nb) nb.addEventListener("click", () => showMenu());
  window.scrollTo({ top: 0 });
  setBack(true, () => showMenu());
}

function showNames(kind, names, head, tail) {
  viewMode = "listen-names";
  const c = document.getElementById("content");
  clearColumnStyles(c);
  document.body.classList.remove("menu-view");
  // v12.9.14.1: БЕЗ flow-view — иначе CSS перебивает колонки (overflow: visible),
  // тапы/свайпы не листают контент; имена листаются точно как кафизма
  document.body.classList.remove("flow-view");
  const pi = document.getElementById("page-indicator");
  if (pi) pi.textContent = "—";
  const cap = kind === "health" ? "О здравии" : "Об упокоении";
  document.getElementById("kathisma-line").textContent = cap;
  let html = '<div class="flow"><div class="kathisma-title">' + cap + "</div>";
  if (head) html += '<div class="blk">' + head.split("\n").map((l) => lineDiv(l)).join("") + "</div>";
  html += '<div class="blk names">' + names.map((l) => lineDiv(l)).join("") + "</div>";
  if (tail) html += '<div class="blk">' + tail.map((l) => lineDiv(l)).join("") + "</div>";
  html += "</div>";
  c.innerHTML = html;
  // v12.9.14: имена в слушании листаются постранично — как при чтении кафизмы
  if (readingPaged()) { curPage = 0; paginateCore(); }
  setBack(true, () => showListenStep(listenPage));
}

// Слушать правила онлайн: та же начитка Антона Дайнеко (2006, Свято-Елисаветинский монастырь),
// прослушивание на стороне ВК — без скачивания файлов (до согласования с монастырём)
const VK_RULE_UTRO = "https://vk.ru/audio-2001240055_36240055";
const VK_RULE_VECHER = "https://vk.ru/audio-2001240054_36240054";

// v12.9.13: икон-кнопки главного экрана — «читать» (книжка) и «слушать» (стрелка)
const ICON_BOOK = '<svg class="ib-i" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="#fff" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M11.5 6.2 C9 5.3 5.6 5.5 3.6 6.3 L3.6 17.6 C5.6 16.8 9 16.6 11.5 17.4 Z"/><path d="M12.5 6.2 C15 5.3 18.4 5.5 20.4 6.3 L20.4 17.6 C18.4 16.8 15 16.6 12.5 17.4 Z"/><path d="M5.6 8.3 C7.2 8.1 9.2 8.2 10.4 8.6" stroke-width="1"/><path d="M5.6 11 C7.2 10.8 9.2 10.9 10.4 11.3" stroke-width="1"/><path d="M13.6 8.6 C14.8 8.2 16.8 8.1 18.4 8.3" stroke-width="1"/><path d="M13.6 11.3 C14.8 10.9 16.8 10.8 18.4 11" stroke-width="1"/></g></svg>';
const ICON_PLAY = '<svg class="ib-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 6.5 L8.5 17.5 L17.5 12 Z" fill="#fff"/></svg>';

function showMenu() {
  viewMode = "menu";
  viewingManual = null;
  viewingRule = null;
  const c = document.getElementById("content");
  clearColumnStyles(c); // сброс постраничного режима: меню листается как обычная страница
  document.body.classList.add("menu-view");
  document.body.classList.remove("flow-view");
  const pi = document.getElementById("page-indicator");
  if (pi) pi.textContent = "—";
  c.innerHTML = "";
  const todayStr = moscowDateStr();
  document.getElementById("date-line").textContent = shortDate(todayStr);
  document.getElementById("kathisma-line").textContent = "Меню";
  const pr = document.getElementById("psalm-range-line");
  if (pr) pr.textContent = "";

  // «Молитвы на потребу»: сколько молитв дня осталось прочитать (бейдж только в обязательные дни)
  const dueN = prayersDue().length;
  const rem = prayerReminder();

  const cached = JSON.parse(localStorage.getItem(LS_CACHE_TODAY) || "null");
  const kathOk = !!(cached && cached.date === todayStr);
  const kath = kathOk ? cached.kathisma : null;
  // v12.9.13: строки с икон-кнопками — «читать» (книжка, синяя) и «слушать» (стрелка / VK, золотая)
  const updSpan = (ok) => '<span class="' + (ok ? "upd-ok" : "upd-bad") + '">' + (ok ? "Обновлено сегодня" : "Не обновлено") + "</span>";
  const MCROSS = '<svg class="mcr" width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><g stroke="#b8952e" stroke-width="2" stroke-linecap="round"><line x1="12" y1="2" x2="12" y2="22"/><line x1="9" y1="5.5" x2="15" y2="5.5"/><line x1="6" y1="10" x2="18" y2="10"/><line x1="9.5" y1="15.5" x2="14.5" y2="18"/></g></svg>';
  let kathTitleStr = "Кафизма дня";
  let kathRange = "";
  let kathUp = '<span class="upd-bad">Не обновлено</span> · определится при первом обновлении';
  if (kath && KATHISMA_PSLMS[kath]) {
    const lo = KATHISMA_PSLMS[kath][0], hi = KATHISMA_PSLMS[kath][1];
    kathTitleStr = "Кафизма " + kath;
    kathRange = "псалмы " + lo + (lo === hi ? "" : "–" + hi);
    kathUp = updSpan(kathOk);
  }
  // статус «Чтения дня»: сегодняшний день есть в данных месяца (или был открыт)
  let rOk = false;
  try {
    const r = JSON.parse(localStorage.getItem(LS_READINGS) || "null");
    rOk = !!(r && r.date === moscowISODate());
  } catch (e) {}
  const prayersMeta = "в полночь 19.09 и 21.11";
  // прогресс кафизмы — сразу под блоком кафизмы (v12.9.13)
  let prsHtml = "";
  if (kath) {
    const prs2 = JSON.parse(localStorage.getItem(LS_PROGRESS) || "null");
    if (prs2 && prs2.date === todayStr && prs2.kathisma === kath && prs2.total > 1) {
      const frac = Math.min(1, Math.max(0, (prs2.page + 1) / prs2.total));
      const t = prs2.total;
      const pgWord = (t % 100 >= 11 && t % 100 <= 14) ? "страниц" : (t % 10 === 1 ? "страница" : (t % 10 >= 2 && t % 10 <= 4 ? "страницы" : "страниц"));
      prsHtml = '<div class="mprog"><div class="prog"><i style="width:' + Math.round(frac * 100) + '%"></i></div><div class="mprog-t">Прочитано ' + (prs2.page + 1) + " из " + t + " " + pgWord + "</div></div>";
    }
  }

  c.innerHTML =
    '<div class="menu">' +
    '<div class="menu-date">' + esc(todayStr) + "</div>" +
    // напоминание за 15 минут до молитвы (23:45–00:00 накануне обязательного дня)
    (rem ? '<div class="remind" id="menu-remind" data-pr="' + esc(rem.id) + '"><div class="r-t">' + esc(rem.title) + ' — в ' + esc(rem.timeLabel) + '</div><div class="r-s">Через 15 минут</div></div>' : "") +
    // порядок v12.9: Утреннее правило → Кафизма дня → Чтения дня → Вечернее правило → Молитвы на потребу
    '<div class="mrow"><div class="mtl"><div class="mt">' + MCROSS + '<span class="mtitle">Утреннее правило</span></div></div><div class="mact"><button class="ib" id="menu-utro" title="Читать" aria-label="Читать">' + ICON_BOOK + '</button><a class="ib gold vk" id="menu-utro-vk" href="' + VK_RULE_UTRO + '" target="_blank" rel="noopener" title="Слушать в VK">VK</a></div></div>' +
    '<div class="mrow"><div class="mtl"><div class="mt">' + MCROSS + '<span class="mtitle">' + esc(kathTitleStr) + '</span></div>' + (kathRange ? '<div class="msub">' + kathRange + "</div>" : "") + '<div class="msub mup">' + kathUp + "</div>" + prsHtml + '</div><div class="mact"><button class="ib" id="menu-daily" title="Читать" aria-label="Читать">' + ICON_BOOK + '</button><button class="ib gold" id="kath-listen" title="Слушать" aria-label="Слушать">' + ICON_PLAY + '</button></div></div>' +
    '<div class="mrow"><div class="mtl"><div class="mt">' + MCROSS + '<span class="mtitle">Чтения дня</span></div><div class="msub">Евангелие и Апостол</div><div class="msub mup">' + updSpan(rOk) + '</div></div><div class="mact"><button class="ib" id="menu-readings" title="Читать" aria-label="Читать">' + ICON_BOOK + '</button></div></div>' +
    '<div class="mrow"><div class="mtl"><div class="mt">' + MCROSS + '<span class="mtitle">Вечернее правило</span></div></div><div class="mact"><button class="ib" id="menu-vecher" title="Читать" aria-label="Читать">' + ICON_BOOK + '</button><a class="ib gold vk" id="menu-vecher-vk" href="' + VK_RULE_VECHER + '" target="_blank" rel="noopener" title="Слушать в VK">VK</a></div></div>' +
    '<div class="mrow"><div class="mtl"><div class="mt">' + MCROSS + '<span class="mtitle">Молитвы на потребу</span>' + (dueN ? '<span class="mbadge">' + dueN + "</span>" : "") + '</div><div class="msub">' + prayersMeta + '</div></div><div class="mact"><button class="ib" id="menu-prayers" title="Открыть" aria-label="Открыть">' + ICON_BOOK + '</button></div></div>' +
    // порядок v12.9.4: … → Молитвы на потребу → Каноны и акафисты
    '<div class="mrow"><div class="mtl"><div class="mt">' + MCROSS + '<span class="mtitle">Каноны и акафисты</span></div></div><div class="mact"><button class="ib" id="menu-canonics" title="Открыть" aria-label="Открыть">' + ICON_BOOK + '</button></div></div>' +
    "</div>";
  setBack(false);
  const dateEl = document.querySelector(".menu-date");
  if (dateEl) {
    dateEl.style.whiteSpace = "nowrap";
    let fs = 30.5;
    dateEl.style.fontSize = fs + "px";
    while (dateEl.scrollWidth > dateEl.clientWidth && fs > 18) {
      fs -= 0.5;
      dateEl.style.fontSize = fs + "px";
    }
  }
  const bd = document.getElementById("menu-daily");
  if (bd) bd.addEventListener("click", () => {
    viewMode = "daily";
    viewingRule = null;
    // «Продолжить со страницы N»: позиция восстанавливается после пагинации (v12)
    const prs = JSON.parse(localStorage.getItem(LS_PROGRESS) || "null");
    // v12.9.14.2: без !doneState("daily") — ложная отметка «прочитано» (писалась до 12.9.14.1)
    // держала резюме выключенным весь день; «не дочитано» уже гарантирует prs.page < prs.total - 1
    resumePage = (prs && prs.date === todayStr && prs.kathisma === kath && prs.total > 1 && prs.page > 0 && prs.page < prs.total - 1) ? prs.page : null;
    updateDaily(true);
  });
  const br = document.getElementById("menu-readings");
  if (br) br.addEventListener("click", () => showReadings());
  const bu = document.getElementById("menu-utro");
  if (bu) bu.addEventListener("click", () => showRule("utro"));
  const bv = document.getElementById("menu-vecher");
  if (bv) bv.addEventListener("click", () => showRule("vecher"));
  const bp = document.getElementById("menu-prayers");
  if (bp) bp.addEventListener("click", () => showPrayers());
  const bc = document.getElementById("menu-canonics");
  if (bc) bc.addEventListener("click", () => showCanonics());
  const kl = document.getElementById("kath-listen");
  if (kl) kl.addEventListener("click", () => showListen());
  const rm = document.getElementById("menu-remind");
  if (rm) rm.addEventListener("click", () => openPrayer(rm.dataset.pr));

  // актуализируем карточку дня в фоне, без перерисовки чтения
  (async () => {
    try {
      const r = await fetch("data/latest.json", { cache: "no-store" });
      if (!r.ok) return;
      const latest = await r.json();
      if (viewMode !== "menu") return;
      if (latest && latest.date === todayStr && KATHISMA_PSLMS[latest.kathisma]) {
        const kk = latest.kathisma;
        const bK = document.getElementById("menu-daily");
        const row = bK ? bK.closest(".mrow") : null;
        if (!row) return;
        const ms = row.querySelector(".msub");
        const mu = row.querySelector(".mup");
        if (mu) mu.innerHTML = '<span class="upd-ok">Обновлено сегодня</span>';
        if (kk !== kath && ms) {
          ms.textContent = "псалмы " + KATHISMA_PSLMS[kk][0] + (KATHISMA_PSLMS[kk][0] === KATHISMA_PSLMS[kk][1] ? "" : "–" + KATHISMA_PSLMS[kk][1]);
        }
      }
    } catch (e) { /* без сети — показываем кэш */ }
  })();

  // чтения дня: фоновой загрузкой файла месяца — бейдж показывает реальное состояние
  (async () => {
    try {
      const ds = moscowISODate();
      const day = await fetchReadingsDay(ds);
      if (!day) return;
      readingsCache = { date: ds, data: day };
      if (viewMode !== "menu") return;
      const rb = document.getElementById("menu-readings");
      const rr = rb ? rb.closest(".mrow") : null;
      if (!rr) return;
      const ms2 = rr.querySelector(".mup");
      if (ms2) {
        const st2 = ms2.querySelector(".upd-ok, .upd-bad");
        if (st2 && !rOk) { st2.className = "upd-ok"; st2.textContent = "Обновлено сегодня"; }
      }
    } catch (e) { /* без сети — показываем кэш */ }
  })();
}

const bMenu = document.getElementById("btn-menu");
if (bMenu) bMenu.addEventListener("click", showMenu);
const klTap = document.getElementById("kathisma-line");
if (klTap) klTap.addEventListener("click", () => { if (viewMode !== "menu") showMenu(); });

showMenu();
