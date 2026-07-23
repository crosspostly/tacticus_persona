# Tacticus War Forge — Техническая документация

Архитектура и руководство для разработчиков Google Apps Script-проекта.

---

## Обзор архитектуры

Скрипт работает внутри Google Sheets (bound script). Взаимодействует с двумя листами:

| Лист | Назначение | Режим |
|------|-----------|-------|
| `me` | UI, поля ввода, вывод результатов | Чтение/запись |
| `2026` | Мета-статистика (win rates по персонажам) | Только чтение |
| `_log` | Скрытый лог вызовов | Только запись (автосоздание) |

Внешняя зависимость: **Tacticus API** (`GET https://api.tacticusgame.com/api/v1/player`, заголовок `x-api-key`).

---

## Список функций и их назначение

### Точки входа (меню/кнопка)

| Функция | Назначение |
|---------|-----------|
| `onOpen()` | Создаёт меню «Tacticus War Forge» при открытии таблицы |
| `setupSheet()` | Создаёт/пересоздаёт лист `me`: поля ввода, валидацию, заголовки |
| `main()` | Главная точка входа: читает API-ключ и уровень, запускает полный пайплайн |

### Получение данных

| Функция | Назначение |
|---------|-----------|
| `fetchUserRoster(apiKey)` | Запрос к Tacticus API, парсинг JSON, нормализация юнитов |
| `getMetaStats()` | Чтение листа `2026`, автопоиск колонок, парсинг win rates |
| `normalizeRarity(unit)` | Преобразование `progressionIndex` или строки редкости → стандартное имя |
| `normalizeRank(unit)` | Преобразование числового/строкового ранга → шкала 0–5 |
| `normalizeCharacterName(rawName)` | Очистка имён персонажей от примечаний в скобках |
| `parseWinRateValue(value)` | Парсинг win rate: проценты (24.95) или доли (0.2495) → 0..1 |

### Алгоритмы построения команд

| Функция | Назначение |
|---------|-----------|
| `buildDefenseTeams(roster, capsList, metaStats)` | Жадный алгоритм: 5 линий защиты с учётом Rarity Caps |
| `buildOffenseTeams(roster, metaStats)` | Топ-50 по Offense Score → нарезка на 10 команд |

### Вывод результатов

| Функция | Назначение |
|---------|-----------|
| `renderResults(defTeams, offTeams, capsList)` | Вывод команд на лист `me` (колонки E–H), цветовое оформление |
| `rankToString(rankNum)` | Числовой ранг (0–5) → текст (Stone, Iron, …) |

### Вспомогательные

| Функция | Назначение |
|---------|-----------|
| `log(message)` | Запись в `Logger.log()` + скрытый лист `_log` |
| `compareRarity(rarityA, rarityB)` | Сравнение двух редкостей (–1/0/1) |

---

## Константы

```javascript
// Уровни поля боя → массив из 5 rarity caps (от сильной линии к слабой)
BATTLEFIELD_LEVELS = {
  'Эпический/Редкий':    ['Epic', 'Epic', 'Rare', 'Rare', 'Rare'],
  'Редкий/Необычный':    ['Rare', 'Rare', 'Uncommon', 'Uncommon', 'Uncommon']
};

// Порядок редкостей (0 = высшая)
RARITY_ORDER = ['Legendary', 'Epic', 'Rare', 'Uncommon', 'Common'];

// Ранг → число (шкала силы)
RANK_POWER = { 'Stone': 0, 'Iron': 1, 'Bronze': 2, 'Silver': 3, 'Gold': 4, 'Diamond': 5 };

// Максимальный сырой ранг для каждой редкости (срезка при капе)
RARITY_MAX_RANK = {
  'Common': 3, 'Uncommon': 6, 'Rare': 9, 'Epic': 12, 'Legendary': 17
};
```

---

## Поток данных (data flow)

