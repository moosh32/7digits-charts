# 7D Platform — API Contract v1 (frozen for the finished-product build)

Base: same origin. All JSON. Errors: `{error: "message"}` (never invent data; unavailable → 502/503).

## Market data (public reads)
- `GET /api/health` → `{ok:true, snapshot:{asOf,count}, universeCount, kv:bool}`
- `GET /api/bars?symbol=NVDA&timeframe=D` → `{symbol, timeframe, bars:[{time,open,high,low,close,volume}], count, source, asOf, delayed}` — `time` = ms epoch. timeframes: `1,5,15,30,60,D,W,M`. Works on demand for any US-listed symbol (not limited to snapshot).
- `GET /api/search?q=nv&limit=12` → `[{symbol,name,exchange,type}]` (full Nasdaq Trader US directory: stocks, ETFs, preferreds, warrants, units, rights)
- `GET /api/quote?symbol=NVDA` → `{symbol,price,changePct,dayHigh,dayLow,volume,source?,asOf?}` (nulls when unavailable)
- `GET /api/quotes?symbols=NVDA,AAPL` → `{NVDA:{...}}` (max 100 symbols)
- `GET /api/symbol-info?symbol=NVDA` (additive v1.2) → `{symbol,name,exchange,type,inSnapshot,sector,industry,price,prevClose,changePct,dayHigh,dayLow,dayOpen,volume,avgVolume20,dollarVolume,avgDollarVolume20,avgDollarVolume50,marketCap,adr20,atrPct,ema20,ema50,sma20,sma50,sma200,hi52,lo52,distHigh52Pct,relVol,source,asOf}` (nulls when unavailable; never fabricated)
- `GET /api/symbol-peers?symbol=NVDA&sort=rs|chg|perf5&limit=120` (additive v1.10) → `{symbol,available,inSnapshot,industry,sector,symbolRank,symbolRs,symbolChg,symbolPerf5,totalCount,peerCount,sort,asOf,source,reason?,peers:[{symbol,name,price,chg,perf5,perf21,perf63,rsRating,relVol,marketCap,offHigh52Pct}]}` (excludes selected symbol; honest empty state if industry unknown or outside stock snapshot)

## Custom scans (public run; saved scans are personal → protected)
- `POST /api/scan/run` `{criteria:[{field,op,value,value2?}], orGroups?:[[{field,op,value,value2?}]], assetType?:'stocks'|'etfs'|'all', allowEmpty?:bool, sort?:{field,dir}, limit?:200}`
  → `{tickers:[{symbol,name,price,changePct,volume,dollarVolume,avgDollarVolume20,avgDollarVolume50,relVolume,adrPct,atrPct,gapPct,distHigh52Pct,newHigh52,priceVsEma20Pct,priceVsSma20Pct,priceVsSma50Pct,priceVsSma200Pct,perf5,perf21,perf63,perf126,perf252,rsRating,rs63vsSpy,marketCap,sector,industry,etf}], count, scannedCount, universeTotal, assetType, source, industries:{items,classified,pending,reason}, ms, asOf}`
- Fields: `price, changePct, marketCap, volume, dollarVolume, avgDollarVolume20, avgDollarVolume50, avgVolume20, relVolume, adrPct, atrPct (APTR), gapPct, distHigh52Pct, pctAboveLow52, newHigh52, priceVsEma20Pct, priceVsSma20Pct, priceVsSma50Pct, priceVsSma200Pct, sma20, sma50, sma200, perf5, perf21, perf63, perf126, perf252, rsRating (1-99), rsPct21, rsPct63, rsScoreSpy21, rsScoreSpy63, rs63vsSpy, hve, hv1`
- Ops: `gt, gte, lt, lte, eq, between` (`between` uses `value` + `value2`). Unknown/null fields never pass numeric filters.
- `GET /api/scans/custom` → `[{id,name,criteria,orGroups?,assetType?,sort,createdAt,updatedAt}]`
- `POST /api/scans/custom` `{name,criteria,orGroups?,assetType?,sort?}` → `{id,...}`
- `PUT /api/scans/custom/:id` `{name?,criteria?,orGroups?,assetType?,sort?}`
- `DELETE /api/scans/custom/:id`
- `POST /api/scans/custom/:id/run` `{limit?}` → same shape as `/api/scan/run`

