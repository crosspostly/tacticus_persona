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
 * FIX 1: Пороги сырого ранга из API (RAW_RANK_THRESHOLDS).
 * Используются для маппинга rank → rarity и проверки Epic-слотов.
 *
 *   Stone   = 0
 *   Iron    = 1–3
 *   Bronze  = 4–6
 *   Silver  = 7–9
 *   Gold    = 10–12   ← Gold 1 = 10
 *   Diamond = 13–17
 */
var RAW_RANK_THRESHOLDS = {
  STONE:   0,
  IRON:    1,
  BRONZE:  4,
  SILVER:  7,
  GOLD_1:  10,
  GOLD_2:  11,
  GOLD_3:  12,
  DIAMOND: 13
};

/**
 * Порядок редкостей от высшей к низшей (для сравнения и отображения).
 * Индекс 0 = высшая (Mythic), индекс выше = низшая.
 *
 * FIX 1: добавлен Mythic (Diamond-ранг, rawRank ≥ 13).
 * Legendary теперь соответствует Gold (rawRank 10–12).
 * Epic — Silver (rawRank 7–9).
 */
var RARITY_ORDER = ['Mythic', 'Legendary', 'Epic', 'Rare', 'Uncommon', 'Common'];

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
 * FIX 1: обновлены значения под новую схему редкостей:
 *   Common:     0  (Stone)
 *   Uncommon:   3  (Iron III)
 *   Rare:       6  (Bronze III)
 *   Epic:       9  (Silver III)
 *   Legendary: 12  (Gold III)
 *   Mythic:    17  (Diamond III и выше)
 */
var RARITY_MAX_RANK = {
  'Common':     0,
  'Uncommon':   3,
  'Rare':       6,
  'Epic':       9,
  'Legendary': 12,
  'Mythic':    17
};

/**
 * FIX 1/2: Маппинг названия капа (как в BATTLEFIELD_LEVELS) → maxRawRank.
 * Капы сохраняют прежние границы сырого ранга независимо от новой схемы редкостей:
 *   Epic      → maxRawRank = 12 (Gold III)
 *   Rare      → maxRawRank =  9 (Silver III)
 *   Uncommon  → maxRawRank =  6 (Bronze III)
 *   Common    → maxRawRank =  3 (Iron III)
 */
var CAP_MAX_RANK = {
  'Epic':     12,
  'Rare':      9,
  'Uncommon':  6,
  'Common':    3
};

/**
 * FIX 1: RANK_POWER → минимальный сырой ранг.
 * Используется для сравнения с rawRank из API.
 * Индекс = RANK_POWER (0=Stone, 1=Iron, 2=Bronze, 3=Silver, 4=Gold, 5=Diamond).
 */