```
main()
  │
  ├─ sheet.getRange('B2') → apiKey
  ├─ sheet.getRange('B3') → levelName → BATTLEFIELD_LEVELS[levelName] → capsList
  │
  ├─ fetchUserRoster(apiKey)
  │    └─ UrlFetchApp.fetch(GET /api/v1/player) → JSON → нормализация → roster[]
  │         Каждый элемент: { name, rarity (string), rank (0–5) }
  │
  ├─ getMetaStats()
  │    └─ sheet '2026' → автопоиск колонок → парсинг → metaStats{}
  │         Каждый элемент: { defWinRate (0..1), offWinRate (0..1) }
  │
  ├─ buildDefenseTeams(roster, capsList, metaStats)
  │    └─ Для каждого капа (от старшего к младшему):
  │         • Расчёт effectiveRank с учётом срезки (RARITY_MAX_RANK)
  │         • defenseScore = effectiveRank × defWinRate
  │         • Сортировка, отбор топ-5, удаление из пула
  │    → defTeams[5][5]
  │
  ├─ buildOffenseTeams(roster, metaStats)
  │    └─ • Расчёт offenseScore = rawRank × offWinRate для всех
  │       • Сортировка, топ-50, нарезка по 5
  │    → offTeams[10][5]
  │
  └─ renderResults(defTeams, offTeams, capsList)
       └─ Вывод на лист 'me', колонки E–H:
            • 🛡️ Защита: 5 линий, каждая 5×4 (имя, редкость, ранг, defenseScore)
            • ⚔️ Нападение: до 10 команд, каждая 5×4 (имя, редкость, ранг, offenseScore)
```

---

## Алгоритм защиты (жадный)

1. **Пул**: все персонажи игрока + их `defWinRate` из мета-статистики.
2. Для каждого капа (от старшего к младшему):
   - Если `rarityIndex(char) < rarityIndex(cap)` → персонаж **сильнее** капа → `effectiveRank` срезается до `RARITY_MAX_RANK[cap]`.
   - Иначе → `effectiveRank` = фактический сырой ранг (из `RANK_POWER_TO_RAW`).
   - `defenseScore = effectiveRank × defWinRate`.
   - Пул сортируется по убыванию `defenseScore`.
   - **Топ-5** отбираются в команду и **удаляются** из пула.

## Алгоритм нападения

1. Для всех персонажей: `offenseScore = rawRank × offWinRate`.
2. Сортировка по убыванию `offenseScore`.
3. Берутся **топ-50** (или меньше, если ростер < 50).
4. Нарезка по 5 персонажей → до 10 команд.

---

## Обработка ошибок

- **403 от API** → alert «Неверный API-ключ».
- **Ошибка сети/парсинга** → alert с сообщением.
- **Неизвестная редкость** → персонаж пропускается, пишется в лог.
- **Отсутствие листа `me`** → alert с инструкцией запустить настройку.
- **Отсутствие листа `2026`** → alert с инструкцией создать лист.
- **Пустой API-ключ** → alert без抛ания исключения (мягкая остановка).

---

## Как добавить новый уровень поля боя

Добавьте запись в `BATTLEFIELD_LEVELS`:

```javascript
'Новый уровень': ['Epic', 'Rare', 'Rare', 'Uncommon', 'Uncommon'],
```

Выпадающий список в `setupSheet()` формируется из ключей этого словаря автоматически.

---

## Как обновить мета-статистику

1. Замените данные на листе `2026`.
2. Скрипт автоматически найдёт колонки по ключевым словам в заголовках (`DEF Win Rate`, `OFF Win Rate`).
3. Если структура таблицы изменилась, проверьте, что автопоиск корректно определяет колонки (см. лог — `_log`).

---

## Связанные файлы

- `Code.gs` — основной скрипт (копируется в Google Apps Script)
- `README.md` — пользовательская инструкция
- `meta_reference.csv` — эталонная мета-статистика для листа `2026`
- `api_response.json` — тестовый ответ API (для отладки)
- `api_test_results.md` — результаты тестирования API
