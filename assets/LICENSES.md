# 素材來源

許願架、背景影片與暖陽光塵由團隊提供。信籤與朱印使用本插件程式繪製的 SVG。桃子籤的構圖依團隊於 2026-12-25 提供的參考圖重新繪製，未收錄原圖。啾桃使用團隊製作的 PNG，缺檔時退回 SVG 佔位圖。程式繪製的圖形位於 `card.js`、`scene.js` 與 `overlay.html`。沒有收錄文件內的參考模型、插圖或字型。

替換素材時，請在本檔補上檔名、作者、取得日期、來源、授權及修改紀錄。完整備份包含本檔。

## 許願架與場景影片

團隊於 2026-12-21 透過 Google Drive 提供下列素材，授權本專案使用。

| 專案檔名 | 原始檔名 |
| --- | --- |
| `assets/scene/background.mp4` | `會動背景.mp4` 與 `暖陽光塵_OBS加強版_透明_15秒.webm`（以 35% 不透明度合成為一支影片） |
| `assets/rack/rack.png` | `許願架 v2.png`（以木紋補平橫梁上的孔，孔由程式繪製） |
| `assets/rack/front.png` | `許願架 v2.png`（沿前方許願架邊緣去背，移除後方許願架，並補平橫梁上的孔） |

## 啾桃 PNG

- 檔名：`assets/mascot/carry.png`、`assets/mascot/release.png`
- 來源：Google 協作平台「啾桃 · 互動式 3D 圖譜」（https://sites.google.com/view/1231231231111gyuu/%E5%95%BE%E6%A1%83）
- 取得日期：2026-12-20
- 製作方式：在該頁的 3D 模型以「玻璃外觀」、右向約 3/4 視角，用「下載 PNG」輸出透明背景快照。`carry` 嘴巴開合 30%（叼信籤），`release` 嘴巴開合 100%（放開）。兩張以相同範圍裁切透明邊。
- 授權：團隊成員為本專案製作的模型，專供本專案使用。

## 音效

全部取自 Freesound 的實地錄音，授權為 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)：可商用、可修改，無須標示作者。取得日期 2026-12-26，來源檔為 Freesound 提供的 128 kbps MP3 試聽檔。

| 錄音 | 作者 | 來源 |
| --- | --- | --- |
| Furin japanese wind chime（日本風鈴） | ayustat2001 | https://freesound.org/s/501168/ |
| Whoosh stereo light（打氣筒氣流） | xkeril | https://freesound.org/s/701104/ |
| Fast whoosh, bamboo swoosh through air, version 2（揮動竹棍） | zapsplat.com | https://freesound.org/s/719637/ |
| Door Handle Wood Clack（木門碰撞） | RutgerMuller | https://freesound.org/s/104019/ |

| 專案檔名 | 時機 | 使用錄音與修改 |
| --- | --- | --- |
| `assets/sounds/blessing.ogg` | 籤放大 | 719637，放慢、濾除高頻、淡出 |
| `assets/sounds/fly.ogg` | 籤飛向許願架 | 701104，裁切、放慢、淡出 |
| `assets/sounds/hang.ogg` | 掛定 | 501168 裁切並濾除低頻雜音，疊上小聲的 104019 |
| `assets/sounds/float.ogg` | 新籤飄出 | 701104，裁切、濾除高頻、淡出 |
| `assets/sounds/finish.ogg` | 封存 | 701104 接兩次 501168 |