var RANK_POWER_TO_RAW_MIN = [0, 1, 4, 7, 10, 13];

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

    // --- Шаг 3: Построение команд защиты (FIX 2: Epic-слоты Gold1+) ---
    var defResult = buildDefenseTeams(roster, capsList, metaStats);
    var defTeams = defResult.defenseTeams;
    var defUsedNames = defResult.usedNames;

    // --- Шаг 4: Построение команд нападения (FIX 3/4/6: наихудший кап, исключение защиты, сортировка резерва) ---
    var offTeams = buildOffenseTeams(roster, metaStats, capsList, defUsedNames);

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
        // FIX 1: нормализуем ранг один раз, затем передаём в normalizeRarity
        var rankPower = normalizeRank(unit);
        // Сохраняем сырой ранг из API для алгоритмов защиты/нападения (FIX 1/2/3)
        var rawRank = (typeof unit.rank === 'number') ? unit.rank : RANK_POWER_TO_RAW_MIN[rankPower];
        var normalized = {
          name: unit.name || unit.id || 'Неизвестный',
          rawRank: rawRank,
          rank: rankPower,
          rarity: normalizeRarity(rankPower)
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
 * FIX 1 — Нормализует редкость персонажа по RANK_POWER (уже нормализованному рангу).
 * Принимает rankPower (0–5), а НЕ сырой rank из API.
 * Устранена рассинхронизация: единственный источник истины — normalizeRank.
 *
 * Маппинг RANK_POWER → редкость (по порогам RAW_RANK_THRESHOLDS):
 *   5 (Diamond) → Mythic     (сырой ранг ≥ 13)
 *   4 (Gold)    → Legendary  (сырой ранг 10–12)
 *   3 (Silver)  → Epic       (сырой ранг 7–9)
 *   2 (Bronze)  → Rare       (сырой ранг 4–6)
 *   1 (Iron)    → Uncommon   (сырой ранг 1–3)
 *   0 (Stone)   → Common     (сырой ранг 0)
 *
 * @param {number} rankPower — значение из RANK_POWER (0–5)
 * @return {string} нормализованная редкость из RARITY_ORDER
 */
function normalizeRarity(rankPower) {
  // FIX 1: switch по RANK_POWER вместо дублирования порогов из normalizeRank
  switch (rankPower) {
    case RANK_POWER['Diamond']: return 'Mythic';    // 5
    case RANK_POWER['Gold']:    return 'Legendary'; // 4
    case RANK_POWER['Silver']:  return 'Epic';      // 3
    case RANK_POWER['Bronze']:  return 'Rare';      // 2
    case RANK_POWER['Iron']:    return 'Uncommon';  // 1
    default:                    return 'Common';    // 0 (Stone)
  }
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
 * FIX 2 — Строит 5 команд защиты (по 5 персонажей в каждой).
 * Использует жадный алгоритм: от старшего капа к младшему.
 *
 * Ключевое правило Epic-слота (FIX 2):
 *   "Epic slot" означает, что персонаж должен быть прокачан до Gold 1
 *   (rawRank >= 10). Персонажи уровня Silver (rawRank 7–9) в Epic-слот
 *   НЕ попадают, даже если их редкость «Epic» по новой номенклатуре.
 *
 * Отобранный персонаж исключается из пула. Возвращает также список
 * использованных имён для исключения из нападения (FIX 4).
 *
 * @param {Object[]} roster — ростер игрока
 * @param {string[]} capsList — массив из 5 rarity caps (строки)
 * @param {Object} metaStats — мета-статистика
 * @return {Object} { defenseTeams, usedNames }
 */
function buildDefenseTeams(roster, capsList, metaStats) {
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
      rawRank: unit.rawRank,    // FIX 2: сырой ранг из API
      defWinRate: defWinRate
    });
  }

  log('Построение команд защиты: в пуле ' + pool.length + ' персонажей');

  // --- Шаг 2: Жадный перебор капов от старшего к младшему ---
  var defenseTeams = [];
  var usedNames = [];  // FIX 4: отслеживаем использованные имена

  for (var c = 0; c < capsList.length; c++) {
    var cap = capsList[c];
    var maxRawRank = CAP_MAX_RANK[cap];

    if (maxRawRank === undefined) {
      log('ВНИМАНИЕ: неизвестный кап «' + cap + '», пропускаем линию защиты #' + (c + 1));
      defenseTeams.push([]);
      continue;
    }

    // FIX 2: для Epic-слотов дополнительно проверяем rawRank >= GOLD_1 (10)
    var isEpicSlot = (cap === 'Epic');
    var minRawRankForSlot = isEpicSlot ? RAW_RANK_THRESHOLDS.GOLD_1 : 0;

    // --- Шаг 2a: Фильтрация пула — eligible и reserve ---
    // eligible: персонажи, подходящие под кап (rawRank <= maxRawRank И для Epic >= GOLD_1)
    // reserve:  персонажи, не подходящие под кап (для аварийного заполнения)
    var eligible = [];
    var reserve = [];
    for (var p = 0; p < pool.length; p++) {
      var poolUnit = pool[p];
      var rawRank = poolUnit.rawRank;

      if (rawRank > maxRawRank) {
        // Выше капа — в резерв
        poolUnit.effectiveRank = 0;
        poolUnit.defenseScore = 0;
        reserve.push(poolUnit);
      } else if (rawRank < minRawRankForSlot) {
        // FIX 2: ниже Gold 1 для Epic-слота — в резерв
        poolUnit.effectiveRank = 0;
        poolUnit.defenseScore = 0;
        reserve.push(poolUnit);
      } else {
        // Подходит под кап — eligible
        eligible.push(poolUnit);
      }
    }

    log('Защита #' + (c + 1) + ' [кап: ' + cap + ', maxRawRank=' + maxRawRank +
        (isEpicSlot ? ', minGold1' : '') + ']: eligible=' + eligible.length +
        ', reserve=' + reserve.length);

    // --- Шаг 2b: Расчёт effectiveRank и defenseScore для eligible ---
    for (var e = 0; e < eligible.length; e++) {
      var eu = eligible[e];
      // effectiveRank срезается до maxRawRank (cap), если персонаж сильнее
      var effectiveRankRaw = Math.min(eu.rawRank, maxRawRank);
      eu.effectiveRank = effectiveRankRaw;
      eu.defenseScore = effectiveRankRaw * eu.defWinRate;
    }

    // --- Шаг 2c: Сортировка eligible по убыванию defenseScore ---
    eligible.sort(function(a, b) {
      return b.defenseScore - a.defenseScore;
    });

    // --- Шаг 2d: Отбор топ-5 из eligible ---
    var team = [];
    var selectedNames = [];

    var takeFromEligible = Math.min(5, eligible.length);
    for (var t = 0; t < takeFromEligible; t++) {
      var selected = eligible[t];
      selectedNames.push(selected.name);
      team.push({
        name: selected.name,
        rarity: selected.rarity,
        rank: selected.rank,
        rawRank: selected.rawRank,
        defWinRate: selected.defWinRate,
        effectiveRank: selected.effectiveRank,
        defenseScore: selected.defenseScore
      });
    }

    // --- Шаг 2e: Если eligible < 5 — добираем из reserve (сортируем по rawRank) ---
    if (team.length < 5 && reserve.length > 0) {
      // Сортируем резерв по убыванию rawRank (лучшие — вперёд)
      reserve.sort(function(a, b) {
        return b.rawRank - a.rawRank;
      });
      var needed = 5 - team.length;
      var takeFromReserve = Math.min(needed, reserve.length);
      var reserveNames = [];
      for (var rf = 0; rf < takeFromReserve; rf++) {
        var filler = reserve[rf];
        selectedNames.push(filler.name);
        reserveNames.push(filler.name);
        team.push({
          name: filler.name,
          rarity: filler.rarity,
          rank: filler.rank,
          rawRank: filler.rawRank,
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
        rawRank: 0,
        defWinRate: 0,
        effectiveRank: 0,
        defenseScore: 0
      });
      log('Защита #' + (c + 1) + ': не хватило персонажей, добавлен прочерк (slot ' + team.length + ')');
    }

    // --- Шаг 2g: Удаление отобранных персонажей из пула ---
    var newPool = [];
    for (var pi = 0; pi < pool.length; pi++) {
      if (selectedNames.indexOf(pool[pi].name) === -1) {
        newPool.push(pool[pi]);
      }
    }
    pool = newPool;

    // --- Шаг 2h: Добавляем имена в глобальный список использованных (FIX 4) ---
    for (var sni = 0; sni < selectedNames.length; sni++) {
      usedNames.push(selectedNames[sni]);
    }

    // --- Логирование состава команды ---
    var totalScore = 0;
    var names = [];
    for (var tn = 0; tn < team.length; tn++) {
      totalScore += team[tn].defenseScore;
      names.push(team[tn].name + ' (эфф.ранг:' + team[tn].effectiveRank +
          ', score:' + team[tn].defenseScore.toFixed(2) + ')');
    }
    log('Защита #' + (c + 1) + ' [кап: ' + cap + ']: ' +
        names.join(' | ') +
        ' || Суммарный Defense Score: ' + totalScore.toFixed(2));

    defenseTeams.push(team);
  }

  log('Защита: использовано ' + usedNames.length + ' уникальных персонажей');

  // FIX 4: возвращаем и команды, и список имён для исключения из нападения
  return {
    defenseTeams: defenseTeams,
    usedNames: usedNames
  };
}

