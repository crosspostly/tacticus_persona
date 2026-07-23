# Результаты тестирования API Tacticus

## Статус
✅ API работает. Ключ `4a950380-436a-4ca7-9e01-bda403edad2e` валиден.

## Структура ответа
```
GET https://api.tacticusgame.com/api/v1/player
Header: x-api-key
```
Ответ: `{ "player": {...}, "metaData": {...} }`

## Юниты
- **Путь:** `player.units` — массив из 110 юнитов
- **Поля юнита:** `id`, `name`, `faction`, `grandAlliance`, `progressionIndex`, `xp`, `xpLevel`, `rank`, `abilities`, `upgrades`, `items`

## Редкость (Rarity)
- **Нет прямого поля `rarity` на юните!** Редкость персонажа определяется через `rank`.
- Маппинг rank → rarity:
  - rank 1-3 → Common (Iron)
  - rank 4-6 → Uncommon (Bronze)
  - rank 7-9 → Rare (Silver)
  - rank 10-12 → Epic (Gold)
  - rank 13+ → Legendary (Diamond)
- Предметы (`items[].rarity`) показывают качество экипировки, а НЕ редкость персонажа.

## Примеры юнитов
| Имя | rank | xpLevel | Редкость (из rank) |
|-----|------|---------|---------------------|
| Tigurius | 9 | 31 | Rare |
| Bellator | 13 | 41 | Legendary |
| Certus | 9 | 31 | Rare |
| Vindicta | 9 | 26 | Rare |
| Incisus | 12 | 35 | Epic |

## Выводы для скрипта
1. Редкость = f(rank): `Math.floor((rank - 1) / 3)` → индекс в RARITY_ORDER
2. Ранг = `rank` (число) — использовать напрямую для power-расчётов
3. Имя для мэтчинга с метой: `name` (например "Tigurius")
