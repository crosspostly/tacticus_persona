////////////////////////////////////////////////////////////////////////////////
// Tacticus War Forge — Google Apps Script
// Бесплатный инструмент для игроков Warhammer 40,000: Tacticus
// Автоматический расчёт команд защиты и нападения для Guild Wars
////////////////////////////////////////////////////////////////////////////////

// ============================================================================
// КОНСТАНТЫ: УРОВНИ ПОЛЯ БОЯ И RARITY CAPS
// ============================================================================

/**
 * Словарь уровней поля боя.
 * Ключ — название уровня (как в выпадающем списке).
 * Значение — массив из 5 rarity caps для каждой линии защиты
 * (от самой сильной линии к самой слабой).
 */
var BATTLEFIELD_LEVELS = {
  'Эпический/Редкий':    ['Epic', 'Epic', 'Rare', 'Rare', 'Rare'],
  'Редкий/Необычный':    ['Rare', 'Rare', 'Uncommon', 'Uncommon', 'Uncommon']
};

/**
 * Порядок редкостей от высшей к низшей (для сравнения).
 * Индекс 0 = высшая (Legendary), индекс выше = низшая.
 */
var RARITY_ORDER = ['Legendary', 'Epic', 'Rare', 'Uncommon', 'Common'];

/**
 * Словарь рангов (уровней прокачки) → числовой коэффициент силы.
 * Используется для нормализации данных из API и дальнейших расчётов.
 */
var RANK_POWER = {
  'Stone':   0,
  'Iron':    1,
  'Bronze':  2,
  'Silver':  3,
  'Gold':    4,
  'Diamond': 5
};

/**
 * Максимальный сырой ранг (целочисленный, из API) для каждой редкости.
 * Используется для срезки (capping) эффективного ранга персонажа,
 * когда его редкость превышает rarity cap линии защиты.
 *
 * Значения соответствуют верхней границе tier'а:
 *   Common:    3  (Iron III)
 *   Uncommon:  6  (Bronze III)
 *   Rare:      9  (Silver III)
 *   Epic:     12  (Gold III)
 *   Legendary:17  (Diamond III и выше)
 */
var RARITY_MAX_RANK = {
  'Common':    3,
  'Uncommon':  6,
  'Rare':      9,
  'Epic':     12,
  'Legendary':17
};

// ============================================================================
// МЕНЮ
// ============================================================================

/**
 * Создаёт пользовательское меню «Tacticus War Forge» в интерфейсе Google Sheets.
 * Вызывается автоматически при открытии таблицы.
 */
function onOpen() {
  var ui = SpreadsheetApp.getUi();
  var menu = ui.createMenu('Tacticus War Forge');
  menu.addItem('Настроить лист', 'setupSheet');
  menu.addItem('Рассчитать команды', 'main');
  menu.addToUi();
}

// ============================================================================
// НАСТРОЙКА ЛИСТА
// ============================================================================

/**
 * Настраивает (или перенастраивает) лист «me»:
 *   - Создаёт лист, если отсутствует
 *   - Очищает всё содержимое
 *   - Размещает поля ввода, заголовки и заготовки таблиц
 */
function setupSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  // --- Получаем или создаём лист «me» ---
  var sheet = ss.getSheetByName('me');
  if (!sheet) {
    sheet = ss.insertSheet('me');
  } else {
    sheet.clear();
  }

  // --- Защита листа «2026» от создания (его ещё нет, но напоминаем) ---
  // В будущем здесь будет проверка существования листа «2026» с мета-данными.

  // ====== Секция 1: Заголовок (строка 1) ======
  sheet.getRange('B1').setValue('Tacticus War Forge');
  sheet.getRange('B1').setFontWeight('bold').setFontSize(14);

  // ====== Секция 2: Поле ввода API-ключа (строка 2) ======
  sheet.getRange('A2').setValue('API Key:');
  sheet.getRange('A2').setFontWeight('bold');
  sheet.getRange('B2').setValue('');  // Пустая ячейка для ввода ключа пользователем

  // ====== Секция 3: Выбор уровня поля боя (строка 3) ======
  sheet.getRange('A3').setValue('Уровень поля боя:');
  sheet.getRange('A3').setFontWeight('bold');

  // Выпадающий список с вариантами уровней
  var levels = Object.keys(BATTLEFIELD_LEVELS);
  var validation = SpreadsheetApp.newDataValidation()
    .requireValueInList(levels, true)
    .setAllowInvalid(false)
    .build();
  sheet.getRange('B3').setDataValidation(validation);
  sheet.getRange('B3').setValue(levels[0]);  // Значение по умолчанию — первый уровень

  // ====== Секция 4: Заголовок кнопки (C2) и инструкция (C3) ======
  // ИНСТРУКЦИЯ: вручную вставьте рисунок-кнопку над ячейкой C2 и назначьте
  // ей скрипт «main». Ячейка C2 служит текстовой подсказкой о назначении кнопки.
  sheet.getRange('C2').setValue('⚔️ Подключить и рассчитать');
  sheet.getRange('C2').setFontWeight('bold').setFontColor('#1a73e8');

  // Инструкция по созданию кнопки
  sheet.getRange('C3').setValue('Назначьте макрос \'main\' на кнопку (Вставка → Рисунок → Назначить скрипт)');
  sheet.getRange('C3').setFontSize(9).setFontColor('#666666');
  sheet.getRange('C2:C3').setWrap(true);

  // ====== Секция 5: Заголовки таблицы ростера (строка 5) ======
  sheet.getRange('A5').setValue('Персонаж');
  sheet.getRange('A5').setFontWeight('bold');
  sheet.getRange('B5').setValue('Редкость');
  sheet.getRange('B5').setFontWeight('bold');
  sheet.getRange('C5').setValue('Ранг');
  sheet.getRange('C5').setFontWeight('bold');

  // ====== Секция 6: Заголовок вывода результатов (колонка E+) ======
  sheet.getRange('E5').setValue('РЕЗУЛЬТАТЫ');
  sheet.getRange('E5').setFontWeight('bold').setFontColor('#d93025');

  // --- Автоподгонка ширины колонок ---
  sheet.autoResizeColumns(1, 5);

  // --- Замораживаем строку заголовков ---
  sheet.setFrozenRows(5);

  log('Лист «me» успешно настроен.');
}

// ============================================================================
// ГЛАВНАЯ ТОЧКА ВХОДА
// ============================================================================

/**
 * Основная функция, вызываемая по нажатию кнопки «Подключить и рассчитать».
 * Читает API-ключ и уровень поля боя из листа «me», получает ростер,
 * мета-статистику, строит команды защиты и нападения, выводит результат.
 */
