/**
 * tacticus_fix.js
 * =============================================================
 * Исправленные функции для tacticus_persona / index.html
 * 
 * ИСПРАВЛЕНИЯ:
 * 1. normalizeRarity()     — использует RANK_POWER (0-5), не сырой rank
 * 2. normalizeRank()       — единая точка истины для шкалы рангов
 * 3. buildDefenseTeams()   — Epic-слот: только Gold1+ (rawRank >= 10)
 * 4. buildOffenseTeams()   — исключает защитников; наихудший кап; сортировка резерва
 * 5. getMetaStats()        — надёжный поиск заголовка с ранним выходом из обоих циклов
 * =============================================================
 */

// ─────────────────────────────────────────────────────────────
// КОНСТАНТЫ
// ─────────────────────────────────────────────────────────────

/**
 * Сырые диапазоны ранга из API (0–17):
 *   Stone   = 0
 *   Iron    = 1–3
 *   Bronze  = 4–6
 *   Silver  = 7–9
 *   Gold    = 10–12   ← Gold 1 = 10
 *   Diamond = 13–17
 */
const RAW_RANK_THRESHOLDS = {
  STONE:   0,
  IRON:    1,
  BRONZE:  4,
  SILVER:  7,
  GOLD_1:  10,  // ← минимум для Epic-слота
  GOLD_2:  11,
  GOLD_3:  12,
  DIAMOND: 13
};

/**
 * RANK_POWER — нормализованная шкала (0–5):
 *   0 = Stone, 1 = Iron, 2 = Bronze, 3 = Silver, 4 = Gold, 5 = Diamond
 */
const RANK_POWER = { STONE: 0, IRON: 1, BRONZE: 2, SILVER: 3, GOLD: 4, DIAMOND: 5 };

/**
 * Конвертация RANK_POWER → нижняя граница сырого ранга.
 * Используется ТОЛЬКО для сравнения с rawRank из API.
 */
const RANK_POWER_TO_RAW_MIN = [0, 1, 4, 7, 10, 13]; // индекс = RANK_POWER

// ─────────────────────────────────────────────────────────────
// FIX 1 & 2: normalizeRank / normalizeRarity
// ─────────────────────────────────────────────────────────────

/**
 * FIX 2 — единственный источник нормализации ранга.
 * Принимает СЫРОЙ ранг из API (0–17), возвращает RANK_POWER (0–5).
 */
function normalizeRank(rawRank) {
  const r = parseInt(rawRank, 10) || 0;
  if (r >= 13) return RANK_POWER.DIAMOND;
  if (r >= 10) return RANK_POWER.GOLD;
  if (r >= 7)  return RANK_POWER.SILVER;
  if (r >= 4)  return RANK_POWER.BRONZE;
  if (r >= 1)  return RANK_POWER.IRON;
  return RANK_POWER.STONE;
}

/**
 * FIX 1 — normalizeRarity теперь принимает RANK_POWER (уже нормализованный),
 * а НЕ сырой rank из API. Устранена рассинхронизация.
 *
 * @param {number} rankPower — значение из RANK_POWER (0–5)
 * @returns {string} — название редкости
 */
function normalizeRarity(rankPower) {
  switch (rankPower) {
    case RANK_POWER.DIAMOND: return 'Mythic';
    case RANK_POWER.GOLD:    return 'Legendary';
    case RANK_POWER.SILVER:  return 'Epic';
    case RANK_POWER.BRONZE:  return 'Rare';
    case RANK_POWER.IRON:    return 'Uncommon';
    default:                 return 'Common';
  }
}

// ─────────────────────────────────────────────────────────────
// FIX 3 & 4: buildDefenseTeams — Epic-слот строго Gold 1+
// ─────────────────────────────────────────────────────────────

/**
 * FIX 3: В Epic-слотах разрешены только юниты с rawRank >= GOLD_1 (10).
 * Персонажи уровня Epic (Silver по RANK_POWER = 7–9 rawRank) сюда НЕ попадают.
 *
 * Ключевое правило:
 *   "Epic slot" в игре означает РАНГ СЛОТА, а не редкость персонажа.
 *   Чтобы встать в Epic-слот, персонаж должен быть прокачан до Gold 1 (rawRank >= 10).
 *
 * @param {Array} roster — массив юнитов, каждый содержит { rawRank, ... }
 * @param {Array} caps   — массив объектов { slotLabel, maxRawRank }
 * @returns {Object}     — { defenseTeams, usedIds }
 */
function buildDefenseTeams(roster, caps) {
  const usedIds = new Set();
  const defenseTeams = [];

  caps.forEach(cap => {
    const slotLabel = cap.slotLabel;
    const maxRawRank = cap.maxRawRank;

    // FIX 3: для Epic-слотов дополнительно проверяем rawRank >= GOLD_1
    const isEpicSlot = slotLabel && slotLabel.toLowerCase().includes('epic');
    const minRawRankForSlot = isEpicSlot ? RAW_RANK_THRESHOLDS.GOLD_1 : 0;

    const eligible = roster.filter(unit => {
      if (usedIds.has(unit.id)) return false;
      const rawRank = unit.rawRank; // ВАЖНО: используем сырой ранг из API, не RANK_POWER
      if (rawRank > maxRawRank) return false;       // выше капа — не подходит
      if (rawRank < minRawRankForSlot) return false; // FIX 3: ниже Gold 1 — не в Epic
      return true;
    });

    // Сортируем по убыванию rawRank (лучшие — первые)
    eligible.sort((a, b) => b.rawRank - a.rawRank);

    const team = eligible.slice(0, 5); // 5 персонажей в команде
    team.forEach(u => usedIds.add(u.id));

    defenseTeams.push({ slotLabel, cap: maxRawRank, team });
  });

  return { defenseTeams, usedIds };
}