## Prebuilt scanners (existing, keep compatible)
- `GET /api/scans` → `{groups, scanners}` (all 56 scanners translated to English UI; predicates unchanged)
- `GET /api/scan/:id` → `{id, name, desc, approx, asOf, source, assetType, scannedCount, count, rows}` (legacy row keys preserved + additive Screener Pro fields)

## Watchlists v2 (protected)
- `GET /api/watchlists` → `{lists:[{id,name,items:[{symbol,color}]}], activeListId}`
- `POST /api/watchlists` `{name}` → `{id,name,items:[],...}`
- `PUT /api/watchlists/:id` `{name?,items?}` (full-replace items; max 500)
- `DELETE /api/watchlists/:id`
- colors: `red, orange, yellow, green, blue` (null = none)

## Tabs (protected)
- `GET /api/tabs` → `{tabs:[{id,name,symbol}], activeId}`
- `PUT /api/tabs` `{tabs,activeId}` (full replace; max 30 tabs)

## Breadth (existing, keep compatible)
- `GET /api/breadth?exchange=nasdaq|nyse`
- `POST /api/breadth` (Bearer secret, existing shape)
- `GET /api/breadth/summary` (public, additive v1.1) → `{asOf, source, delayed, universe:{minPrice,minAvgVol,eligibleCount,totalStocks,label}, up4, down4, upDown4Ratio, advancers, decliners, unchanged, advDecRatio, aboveSma20:{count,total,pct}, aboveSma50:{...}, aboveSma200:{...}, newHigh52, newLow52, netNewHighs, indices:{SPY,QQQ,IWM}, macroProxies:[...], history:{nasdaq,nyse}}`
- `GET /api/wl-stats?symbols=NVDA,AAPL` (public, additive v1.1) → `{NVDA:{price,prevClose,changePct,gapPct,volume,relVol,atrPct,distHigh52Pct,newHigh52,name,asOf}}`

## Manual trade plans (protected, additive v1.1; NO broker connection)
- `GET /api/plans` → `{accountEquity, plans:[{id,symbol,direction,entry,stop,targets,riskPct,notes,status,checklist:[{text,done}],createdAt,updatedAt}]}`
- `PUT /api/plans/settings` `{accountEquity}` → `{accountEquity}`
- `POST /api/plans` `{symbol,direction,entry,stop,targets?,riskPct,notes?,status?,checklist?}` → `{id,...}` (400 if stop on wrong side or zero distance)
- `PUT /api/plans/:id` `{symbol?,direction?,entry?,stop?,targets?,riskPct?,notes?,status?,checklist?}` → `{id,...}`
- `DELETE /api/plans/:id` → `{ok:true}`
- Directions: `long, short`. Statuses: `watching, triggered, invalidated, closed`.

## Industry, Themes, Earnings & Exclusions (public, additive v1.4)
- `GET /api/themes/summary?mode=themes|sector|industry&horizon=1D|1W|1M|3M|6M|1Y&rankBy=return|vsRsp|rs&members=1&minMembers=3` → ranked groups or editable curated ETF themes vs `RSP`/`SPY`, breadth inside group (`aboveEma20Pct`, `aboveSma50Pct`, `advancers`, `decliners`), leaders, `coveragePct`, `universeId`, `metadataSource`, `asOf`.
- `GET /api/earnings` → `{available, source, asOf, windowStart, windowEnd, uniqueSymbols, bySymbol, byDate}` (real `Nasdaq Earnings Calendar`, zero invented dates).
- `GET /api/snapshot/exclusions` → `{universeId, refreshStatus, partialInfo, asOf, summary:{total,byReason,byType}, items:[{symbol,reason,type,bars?}]}` (explicit named exclusion reasons; zero price/mcap hard cuts).
- `POST /api/scan/run` responses now also carry `universeId`, `rsVersion`, `refreshStatus`, `partialInfo`, `metadataSource`, `exclusionsSummary`, and per-row `nextEarnings`.