function main() {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName('me');
    if (!sheet) {
      throw new Error('Лист «me» не найден. Выполните «Настроить лист» из меню.');
    }

    // --- Чтение входных данных ---
    var apiKey = sheet.getRange('B2').getValue().toString().trim();
    if (!apiKey) {
      SpreadsheetApp.getUi().alert('Ошибка', 'Введите API-ключ в ячейку B2.', SpreadsheetApp.getUi().ButtonSet.OK);
      return;
    }

    var levelName = sheet.getRange('B3').getValue().toString().trim();
    var capsList = BATTLEFIELD_LEVELS[levelName];
    if (!capsList) {
      throw new Error('Неизвестный уровень поля боя: ' + levelName);
    }

    log('Начат расчёт команд для уровня: ' + levelName);
    log('Rarity Caps для линий защиты: ' + capsList.join(', '));

    // --- Шаг 1: Получение ростера ---
    var roster = fetchUserRoster(apiKey);

    // --- Шаг 2: Загрузка мета-статистики ---
    var metaStats = getMetaStats();

    // --- Шаг 3: Построение команд защиты ---
    var defTeams = buildDefenseTeams(roster, capsList, metaStats);

    // --- Шаг 4: Построение команд нападения ---
    var offTeams = buildOffenseTeams(roster, metaStats, capsList);

    // --- Шаг 5: Вывод результатов ---
    renderResults(defTeams, offTeams, capsList);

    log('Расчёт завершён успешно.');

  } catch (e) {
    log('ОШИБКА: ' + e.message);
    SpreadsheetApp.getUi().alert('Ошибка', e.message, SpreadsheetApp.getUi().ButtonSet.OK);
  }
}

// ============================================================================
// МОДУЛЬ: ПОЛУЧЕНИЕ РОСТЕРА
// ============================================================================

/**
 * Загружает ростер игрока через официальный API Tacticus.
 * Эндпоинт: GET https://api.tacticusgame.com/api/v1/player
 * Заголовок: x-api-key = apiKey
 *
 * Формат ответа API (согласно swagger-схеме):
 *   { player: { units: [{ name, rank (int), progressionIndex (int, устаревший), ... }] } }
 *
 * @param {string} apiKey — API-ключ пользователя
 * @return {Object[]} массив нормализованных объектов персонажей
 *   Каждый объект: { name: string, rarity: string, rank: number }
 */
function fetchUserRoster(apiKey) {
  var API_URL = 'https://api.tacticusgame.com/api/v1/player';

  // --- Проверка API-ключа ---
  if (!apiKey || apiKey.toString().trim() === '') {
    throw new Error('API-ключ не может быть пустым. Введите ключ в ячейку B2.');
  }

  log('Запрос к API...');

  try {
    var options = {
      method: 'get',
      headers: {
        'x-api-key': apiKey.toString().trim()
      },
      muteHttpExceptions: true
    };

    var response = UrlFetchApp.fetch(API_URL, options);
    var httpCode = response.getResponseCode();

    // --- Обработка HTTP-ошибок ---
    if (httpCode === 403) {
      throw new Error('Неверный API-ключ. Проверьте ключ в ячейке B2 и попробуйте снова.');
    }

    if (httpCode !== 200) {
      var errorBody = '';
      try {
        errorBody = response.getContentText();
      } catch (e) {
        errorBody = '(не удалось прочитать тело ответа)';
      }
      throw new Error('Ошибка API (код ' + httpCode + '): ' + errorBody);
    }

    // --- Парсинг JSON ---
    var data = JSON.parse(response.getContentText());

    // Извлекаем массив юнитов. Структура ответа: { player: { units: [...] } }
    var units = [];
    if (data.player && Array.isArray(data.player.units)) {
      units = data.player.units;
    } else if (Array.isArray(data.units)) {
      units = data.units;
    }

    if (!Array.isArray(units) || units.length === 0) {
      log('Внимание: в ответе API нет юнитов.');
      return [];
    }

    // --- Нормализация каждого юнита ---
    var roster = [];
    for (var i = 0; i < units.length; i++) {
      try {
        var unit = units[i];
        var normalized = {
          name: unit.name || unit.id || 'Неизвестный',
          rarity: normalizeRarity(unit),
          rank: normalizeRank(unit)
        };
        roster.push(normalized);
      } catch (e) {
        // Пропускаем юнитов, которых не удалось распознать
        log('Пропущен персонаж: ' + (unit.name || unit.id || 'неизвестный') + ' — ' + e.message);
      }
    }

    log('Получено ' + roster.length + ' персонажей');
    return roster;

  } catch (e) {
    // Если ошибка уже наша (с понятным сообщением) — пробрасываем как есть
    if (e.message.indexOf('Неверный API-ключ') === 0 ||
        e.message.indexOf('Ошибка API') === 0 ||
        e.message.indexOf('API-ключ не может быть пустым') === 0) {
      throw e;
    }
    // Иначе оборачиваем в человекочитаемое сообщение
    throw new Error('Ошибка при запросе к API Tacticus: ' + e.message);
  }
}

/**
 * Нормализует редкость персонажа из данных API.
 *
 * Для Guild Wars редкость определяется уровнем прокачки (rank),
 * а не progressionIndex (звёздами/вознесениями):
 *
 *   rank 1–3   → Common    (Iron I–III)
 *   rank 4–6   → Uncommon  (Bronze I–III)
 *   rank 7–9   → Rare      (Silver I–III)
 *   rank 10–12 → Epic      (Gold I–III)
 *   rank 13+   → Legendary (Diamond I+)
 *
 * Запасные способы (если rank отсутствует):
 *   1) progressionIndex (устаревший метод, звёзды/вознесения)
 *   2) rarity (строка), возможно с префиксом звёзд: "Epic", "3 Star Rare" и т.д.
 *
 * @param {Object} unit — объект юнита из API
 * @return {string} нормализованная редкость из RARITY_ORDER
 */
