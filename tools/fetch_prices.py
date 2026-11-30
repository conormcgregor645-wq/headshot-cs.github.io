# Цены предметов (USD) -> tools/prices_market.json (скины, market.csgo.com) и tools/prices_stickers.json (наклейки).
# Наклейки: средняя цена с нескольких площадок — market.csgo.com и lis-skins.com (их открытые выгрузки цен).
# CS.MONEY и BUFF открытой выгрузки без ключа не дают — их здесь нет.
import json, urllib.request

def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
    return json.load(urllib.request.urlopen(req, timeout=180))

SKIP = ('Souvenir ', 'Sticker |', 'Graffiti', 'Patch', 'Music Kit', 'Charm')
out, stk = {}, {}
d = get('https://market.csgo.com/api/v2/prices/USD.json')
for x in d.get('items', []):
    n = x.get('market_hash_name') or ''
    try: p = float(x['price'])
    except Exception: continue
    if p <= 0: continue
    if n.startswith('Sticker | '): stk.setdefault(n[10:], []).append(p)
    elif not n.startswith(SKIP): out[n] = p
json.dump(out, open('tools/prices_market.json', 'w'), ensure_ascii=False, separators=(',', ':'), sort_keys=True)
print('цен скинов', len(out))

try:
    lis = get('https://lis-skins.com/market_export_json/csgo.json')
    rows = lis if isinstance(lis, list) else lis.get('items') or lis.get('data') or []
    k = 0
    for x in rows:
        n = x.get('name') or x.get('market_hash_name') or ''
        try: p = float(x.get('price'))
        except Exception: continue
        if p > 0 and n.startswith('Sticker | '): stk.setdefault(n[10:], []).append(p); k += 1
    print('lis-skins: наклеек', k)
except Exception as e:
    print('lis-skins недоступен:', e)

prices = {n: round(sum(v) / len(v), 3) for n, v in stk.items()}
json.dump(prices, open('tools/prices_stickers.json', 'w'), ensure_ascii=False, separators=(',', ':'), sort_keys=True)
print('цен наклеек', len(prices))