## Calendar & Market Environment (public, additive v1.5)
- `GET /api/calendar/macro` → `{available, source, asOf, windowStart, windowEnd, dateAlignmentNote, impactRule, totalEvents, usEvents, highImpactCount, byDate}` (real `Nasdaq Economic Calendar`, ET release date normalized).
- `GET /api/calendar/holidays` → `{available, source, sourceUrl, asOf, count, items:[{date,holiday,status,earlyClose,closed}], upcoming}` (real `Nasdaq Stock Market Holiday Schedule` 2026–2027).
- `GET /api/market-env` → `{asOf, universeId, refreshStatus, source, breadth:{...aboveEma10/20/21/50/200, indices:{SPY,QQQ,IWM w/ dist%, 21E ATR ext, 25D O'Neil distributionDays + dates}}, regime:{status,tone,score,ruleVersion,rules:[...]}, sectors, treasury, historyStatus}`.
- `GET /api/earnings` now enriches rows additively with `rsRating`, `sector`, `industry`, `price`, `changePct` when present in the snapshot.
- `GET /api/breadth/summary` now enriches `SPY/QQQ/IWM` with `ema21`, `extension21Atr`, and `distributionDays25` when `data/index-bars.json` is present.

## EOD Alerts & Snapshot Refresh (protected, additive v1.6)
- `GET /api/alerts`, `POST /api/alerts`, `PUT /api/alerts/:id`, `DELETE /api/alerts/:id` → CRUD over daily-evaluated alerts (`price_up`, `price_down`, `chg_up`, `chg_down`, `rel_vol`, `ema_touch`; evaluated once per snapshot refresh or manual check, never real-time).
- `GET /api/alerts/history`, `DELETE /api/alerts/history` → fired alert history (`max 300`).
- `POST /api/alerts/evaluate` `{force?:bool}` → `{lastRunAt, trigger, snapshotAsOf, cadence, checked, skipped, fired, force, discord, events}` (Discord webhook hook `worker/lib/discord-hook.mjs` reads `DISCORD_WEBHOOK_URL` from server env only and stays disabled unless `DISCORD_ALERTS_ENABLED === 'true'`).
- `POST /api/snapshot/refresh` → Express rebuilds synchronously (`200`); Worker triggers background rebuild (`202`).

## COT Positioning & Macro Series (public, additive v1.7)
- `GET /api/cot` → `{available, source, cadence, asOf, latestReportDate, totalInstruments, availableCount, crowdedCount, instruments:[{key,name,group,code,report,traderGroup,ticker,available,reportDate,long,short,net,openInterest,netPctOi,weeklyChange,weeksInHistory,percentile3y,min3y,max3y,barScaleMax,bias,crowding,crowdingTone,extreme,flowVerb,summary,history:[[date,net]]}]}` (10 focused futures: TFF Leveraged Funds + Disaggregated Managed Money; weekly CFTC cadence, never real-time; 52w sparkline pruned for small asset size).
- `GET /api/macro-series` → `{available, source, asOf, fredKeyConfigured, liveCount, pendingCount, series:[{id,label,unit,freq,available,status?,source,sourceSeries,latestValue,prevValue,delta,deltaUnit,latestDate,periodLabel,subLabel,reason?,history:[[date,value]]}]}` (keyless BLS v1 CPI/Core CPI/Payrolls/Unemployment + NY Fed EFFR; optional `FRED_API_KEY` unlocks Core PCE `PCEPILFE` and Real GDP `A191RL1Q225SBEA` — otherwise honest `status: "pending_key"`).
- `GET /api/market-env` now also includes `cot` and `macroSeries` additively.

## Sector Rotation & Full-Universe ETF Strength (public, additive v1.8)
- `GET /api/rotation/sectors?benchmark=spy|sector_avg` → `{asOf, universeId, rsVersion, rsDescription, benchmarkMode, benchmark, metadataSource, classifiedCount, totalStocks, coveragePct, quadrantCounts, historyStatus:{available,days,priorDate?,reason?}, verdict, rows:[{rank,rankYesterday,rank1wAgo,rankChange1d,rankChange1w,rsRating,chg,meanChg,perf5,perf21,perf63,aboveEma20Pct,aboveSma50Pct,aboveSma200Pct,advancers,decliners,etfRef,rsRatio,rsMomentum,quadrant,trail,leaders}]}` (`sector-rot-v1-median-breadth`; ranks sectors by median member returns + internal breadth, with SPDR ETF as reference only; rank Δ and trails come strictly from archived `data/rotation-history.json`, never fabricated).
- `GET /api/etfs/strength?filter=all|leveraged|inverse|lev_inv|sector|theme|country|bond|commodity&q=&sort=rsRating&dir=desc&limit=500&group=&minDvol=&minRs=` → `{asOf, universeId, rsVersion, rsDoc, filter, q, minDvol, minRs, grouped, isLevInvTab, sort, dir, counts, rawCountBeforeGroup, matchedCount, totalEtfs, verdict, topRs, levInvTopRs, topInv1d, topLev1d, rows:[{symbol,name,price,chg,perf5,perf21,perf63,perf126,perf252,rsRating,rsScope,rsExcludedReason,rank,volume,dollarVolume,avgDollarVolume20,offHigh52Pct,leveraged,inverse,levOrInv,leverageMultiple,category,dailyResetDistorted,underlying:{ticker,price,chg,perf5,type},siblings,groupSize}]}` (`etf-rs-v1-spy-21-63` = `40% rel21 + 60% rel63` vs `SPY`; normal ETFs ranked 1–99 vs normal cohort, leveraged/inverse ETFs ranked 1–99 vs `lev_inv` cohort with daily-reset distortion labeled as context; all `6,040` ETFs scanned, zero hidden filters; optional `group`, `minDvol`, `minRs` params).