function normalizeRarity(unit) {
  // --- Основной способ: rank (целое число из API) ---
  // Редкость для Rarity Caps в Guild Wars определяется уровнем прокачки.
  if (typeof unit.rank === 'number') {
    var r = unit.rank;
    if (r >= 13) return 'Legendary';
    if (r >= 10) return 'Epic';
    if (r >= 7)  return 'Rare';
    if (r >= 4)  return 'Uncommon';
    return 'Common';
  }

  // --- Запасной способ 1: progressionIndex (звёзды/вознесения, устаревший) ---
  // Оставлен для обратной совместимости, если rank отсутствует в данных API.
  if (typeof unit.progressionIndex === 'number') {
    var idx = unit.progressionIndex;
    if (idx >= 12) return 'Legendary';
    if (idx >= 9)  return 'Epic';
    if (idx >= 6)  return 'Rare';
    if (idx >= 3)  return 'Uncommon';
    return 'Common';
  }

  // --- Запасной способ 2: rarity (строка) ---
  var rawRarity = (unit.rarity || '').toString().trim();

  if (!rawRarity) {
    throw new Error('Не удалось определить редкость (нет ни rank, ни progressionIndex, ни rarity)');
  }

  // Убираем префикс вида "3 Star ", "5Star " и т.п.
  var starRegex = /^(\d+\s*Star\s+)?(.+)$/i;
  var match = rawRarity.match(starRegex);
  var rarity = match ? match[2].trim() : rawRarity;

  // Приводим к формату: первая буква заглавная, остальные строчные
  rarity = rarity.charAt(0).toUpperCase() + rarity.slice(1).toLowerCase();

  // Ищем точное совпадение в RARITY_ORDER
  for (var i = 0; i < RARITY_ORDER.length; i++) {
    if (rarity === RARITY_ORDER[i]) {
      return RARITY_ORDER[i];
    }
  }

  // Ищем как подстроку (например, "Epic" внутри "EpicSomething")
  for (var j = 0; j < RARITY_ORDER.length; j++) {
    if (rarity.indexOf(RARITY_ORDER[j]) !== -1) {
      return RARITY_ORDER[j];
    }
  }

  throw new Error('Неизвестная редкость: «' + rawRarity + '»');
}

/**
 * Нормализует ранг (уровень прокачки) персонажа в числовой коэффициент.
 *
 * API возвращает ранг одним из двух способов:
 *   1) rank (целое число):
 *      0 = Stone, 1–3 = Iron, 4–6 = Bronze,
 *      7–9 = Silver, 10–12 = Gold, 13+ = Diamond
 *   2) rank (строка), например "Iron III", "Bronze I", "Gold II"
 *
 * @param {Object} unit — объект юнита из API
 * @return {number} числовой коэффициент из RANK_POWER
 */
function normalizeRank(unit) {
  var rawRank = unit.rank;

  // --- Способ 1: rank — целое число (формат API) ---
  if (typeof rawRank === 'number') {
    if (rawRank >= 13) return RANK_POWER['Diamond'];  // 5
    if (rawRank >= 10) return RANK_POWER['Gold'];     // 4
    if (rawRank >= 7)  return RANK_POWER['Silver'];   // 3
    if (rawRank >= 4)  return RANK_POWER['Bronze'];   // 2
    if (rawRank >= 1)  return RANK_POWER['Iron'];     // 1
    return RANK_POWER['Stone'];                       // 0
  }

  // --- Способ 2: rank — строка ---
  var rankStr = (rawRank || '').toString().trim();

  if (!rankStr) {
    log('Пустой ранг у персонажа, используется 0');
    return 0;
  }

  // Ищем название тира в строке (Iron, Bronze, Silver, Gold, Diamond, Stone)
  var tiers = Object.keys(RANK_POWER);
  for (var i = 0; i < tiers.length; i++) {
    if (rankStr.toLowerCase().indexOf(tiers[i].toLowerCase()) !== -1) {
      return RANK_POWER[tiers[i]];
    }
  }

  // Последняя попытка: извлечь число из строки
  var numMatch = rankStr.match(/(\d+)/);
  if (numMatch) {
    return parseInt(numMatch[1], 10);
  }

  log('Не удалось определить ранг для: «' + rankStr + '», используется 0');
  return 0;
}

// ============================================================================
// МОДУЛЬ: ЗАГРУЗКА МЕТА-СТАТИСТИК
// ============================================================================

/**
 * Загружает мета-статистику из листа «2026» активной таблицы.
 *
 * Алгоритм:
 *   1. Сканирует первые ~50 строк и ~70 колонок.
 *   2. Автоматически находит строку-заголовок с текстом "DEF Win Rate",
 *      "OFF Win Rate" или подобным.
 *   3. Находит колонку с именами персонажей, ориентируясь на известные
 *      имена из API (Tigurius, Bellator, Certus и др.).
 *   4. Если автопоиск не срабатывает — использует запасной вариант
 *      с фиксированными колонками (A=имя, E=DEF, I=OFF).
 *   5. Для каждого персонажа извлекает defWinRate и offWinRate
 *      (числа от 0 до 1).
 *
 * @return {Object} словарь: ключ — имя персонажа,
 *   значение — { defWinRate: number, offWinRate: number }
 */