// ─────────────────────────────────────────────────────────────
// FIX 4, FIX 3 (офенс), FIX 6: buildOffenseTeams
// ─────────────────────────────────────────────────────────────

/**
 * FIX 4: Персонажи из защиты исключаются из нападения (передаём usedByDefense).
 * FIX 3 (офенс): Используем наихудший кап (Math.min), а не наилучший.
 * FIX 6: Резерв сортируется по offenseScore перед добавлением в команды.
 *
 * @param {Array}  roster         — полный ростер
 * @param {Set}    usedByDefense  — ID персонажей, уже распределённых в защиту
 * @param {Array}  capsList       — [{maxRawRank, slotLabel}, ...] — капы линий
 * @param {number} teamSize       — размер атакующей команды (обычно 5)
 * @returns {Array}               — массив атакующих команд
 */
function buildOffenseTeams(roster, usedByDefense, capsList, teamSize = 5) {
  // FIX 4: исключаем персонажей из защиты
  const available = roster.filter(u => !usedByDefense.has(u.id));

  // FIX 3 (офенс): берём наихудший (минимальный) кап, чтобы атакующий
  // мог войти на ЛЮБУЮ линию, а не только на самую слабую.
  const worstCap = capsList.reduce(
    (min, cap) => Math.min(min, cap.maxRawRank),
    Infinity
  );

  // Разделяем на подходящих (в рамках наихудшего капа) и резерв
  const eligible = available.filter(u => u.rawRank <= worstCap);
  const reserve  = available.filter(u => u.rawRank > worstCap);

  // Сортируем обе группы по offenseScore DESC (FIX 6: резерв тоже)
  const byScore = (a, b) => (b.offenseScore || 0) - (a.offenseScore || 0);
  eligible.sort(byScore);
  reserve.sort(byScore); // FIX 6

  const offenseTeams = [];
  const usedOffense  = new Set();

  // Формируем команды из eligible, добирая из резерва при нехватке
  let eligiblePool = eligible.slice();
  let reservePool  = reserve.slice();

  let teamIndex = 0;
  while (eligiblePool.length > 0 || reservePool.length > 0) {
    const topCount  = Math.min(teamSize, eligiblePool.length);
    const teamUnits = eligiblePool.splice(0, topCount);

    // FIX 6: добираем из резерва (уже отсортированного)
    if (teamUnits.length < teamSize && reservePool.length > 0) {
      const fillCount = teamSize - teamUnits.length;
      const fillUnits = reservePool.splice(0, fillCount); // не мутирует исходный reserve
      teamUnits.push(...fillUnits);
    }

    if (teamUnits.length === 0) break;

    teamUnits.forEach(u => usedOffense.add(u.id));
    offenseTeams.push({
      teamIndex: ++teamIndex,
      worstCap,
      team: teamUnits
    });

    // Если eligible закончились, выходим (резерв уже добавлен выше)
    if (eligiblePool.length === 0 && reservePool.length === 0) break;
  }

  return offenseTeams;
}

// ─────────────────────────────────────────────────────────────
// FIX 5: getMetaStats — надёжный поиск заголовка
// ─────────────────────────────────────────────────────────────

/**
 * FIX 5: Ищем строку-заголовок корректно.
 * Исходная проблема: break выходил только из внутреннего цикла (по колонкам),
 * а внешний цикл (по строкам) продолжался и мог перезаписать headerRow строкой данных,
 * если в имени персонажа встречалось слово "DEF".
 *
 * Решение: используем labeled break для выхода из обоих циклов.
 *
 * @param {Array[][]} sheetData — двумерный массив ячеек таблицы
 * @returns {number} headerRow  — индекс строки-заголовка, или -1
 */
function getMetaStats(sheetData) {
  let headerRow = -1;

  // labeled block для двойного break
  outerLoop:
  for (let r = 0; r < sheetData.length; r++) {
    const row = sheetData[r];
    for (let c = 0; c < row.length; c++) {
      const cellText = String(row[c] || '').trim();

      const isDefHeader =
        cellText.indexOf('DEF Win Rate') !== -1 ||
        (cellText.indexOf('DEF') !== -1 && cellText.indexOf('Win') !== -1);

      const isOffHeader =
        cellText.indexOf('OFF Win Rate') !== -1 ||
        (cellText.indexOf('OFF') !== -1 && cellText.indexOf('Win') !== -1);

      if (isDefHeader || isOffHeader) {
        headerRow = r;
        break outerLoop; // FIX 5: выходим из ОБОИХ циклов
      }
    }
  }

  return headerRow;
}

// ─────────────────────────────────────────────────────────────
// ЭКСПОРТ (для Node.js / тестов)
// ─────────────────────────────────────────────────────────────
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    RAW_RANK_THRESHOLDS,
    RANK_POWER,
    RANK_POWER_TO_RAW_MIN,
    normalizeRank,
    normalizeRarity,
    buildDefenseTeams,
    buildOffenseTeams,
    getMetaStats
  };
}