## Industry/Theme Rotation & Heating Up Finder (public, additive v1.9)
- `GET /api/rotation/industries?benchmark=ind_avg|spy&minMembers=3&topN=0&keyMode=1&quadrant=all&q=` → median+breadth RRG rotation across `143` industries (`3+` stocks; toggleable to all `152`), `heat-v2-accel` score (`0–100`, `sqrt(n/12)` small-group damping, `relVolShareRatio` vs market 20d share, `upDownVolRatio`, `ewCwSpread21`, `rs90Breakouts`, `tier2ConfirmCount`, honest `downDayStatus` & `historyStatus`), `keyMode=1` returns Top 10 RS + Top 10 Heating union.
- `GET /api/rotation/themes?benchmark=theme_avg|spy&quadrant=all&q=` → RRG rotation across all `32` curated ETF baskets with `heat-v2-accel` score, driver chips, `relVolShareRatio`, and honest `historyStatus`.
- `GET /api/rotation/heating?scope=all|industry|theme&minMembers=3&limit=15` → ranked `heating` (excl. `crowdedVeto`), `crowded`, and mirror `cooling` lists with `formula`, `downDayStatus`, and plain driver chips.
- `GET /api/rotation/members?kind=industry|sector|theme&name=...&limit=120` → on-demand member rows sorted by RS desc for detail drawers.

## tastytrade Live Data (additive v1.11; read scope only, no broker execution)
- Worker secrets `TASTYTRADE_CLIENT_ID` (optional), `TASTYTRADE_CLIENT_SECRET`, `TASTYTRADE_REFRESH_TOKEN` hold a personal OAuth grant with `read` scope only. Values never appear in responses, logs, chat, or git; upstream error bodies are never echoed.
- `GET /api/tastytrade/status` (public) → `{configured, ok, scope:'read', dxlinkHost, level, checkedAt}` (`200` when the quote-token exchange works; `503 {configured:false, ok:false, scope:'read', checkedAt, error:'not_configured'}` when secrets are absent; `502 {..., error, upstreamStatus}` on upstream failure). Never carries token values. `Cache-Control: no-store`.
- `GET /api/tastytrade/quote-token` → `{token, dxlinkUrl, level, expiresAt}` for the DXLink websocket, handed only to the authenticated caller with `Cache-Control: no-store`; `503 {error:'not_configured'}` / `502 {error, upstreamStatus}` on failure. The client must never paste this token into chat or logs.
- Server side: refresh-token exchange at `api.tastyworks.com/oauth/token` (access token cached until 60s before its 15-min expiry), then `GET /api-quote-tokens` (quote token cached, 24h TTL). `User-Agent: 7DIGITS-Charts/1.0` on both calls.

## Auth & storage
- Single user (Israel). All personal/mutating endpoints (`/api/watchlists*`, `/api/tabs`, `/api/scans/custom*`, `/api/plans*`, `POST /api/breadth`, `/api/tastytrade/quote-token`) require `Authorization: Bearer <API_SECRET>`. If `API_SECRET` is unset → 503; the client then falls back to localStorage-only mode.
- Storage abstraction: `Store {get,set,del}`. `KVStore` over Cloudflare KV binding `SEVEND_KV` when present; otherwise `FileStore` (JSON files, atomic write) for the express/dev target. Same code path selects automatically.