function getMetaStats() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('2026');

  // --- Проверка существования листа ---
  if (!sheet) {
    throw new Error(
      'Лист «2026» с мета-статистикой не найден.\n\n' +
      'Создайте лист с именем «2026» и скопируйте в него данные из таблицы-источника:\n' +
      'https://docs.google.com/spreadsheets/d/19_Hg7asDOAxFiwIl7-nrFsNK_8j4fWz_CiNS56pZG_M/\n\n' +
      'Если вы используете свои данные — убедитесь, что структура колонок совпадает.'
    );
  }

  // --- Определяем границы данных для сканирования ---
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();

  if (lastRow < 2 || lastCol < 2) {
    throw new Error('Лист «2026» пуст или содержит недостаточно данных.');
  }

  // Ограничиваем область сканирования для производительности
  var scanRows = Math.min(lastRow, 50);
  var scanCols = Math.min(lastCol, 70);
  var data = sheet.getRange(1, 1, scanRows, scanCols).getValues();

  // --- Список известных имён персонажей для поиска колонки имён ---
  // Используются как «якоря»: если в колонке встречается хотя бы одно
  // из этих имён, считаем её колонкой с именами персонажей.
  var KNOWN_NAMES = [
    'Tigurius', 'Bellator', 'Certus', 'Varro', 'Haarken',
    'Maladus', 'Aleph', 'Archimatos', 'Angrax', 'Eldryon',
    'Vindicta', 'Calandis', 'Imospekh', 'Snappawrecka',
    'Snotflogga', 'Gulgortz', 'Aethana', 'Thutmose', 'Incisus',
    'Makhotep', 'Abraxas', 'Celestine', 'Kharn', 'Ragnar',
    'Rotbone', 'Neurothrope', 'Sho\'syl', 'Re\'vas', 'Isabella'
  ];

  // --- Автопоиск: ищем строку-заголовок и индексы колонок ---
  var headerRow = -1;   // 0-based индекс строки заголовка
  var nameCol = -1;     // 0-based индекс колонки с именами
  var defWinCol = -1;   // 0-based индекс колонки DEF Win Rate
  var offWinCol = -1;   // 0-based индекс колонки OFF Win Rate

  // Шаг 1: ищем заголовок по ключевым словам
  for (var r = 0; r < data.length; r++) {
    var row = data[r];
    for (var c = 0; c < row.length; c++) {
      var cellText = String(row[c] || '').trim();
      // Ищем "DEF Win Rate" (или вариации)
      if (cellText.indexOf('DEF Win Rate') !== -1 ||
          (cellText.indexOf('DEF') !== -1 && cellText.indexOf('Win') !== -1)) {
        headerRow = r;
        break;
      }
      // Альтернатива: "OFF Win Rate"
      if (cellText.indexOf('OFF Win Rate') !== -1 ||
          (cellText.indexOf('OFF') !== -1 && cellText.indexOf('Win') !== -1)) {
        headerRow = r;
        break;
      }
    }
    if (headerRow >= 0) break;
  }

  // Шаг 2: если заголовок найден — ищем точные колонки в нём
  if (headerRow >= 0) {
    var headerData = data[headerRow];
    for (var c2 = 0; c2 < headerData.length; c2++) {
      var hdr = String(headerData[c2] || '').trim();

      // DEF Win Rate
      if (defWinCol < 0 &&
          (hdr.indexOf('DEF Win Rate') !== -1 ||
           (hdr.indexOf('DEF') !== -1 && hdr.indexOf('Win') !== -1))) {
        defWinCol = c2;
      }

      // OFF Win Rate
      if (offWinCol < 0 &&
          (hdr.indexOf('OFF Win Rate') !== -1 ||
           (hdr.indexOf('OFF') !== -1 && hdr.indexOf('Win') !== -1))) {
        offWinCol = c2;
      }
    }

    // Ищем колонку с именами: проверяем каждую колонку на наличие
    // известных имён персонажей в строках данных
    for (var c3 = 0; c3 < headerData.length; c3++) {
      if (c3 === defWinCol || c3 === offWinCol) continue; // пропускаем известные
      for (var r3 = headerRow + 1; r3 < data.length; r3++) {
        var testVal = String(data[r3][c3] || '').trim();
        for (var kn = 0; kn < KNOWN_NAMES.length; kn++) {
          if (testVal.toLowerCase().indexOf(KNOWN_NAMES[kn].toLowerCase()) !== -1) {
            nameCol = c3;
            break;
          }
        }
        if (nameCol >= 0) break;
      }
      if (nameCol >= 0) break;
    }
  }

  // Шаг 3: если заголовок не найден — ищем колонку с именами по всем данным
  if (nameCol < 0) {
    for (var c4 = 0; c4 < scanCols; c4++) {
      for (var r4 = 0; r4 < data.length; r4++) {
        var tv = String(data[r4][c4] || '').trim();
        for (var kn2 = 0; kn2 < KNOWN_NAMES.length; kn2++) {
          if (tv.toLowerCase().indexOf(KNOWN_NAMES[kn2].toLowerCase()) !== -1) {
            nameCol = c4;
            break;
          }
        }
        if (nameCol >= 0) break;
      }
      if (nameCol >= 0) break;
    }
  }

  // Шаг 4: запасной вариант — фиксированные колонки
  // (соответствуют структуре эталонной таблицы)
  if (nameCol < 0 || defWinCol < 0 || offWinCol < 0) {
    log('Автопоиск колонок не дал полного результата. ' +
        'Используются фиксированные колонки: имя=колонка A, DEF=колонка E, OFF=колонка I.');
    if (nameCol < 0)  nameCol = 0;    // Колонка A
    if (defWinCol < 0) defWinCol = 4;  // Колонка E
    if (offWinCol < 0) offWinCol = 8;  // Колонка I
    if (headerRow < 0) headerRow = 0;  // Считаем первую строку заголовком
  }

  log('Мета-статистика: заголовок в строке ' + (headerRow + 1) +
      ', имя — колонка ' + (nameCol + 1) +
      ', DEF Win Rate — колонка ' + (defWinCol + 1) +
      ', OFF Win Rate — колонка ' + (offWinCol + 1));

  // --- Парсинг данных ---
  var metaStats = {};

  // Начинаем со строки после заголовка
  for (var r = headerRow + 1; r < data.length; r++) {
    var rowData = data[r];

    // Проверяем, что в строке достаточно колонок
    if (!rowData || rowData.length <= Math.max(nameCol, defWinCol, offWinCol)) {
      continue;
    }

    // Извлекаем и нормализуем имя
    var rawName = String(rowData[nameCol] || '').trim();
    if (!rawName) continue;

    var name = normalizeCharacterName(rawName);

    // Извлекаем DEF Win Rate
    var defWinRate = parseWinRateValue(rowData[defWinCol]);

    // Извлекаем OFF Win Rate
    var offWinRate = parseWinRateValue(rowData[offWinCol]);

    // Пропускаем записи, где оба показателя нулевые и имя не похоже на персонажа
    // (может быть пустая строка-разделитель или комментарий)
    if (defWinRate === 0 && offWinRate === 0 && name.length < 2) {
      continue;
    }

    metaStats[name] = {
      defWinRate: defWinRate,
      offWinRate: offWinRate
    };
  }

  var totalCount = Object.keys(metaStats).length;
  if (totalCount === 0) {
    log('ВНИМАНИЕ: не удалось извлечь ни одной записи из листа «2026». ' +
        'Проверьте структуру колонок и наличие данных.');
  } else {
    log('Загружена мета-статистика для ' + totalCount + ' персонажей.');
  }

  return metaStats;
}

/**
 * Нормализует имя персонажа из листа мета-статистики.
 *   - Убирает начальные и конечные пробелы
 *   - Убирает суффиксы в скобках, например " (только защита)"
 *   - Схлопывает множественные пробелы
 *
 * @param {string} rawName — сырое имя из ячейки
 * @return {string} нормализованное имя
 */
function normalizeCharacterName(rawName) {
  var name = rawName.trim();
  // Убираем содержимое в скобках (примечания)
  name = name.replace(/\s*\(.*?\)\s*/g, ' ').trim();
  // Схлопываем повторяющиеся пробелы
  name = name.replace(/\s+/g, ' ');
  return name;
}

/**
 * Извлекает числовое значение Win Rate из ячейки.
 * Поддерживает форматы:
 *   - "24.95%"  (строка с процентом)
 *   - 24.95     (число > 1 — считается процентами)
 *   - 0.2495    (число от 0 до 1 — как есть)
 *
 * @param {*} value — значение ячейки (строка или число)
 * @return {number} Win Rate в диапазоне 0..1
 */