// ============================================================================
// МОДУЛЬ: ПОСТРОЕНИЕ КОМАНД НАПАДЕНИЯ
// ============================================================================

/**
 * FIX 3/4/6 — Строит 10 команд нападения (по 5 персонажей в каждой).
 *
 * FIX 3: Используем НАИХУДШИЙ (минимальный) кап для offence.
 *   Атакующий может войти на ЛЮБУЮ линию, поэтому ограничиваем по самой
 *   слабой (минимальный maxRawRank среди всех капов).
 *
 * FIX 4: Персонажи из защиты ИСКЛЮЧАЮТСЯ из нападения.
 *
 * FIX 6: Резерв сортируется по offenseScore перед добавлением в команды.
 *
 * @param {Object[]} roster — ростер игрока
 * @param {Object} metaStats — мета-статистика
 * @param {string[]} capsList — массив из 5 rarity caps
 * @param {string[]} defUsedNames — имена персонажей, уже использованных в защите (FIX 4)
 * @return {Object[][]} массив из 10 команд, каждая — массив из 5 персонажей
 */
function buildOffenseTeams(roster, metaStats, capsList, defUsedNames) {
  // FIX 3: находим наихудший (минимальный) кап среди всех линий
  // Атакующий должен подходить под САМУЮ СЛАБУЮ линию.
  var worstMaxRawRank = Infinity;
  for (var ci = 0; ci < capsList.length; ci++) {
    var capRank = CAP_MAX_RANK[capsList[ci]];
    if (capRank !== undefined && capRank < worstMaxRawRank) {
      worstMaxRawRank = capRank;
    }
  }

  if (worstMaxRawRank === Infinity) {
    log('ВНИМАНИЕ: не удалось определить наихудший кап для нападения, ранг не урезается.');
    worstMaxRawRank = 17; // без ограничений
  } else {
    log('Нападение: наихудший кап = ' + worstMaxRawRank + ' (rawRank)');
  }

  // FIX 4: исключаем персонажей из защиты
  var available = [];
  for (var i = 0; i < roster.length; i++) {
    var unit = roster[i];
    if (defUsedNames.indexOf(unit.name) === -1) {
      available.push(unit);
    }
  }

  log('Построение команд нападения: доступно ' + available.length +
      ' персонажей (исключено ' + (roster.length - available.length) + ' из защиты)');

  // --- Шаг 1: Формирование eligible и reserve по наихудшему капу ---
  var eligible = [];
  var reserve = [];
  for (var j = 0; j < available.length; j++) {
    var avUnit = available[j];
    var stats = metaStats[avUnit.name];

    // Если персонажа нет в мета-статистике — offWinRate = 0
    var offWinRate = (stats && typeof stats.offWinRate === 'number')
      ? stats.offWinRate
      : 0;

    // Используем сырой ранг из ростера напрямую (FIX 1)
    var rawRank = avUnit.rawRank;

    // effectiveRank срезается по наихудшему капу (Math.min)
    var effectiveRankRaw = Math.min(rawRank, worstMaxRawRank);

    // Расчёт offenseScore = effectiveRank × offWinRate
    var offenseScore = effectiveRankRaw * offWinRate;

    var unitObj = {
      name: avUnit.name,
      rarity: avUnit.rarity,
      rank: avUnit.rank,
      rawRank: rawRank,
      effectiveRank: effectiveRankRaw,
      offWinRate: offWinRate,
      offenseScore: offenseScore
    };

    // Персонажи в рамках наихудшего капа → eligible
    // Персонажи выше капа → reserve (FIX 6: позже отсортируем)
    if (rawRank <= worstMaxRawRank) {
      eligible.push(unitObj);
    } else {
      reserve.push(unitObj);
    }
  }

  log('Нападение: eligible=' + eligible.length + ', reserve=' + reserve.length);

  // --- Шаг 2: Сортировка eligible по убыванию offenseScore ---
  eligible.sort(function(a, b) {
    return b.offenseScore - a.offenseScore;
  });

  // --- Шаг 3: Берём топ-50 персонажей из eligible ---
  var topCount = Math.min(50, eligible.length);
  var topUnits = eligible.slice(0, topCount);
  // Резерв: оставшиеся eligible за пределами топ-50 + персонажи выше капа
  var reserveUnits = eligible.slice(topCount).concat(reserve);

  // FIX 6: сортируем резерв по убыванию offenseScore перед добавлением
  reserveUnits.sort(function(a, b) {
    return b.offenseScore - a.offenseScore;
  });

  log('Отобрано топ-' + topCount + ' персонажей для команд нападения' +
      (reserveUnits.length > 0 ? ' (резерв: ' + reserveUnits.length + ', отсортирован)' : ''));

  // --- Шаг 4: Нарезка по 5 персонажей в команду (ровно 10 команд) ---
  var offenseTeams = [];
  var TEAMS_COUNT = 10;
  var TEAM_SIZE = 5;

  for (var t = 0; t < TEAMS_COUNT; t++) {
    var start = t * TEAM_SIZE;
    var end = Math.min(start + TEAM_SIZE, topUnits.length);
    var team = topUnits.slice(start, end);

    // --- Шаг 4a: Если команда меньше 5 — дополняем из резерва (FIX 6: уже отсортирован) ---
    if (team.length < TEAM_SIZE && reserveUnits.length > 0) {
      var needed = TEAM_SIZE - team.length;
      var fillCount = Math.min(needed, reserveUnits.length);
      var fillUnits = reserveUnits.splice(0, fillCount);
      var fillNames = [];
      for (var fi = 0; fi < fillUnits.length; fi++) {
        fillNames.push(fillUnits[fi].name);
      }
      log('Команда нападения #' + (t + 1) + ': дополнена ' + fillCount +
          ' персонажами из резерва: ' + fillNames.join(', '));
      team = team.concat(fillUnits);
    }

    // --- Шаг 4b: Если всё ещё < 5 — заполняем прочерками ---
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

  // --- Шаг 5: Возврат результата ---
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