function parseWinRateValue(value) {
  if (value === null || value === undefined || value === '') return 0;

  // Если это уже число
  if (typeof value === 'number') {
    if (isNaN(value)) return 0;
    // Значения > 1 интерпретируем как проценты (например, 24.95 → 0.2495)
    if (value > 1) return value / 100;
    return value;
  }

  // Строковое значение
  var str = String(value).trim();

  // Убираем знак процента
  str = str.replace('%', '').trim();

  // Пробуем распарсить число
  var num = parseFloat(str);
  if (isNaN(num)) return 0;

  // Если значение > 1 — это проценты (24.95), иначе — уже дробь (0.2495)
  if (num > 1) return num / 100;
  return num;
}

// ============================================================================
// МОДУЛЬ: ПОСТРОЕНИЕ КОМАНД ЗАЩИТЫ
// ============================================================================

/**
 * Строит 5 команд защиты (по 5 персонажей в каждой).
 * Использует жадный алгоритм: от старшего капа к младшему.
 * Если редкость персонажа выше капа линии — его эффективная сила
 * ограничивается максимальной силой для этого капа.
 * Отобранный персонаж исключается из пула.
 *
 * @param {Object[]} roster — ростер игрока
 * @param {string[]} capsList — массив из 5 rarity caps
 * @param {Object} metaStats — мета-статистика
 * @return {Object[][]} массив из 5 команд, каждая — массив из 5 персонажей
 */
function buildDefenseTeams(roster, capsList, metaStats) {
  // --------------------------------------------------------------------------
  // Вспомогательная таблица: преобразование ранга из шкалы RANK_POWER (0–5)
  // в сырой целочисленный ранг API (0–17+). Используем верхнюю границу
  // каждого тира для согласованности с RARITY_MAX_RANK:
  //   Stone(0)→0, Iron(1)→3, Bronze(2)→6, Silver(3)→9, Gold(4)→12, Diamond(5)→17
  // --------------------------------------------------------------------------
  var RANK_POWER_TO_RAW = [0, 3, 6, 9, 12, 17];

  // --- Шаг 1: Создание пула доступных персонажей ---
  var pool = [];
  for (var i = 0; i < roster.length; i++) {
    var unit = roster[i];
    var stats = metaStats[unit.name];

    // Если персонажа нет в мета-статистике — defWinRate = 0
    var defWinRate = (stats && typeof stats.defWinRate === 'number')
      ? stats.defWinRate
      : 0;

    pool.push({
      name: unit.name,
      rarity: unit.rarity,
      rank: unit.rank,          // значение по шкале RANK_POWER (0–5)
      defWinRate: defWinRate
    });
  }

  log('Построение команд защиты: в пуле ' + pool.length + ' персонажей');

  // --- Шаг 2: Жадный перебор капов от старшего к младшему ---
  var defenseTeams = [];

  for (var c = 0; c < capsList.length; c++) {
    var cap = capsList[c];
    var capIndex = RARITY_ORDER.indexOf(cap);

    if (capIndex === -1) {
      log('ВНИМАНИЕ: неизвестный кап «' + cap + '», пропускаем линию защиты #' + (c + 1));
      defenseTeams.push([]);
      continue;
    }

    // --- Шаг 2a: Фильтрация пула — eligible (не ниже капа) и reserve (ниже капа) ---
    // ПРИМЕЧАНИЕ: в RARITY_ORDER меньший индекс = более высокая редкость
    // (Legendary=0, Epic=1, Rare=2, Uncommon=3, Common=4).
    //   ri <= capIndex → персонаж НЕ НИЖЕ капа → eligible
    //   ri >  capIndex → персонаж НИЖЕ капа      → reserve (аварийное заполнение)
    var eligible = [];
    var reserve = [];
    for (var p = 0; p < pool.length; p++) {
      var unit = pool[p];
      var ri = RARITY_ORDER.indexOf(unit.rarity);

      if (ri === -1) {
        // Неизвестная редкость — в резерв (не можем определить, годится ли)
        unit.effectiveRank = 0;
        unit.defenseScore = 0;
        reserve.push(unit);
        log('Персонаж с неизвестной редкостью помещён в резерв защиты: ' + unit.name + ' (' + unit.rarity + ')');
        continue;
      }

      if (ri <= capIndex) {
        // Персонаж не ниже капа — eligible для отбора
        eligible.push(unit);
      } else {
        // Персонаж ниже капа — в резерв
        reserve.push(unit);
      }
    }

    log('Защита #' + (c + 1) + ' [кап: ' + cap + ']: eligible=' + eligible.length + ', reserve=' + reserve.length);

    // --- Шаг 2b: Расчёт effectiveRank и defenseScore для eligible ---
    for (var e = 0; e < eligible.length; e++) {
      var eu = eligible[e];
      var ri = RARITY_ORDER.indexOf(eu.rarity);

      var effectiveRankRaw;

      //   ri < capIndex  → персонаж СИЛЬНЕЕ капа → срезка до максимума капа
      //   ri == capIndex → персонаж РОВНО капу   → используем фактический ранг
      if (ri < capIndex) {
        effectiveRankRaw = RARITY_MAX_RANK[cap];
      } else {
        effectiveRankRaw = RANK_POWER_TO_RAW[eu.rank];
      }

      eu.effectiveRank = effectiveRankRaw;
      eu.defenseScore = effectiveRankRaw * eu.defWinRate;
    }

    // --- Шаг 2c: Сортировка eligible по убыванию defenseScore ---
    eligible.sort(function(a, b) {
      return b.defenseScore - a.defenseScore;
    });

    // --- Шаг 2d: Отбор топ-5 из eligible ---
    var team = [];
    var selectedNames = [];  // для удаления из пула после формирования команды

    var takeFromEligible = Math.min(5, eligible.length);
    for (var t = 0; t < takeFromEligible; t++) {
      var selected = eligible[t];
      selectedNames.push(selected.name);
      team.push({
        name: selected.name,
        rarity: selected.rarity,
        rank: selected.rank,
        defWinRate: selected.defWinRate,
        effectiveRank: selected.effectiveRank,
        defenseScore: selected.defenseScore
      });
    }

    // --- Шаг 2e: Если eligible < 5 — добираем из reserve ---
    if (team.length < 5 && reserve.length > 0) {
      var needed = 5 - team.length;
      var takeFromReserve = Math.min(needed, reserve.length);
      var reserveNames = [];
      for (var r = 0; r < takeFromReserve; r++) {
        var filler = reserve[r];
        selectedNames.push(filler.name);
        reserveNames.push(filler.name);
        team.push({
          name: filler.name,
          rarity: filler.rarity,
          rank: filler.rank,
          defWinRate: filler.defWinRate,
          effectiveRank: 0,
          defenseScore: 0
        });
      }
      log('Защита #' + (c + 1) + ': дополнена ' + takeFromReserve +
          ' персонажами из резерва: ' + reserveNames.join(', '));
    }

    // --- Шаг 2f: Если всё ещё < 5 — заполняем прочерками ---
    while (team.length < 5) {
      team.push({
        name: '—',
        rarity: '',
        rank: 0,
        defWinRate: 0,
        effectiveRank: 0,
        defenseScore: 0
      });
      log('Защита #' + (c + 1) + ': не хватило персонажей, добавлен прочерк (slot ' + team.length + ')');
    }

    // --- Шаг 2g: Удаление отобранных персонажей из пула (и eligible, и reserve) ---
    pool = pool.filter(function(u) {
      return selectedNames.indexOf(u.name) === -1;
    });

    // --- Логирование состава команды ---
    var totalScore = 0;
    var names = [];
    for (var tn = 0; tn < team.length; tn++) {
      totalScore += team[tn].defenseScore;
      names.push(team[tn].name + ' (ранг:' + team[tn].effectiveRank + ', score:' + team[tn].defenseScore.toFixed(2) + ')');
    }
    log('Защита #' + (c + 1) + ' [кап: ' + cap + ']: ' +
        names.join(' | ') +
        ' || Суммарный Defense Score: ' + totalScore.toFixed(2));

    defenseTeams.push(team);
  }

  return defenseTeams;
}

// ============================================================================
// МОДУЛЬ: ПОСТРОЕНИЕ КОМАНД НАПАДЕНИЯ
// ============================================================================

/**
 * Строит 10 команд нападения (по 5 персонажей в каждой).
 * Берёт топ-50 персонажей по Offense Score и нарезает на 10 команд.
 * Эффективный ранг каждого персонажа урезается по высшему капу поля боя
 * (та же логика Rarity Cap, что и в защите).
 *
 * @param {Object[]} roster — ростер игрока
 * @param {Object} metaStats — мета-статистика
 * @param {string[]} capsList — массив из 5 rarity caps (используется высший, capsList[0])
 * @return {Object[][]} массив из 10 команд, каждая — массив из 5 персонажей
 */
function buildOffenseTeams(roster, metaStats, capsList) {
  // Таблица для преобразования ранга из шкалы RANK_POWER (0–5) в сырой ранг API (0–17).
  // Используется та же таблица, что и в buildDefenseTeams, для согласованности:
  //   Stone(0)→0, Iron(1)→3, Bronze(2)→6, Silver(3)→9, Gold(4)→12, Diamond(5)→17
  var RANK_POWER_TO_RAW = [0, 3, 6, 9, 12, 17];

  // --- Определяем высший кап (первый в списке — самый сильный) ---
  var highestCap = (capsList && capsList.length > 0) ? capsList[0] : null;
  var highestCapIndex = highestCap ? RARITY_ORDER.indexOf(highestCap) : -1;

  if (highestCapIndex === -1) {
    log('ВНИМАНИЕ: не удалось определить высший кап для нападения, ранг не урезается.');
  } else {
    log('Нападение: высший кап = ' + highestCap + ' (индекс ' + highestCapIndex + '), макс. ранг = ' + RARITY_MAX_RANK[highestCap]);
  }

  // --- Шаг 1: Формирование eligible (не ниже капа) и reserve (ниже капа) ---
  // ПРИМЕЧАНИЕ: в RARITY_ORDER меньший индекс = более высокая редкость
  //   ri <= highestCapIndex → персонаж НЕ НИЖЕ капа → eligible
  //   ri >  highestCapIndex → персонаж НИЖЕ капа      → reserve
  var eligible = [];
  var reserve = [];
  for (var i = 0; i < roster.length; i++) {
    var unit = roster[i];
    var stats = metaStats[unit.name];

    // Если персонажа нет в мета-статистике — offWinRate = 0
    var offWinRate = (stats && typeof stats.offWinRate === 'number')
      ? stats.offWinRate
      : 0;

    // Преобразуем ранг из шкалы RANK_POWER (0–5) в сырой ранг API (0–17)
    var rawRank = (unit.rank >= 0 && unit.rank < RANK_POWER_TO_RAW.length)
      ? RANK_POWER_TO_RAW[unit.rank]
      : 0;

    // --- Расчёт effectiveRank с учётом высшего капа ---
    var rarityIndex = RARITY_ORDER.indexOf(unit.rarity);
    var effectiveRankRaw;

    if (rarityIndex === -1) {
      // Неизвестная редкость — используем сырой ранг без срезки
      effectiveRankRaw = rawRank;
      log('Персонаж с неизвестной редкостью в нападении: ' + unit.name + ' (' + unit.rarity + ')');
    } else if (highestCapIndex !== -1 && rarityIndex < highestCapIndex) {
      // Персонаж превышает высший кап — срезаем эффективный ранг до максимума капа
      effectiveRankRaw = RARITY_MAX_RANK[highestCap];
    } else {
      // Персонаж в пределах капа — используем фактический ранг (сырой)
      effectiveRankRaw = rawRank;
    }

    // --- Шаг 2: Расчёт offenseScore = effectiveRank * offWinRate ---
    var offenseScore = effectiveRankRaw * offWinRate;

    var unitObj = {
      name: unit.name,
      rarity: unit.rarity,
      rank: unit.rank,
      rawRank: rawRank,
      effectiveRank: effectiveRankRaw,
      offWinRate: offWinRate,
      offenseScore: offenseScore
    };

    // --- Фильтрация: персонажи не ниже капа — в eligible, ниже — в reserve ---
    // Персонажи с неизвестной редкостью (rarityIndex === -1) тоже идут в eligible,
    // так как мы не можем определить, ниже ли они капа.
    if (rarityIndex === -1 || highestCapIndex === -1 || rarityIndex <= highestCapIndex) {
      eligible.push(unitObj);
    } else {
      reserve.push(unitObj);
    }
  }

  log('Построение команд нападения: eligible=' + eligible.length + ', reserve=' + reserve.length);

  // --- Шаг 3: Сортировка eligible по убыванию offenseScore ---
  eligible.sort(function(a, b) {
    return b.offenseScore - a.offenseScore;
  });

  // --- Шаг 4: Берём топ-50 персонажей из eligible ---
  var topCount = Math.min(50, eligible.length);
  var topUnits = eligible.slice(0, topCount);
  // Резерв: оставшиеся eligible за пределами топ-50 + персонажи ниже капа
  var reserveUnits = eligible.slice(topCount).concat(reserve);

  log('Отобрано топ-' + topCount + ' персонажей для команд нападения' +
      (reserveUnits.length > 0 ? ' (резерв: ' + reserveUnits.length + ')' : ''));

  // --- Шаг 5: Нарезка по 5 персонажей в команду (ровно 10 команд) ---
  var offenseTeams = [];
  var TEAMS_COUNT = 10;
  var TEAM_SIZE = 5;

  for (var t = 0; t < TEAMS_COUNT; t++) {
    var start = t * TEAM_SIZE;
    var end = Math.min(start + TEAM_SIZE, topUnits.length);
    var team = topUnits.slice(start, end);

    // --- Шаг 5a: Если команда меньше 5 — дополняем из резерва ---
    if (team.length < TEAM_SIZE && reserveUnits.length > 0) {
      var needed = TEAM_SIZE - team.length;
      var fillCount = Math.min(needed, reserveUnits.length);
      var fillUnits = reserveUnits.splice(0, fillCount);
      log('Команда нападения #' + (t + 1) + ': дополнена ' + fillCount +
          ' персонажами из резерва (offWinRate ≈ 0): ' +
          fillUnits.map(function(u) { return u.name; }).join(', '));
      team = team.concat(fillUnits);
    }

    // --- Шаг 5b: Если всё ещё < 5 — заполняем прочерками ---
    while (team.length < TEAM_SIZE) {
      team.push({
        name: '—',
        rarity: '',
        rank: 0,
        rawRank: 0,
        effectiveRank: 0,
        offWinRate: 0,
        offenseScore: 0
      });
      log('Команда нападения #' + (t + 1) + ': не хватило персонажей, добавлен прочерк (slot ' + (team.length) + ')');
    }

    // --- Логирование: состав команды и суммарный Offense Score ---
    var totalScore = 0;
    var names = [];
    for (var tn = 0; tn < team.length; tn++) {
      totalScore += team[tn].offenseScore;
      names.push(team[tn].name +
          ' (эфф.ранг:' + team[tn].effectiveRank +
          ', score:' + team[tn].offenseScore.toFixed(2) + ')');
    }
    log('Нападение #' + (t + 1) + ': ' +
        names.join(' | ') +
        ' || Суммарный Offense Score: ' + totalScore.toFixed(2) +
        ' || Размер: ' + team.length + '/' + TEAM_SIZE);

    offenseTeams.push(team);
  }

  // --- Шаг 6: Возврат результата ---
  return offenseTeams;
}

// ============================================================================
// МОДУЛЬ: ВЫВОД РЕЗУЛЬТАТОВ
// ============================================================================

/**
 * Выводит рассчитанные команды защиты и нападения на лист «me»,
 * начиная с колонки E, строка 5.
 *
 * Структура вывода:
 *   — Блок защиты: заголовок, затем для каждой из 5 линий —
 *     подзаголовок с капом редкости + таблица 5×3 (Персонаж | Редкость | Ранг).
 *   — Две пустые строки.
 *   — Блок нападения: заголовок, затем для каждой из 10 команд —
 *     подзаголовок + таблица 5×3.
 *
 * @param {Object[][]} defTeams — 5 команд защиты
 * @param {Object[][]} offTeams — 10 команд нападения
 * @param {string[]} capsList — массив из 5 rarity caps для линий защиты
 */
function renderResults(defTeams, offTeams, capsList) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('me');
  if (!sheet) {
    throw new Error('Лист «me» не найден. Выполните «Настроить лист» из меню.');
  }

  // --- Цвета фона по редкости ---
  var RARITY_COLORS = {
    'Legendary': '#FFD700',
    'Epic':     '#9B59B6',
    'Rare':     '#3498DB',
    'Uncommon': '#2ECC71',
    'Common':   '#95A5A6'
  };

  // --- Очистка предыдущих результатов (колонки E–Z, строки 5–200) ---
  sheet.getRange('E5:Z200').clear();

  var currentRow = 5;

  // ========================================================================
  // БЛОК ЗАЩИТЫ
  // ========================================================================

  // Заголовок блока защиты
  var defBlockHeader = sheet.getRange(currentRow, 5, 1, 4);
  defBlockHeader.merge();
  defBlockHeader.setValue('🛡️ КОМАНДЫ ЗАЩИТЫ');
  defBlockHeader.setFontWeight('bold').setFontSize(14);
  currentRow++;

  // Заголовки колонок для блока защиты
  sheet.getRange(currentRow, 5).setValue('Персонаж');
  sheet.getRange(currentRow, 6).setValue('Редкость');
  sheet.getRange(currentRow, 7).setValue('Ранг');
  sheet.getRange(currentRow, 8).setValue('Score');
  sheet.getRange(currentRow, 5, 1, 4).setFontWeight('bold').setFontColor('#555555');
  currentRow++;

  for (var d = 0; d < defTeams.length; d++) {
    var team = defTeams[d];

    // Определяем кап для этой линии (если не передан — «Неизвестно»)
    var cap = (capsList && capsList[d]) ? capsList[d] : 'Неизвестно';
    var capColor = RARITY_COLORS[cap] || '#95A5A6';

    // Подзаголовок линии: «Линия N: Кап [RARITY]»
    var lineHeader = sheet.getRange(currentRow, 5, 1, 4);
    lineHeader.merge();
    lineHeader.setValue('Линия ' + (d + 1) + ': Кап ' + cap);
    lineHeader.setFontWeight('bold');
    lineHeader.setFontColor('#FFFFFF');
    lineHeader.setBackground(capColor);
    currentRow++;

    // Таблица 5×4: Персонаж | Редкость | Ранг | Score
    for (var t = 0; t < team.length; t++) {
      var character = team[t];
      var charRarityColor = RARITY_COLORS[character.rarity] || '#95A5A6';

      // Колонка E — имя персонажа
      sheet.getRange(currentRow, 5).setValue(character.name);

      // Колонка F — редкость (на цветном фоне)
      var rarityCell = sheet.getRange(currentRow, 6);
      rarityCell.setValue(character.rarity);
      rarityCell.setBackground(charRarityColor);
      rarityCell.setFontColor('#FFFFFF');

      // Колонка G — ранг (текстовое представление)
      sheet.getRange(currentRow, 7).setValue(rankToString(character.rank));

      // Колонка H — Defense Score (округлённый до 2 знаков)
      sheet.getRange(currentRow, 8).setValue(
        typeof character.defenseScore === 'number' ? character.defenseScore.toFixed(2) : '-'
      );

      // Границы ячеек строки
      sheet.getRange(currentRow, 5, 1, 4)
        .setBorder(true, true, true, true, true, true);

      currentRow++;
    }

    // Если команда меньше 5 (не хватило персонажей) — заполняем оставшиеся
    // строки прочерками с границами для сохранения структуры таблицы
    for (var fill = team.length; fill < 5; fill++) {
      sheet.getRange(currentRow, 5).setValue('—');
      sheet.getRange(currentRow, 5, 1, 4)
        .setBorder(true, true, true, true, true, true);
      currentRow++;
    }

    // Пустая строка-разделитель между командами защиты
    currentRow++;
  }

  // Две пустые строки между блоками защиты и нападения
  currentRow += 2;

  // ========================================================================
  // БЛОК НАПАДЕНИЯ
  // ========================================================================

  // Заголовок блока нападения
  var offBlockHeader = sheet.getRange(currentRow, 5, 1, 4);
  offBlockHeader.merge();
  offBlockHeader.setValue('⚔️ КОМАНДЫ НАПАДЕНИЯ');
  offBlockHeader.setFontWeight('bold').setFontSize(14);
  currentRow++;

  // Заголовки колонок для блока нападения
  sheet.getRange(currentRow, 5).setValue('Персонаж');
  sheet.getRange(currentRow, 6).setValue('Редкость');
  sheet.getRange(currentRow, 7).setValue('Ранг');
  sheet.getRange(currentRow, 8).setValue('Score');
  sheet.getRange(currentRow, 5, 1, 4).setFontWeight('bold').setFontColor('#555555');
  currentRow++;

  for (var o = 0; o < offTeams.length; o++) {
    var offTeam = offTeams[o];

    // Подзаголовок команды: «Команда N» (тёмно-серый фон)
    var offTeamHeader = sheet.getRange(currentRow, 5, 1, 4);
    offTeamHeader.merge();
    offTeamHeader.setValue('Команда ' + (o + 1));
    offTeamHeader.setFontWeight('bold');
    offTeamHeader.setFontColor('#FFFFFF');
    offTeamHeader.setBackground('#555555');
    currentRow++;

    // Таблица 5×4: Персонаж | Редкость | Ранг | Score
    for (var ot = 0; ot < offTeam.length; ot++) {
      var offCharacter = offTeam[ot];
      var offRarityColor = RARITY_COLORS[offCharacter.rarity] || '#95A5A6';

      // Колонка E — имя
      sheet.getRange(currentRow, 5).setValue(offCharacter.name);

      // Колонка F — редкость (на цветном фоне)
      var offRarityCell = sheet.getRange(currentRow, 6);
      offRarityCell.setValue(offCharacter.rarity);
      offRarityCell.setBackground(offRarityColor);
      offRarityCell.setFontColor('#FFFFFF');

      // Колонка G — ранг
      sheet.getRange(currentRow, 7).setValue(rankToString(offCharacter.rank));

      // Колонка H — Offense Score (округлённый до 2 знаков)
      sheet.getRange(currentRow, 8).setValue(
        typeof offCharacter.offenseScore === 'number' ? offCharacter.offenseScore.toFixed(2) : '-'
      );

      // Границы ячеек строки
      sheet.getRange(currentRow, 5, 1, 4)
        .setBorder(true, true, true, true, true, true);

      currentRow++;
    }

    // Заполнение пустых строк прочерками, если команда меньше 5 персонажей
    for (var oFill = offTeam.length; oFill < 5; oFill++) {
      sheet.getRange(currentRow, 5).setValue('—');
      sheet.getRange(currentRow, 5, 1, 4)
        .setBorder(true, true, true, true, true, true);
      currentRow++;
    }

    // Пустая строка-разделитель между командами нападения
    currentRow++;
  }

  // --- Автоподгонка ширины колонок E, F, G, H ---
  sheet.autoResizeColumns(5, 4);

  log('Результаты выведены на лист «me».');
}

/**
 * Преобразует числовой ранг (по шкале RANK_POWER: 0–5)
 * в текстовое представление для вывода на лист.
 *
 * @param {number} rankNum — ранг 0..5
 * @return {string} текстовое имя ранга (Stone, Iron, Bronze, Silver, Gold, Diamond)
 */
function rankToString(rankNum) {
  var RANK_NAMES = ['Stone', 'Iron', 'Bronze', 'Silver', 'Gold', 'Diamond'];
  if (typeof rankNum === 'number' && rankNum >= 0 && rankNum < RANK_NAMES.length) {
    return RANK_NAMES[rankNum];
  }
  return 'Неизвестно';
}

// ============================================================================
// СИСТЕМА ЛОГИРОВАНИЯ
// ============================================================================

/**
 * Записывает сообщение в стандартный Logger (Logger.log)
 * и добавляет строку на скрытый лист «_log».
 *
 * Лист «_log» создаётся автоматически при первом вызове,
 * после чего скрывается от пользователя.
 *
 * @param {string} message — текст сообщения
 */
function log(message) {
  // Стандартное логирование GAS
  Logger.log(message);

  var ss = SpreadsheetApp.getActiveSpreadsheet();

  // Получаем или создаём скрытый лист «_log»
  var logSheet = ss.getSheetByName('_log');
  if (!logSheet) {
    logSheet = ss.insertSheet('_log');
    // Заголовки колонок
    logSheet.getRange('A1').setValue('Дата/время');
    logSheet.getRange('B1').setValue('Сообщение');
    logSheet.getRange('A1:B1').setFontWeight('bold');
    // Скрываем лист
    logSheet.hideSheet();
  }

  // Добавляем запись
  var lastRow = logSheet.getLastRow() + 1;
  logSheet.getRange(lastRow, 1).setValue(new Date());
  logSheet.getRange(lastRow, 2).setValue(message);
}

// ============================================================================
// ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ
// ============================================================================

/**
 * Сравнивает две редкости. Возвращает:
 *   -1 если rarityA выше (реже) чем rarityB
 *    0 если равны
 *    1 если rarityA ниже (чаще) чем rarityB
 *
 * @param {string} rarityA
 * @param {string} rarityB
 * @return {number}
 */
function compareRarity(rarityA, rarityB) {
  var idxA = RARITY_ORDER.indexOf(rarityA);
  var idxB = RARITY_ORDER.indexOf(rarityB);
  if (idxA === -1 || idxB === -1) {
    throw new Error('Неизвестная редкость: ' + rarityA + ' или ' + rarityB);
  }
  if (idxA < idxB) return -1;   // A выше
  if (idxA > idxB) return 1;    // A ниже
  return 0;                     // равны
}
