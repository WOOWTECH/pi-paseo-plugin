> 本檔彙整歷次驗收紀錄；文中的「測試主機 A～E」是匿名代號，各指一台測試用主機，不對應任何公開服務或可連線的主機。

# Pi Web 0.26.1 主機整合層（0.1.35-antigravity.0）

`host/adapter.patch` 以 Pi Web 0.26.1（`5e5d582f24409adcbe4f81cdb22e485f3bc66696`）重做：把 0.1.34-antigravity.0 的 adapter 在 0.25.0 上的提交 cherry-pick 到 0.26.1，衝突只在 `lib/request-security.ts`、`package.json`、`package-lock.json`；這三個檔採用原生版 0.26.1 套件已在 CI 實際建置過的組合補丁內容（Paseo 的檔案在組合補丁裡本來就和獨立 adapter 逐位元組相同）。核對方式：每個 Paseo 檔在 0.26.1 獨立 adapter 和組合補丁之間的差異，與 0.25.0 時完全相同。`lib/request-security.ts` 多一段預設關閉的 `PI_WEB_LOOPBACK_HOSTS_ONLY` 規則（見 README）。`scripts/host-semver.test.mjs` 改核對 Pi SDK 1.12.0。驗證紀錄見 PR 說明。

# Pi SDK 改為主機提供的 peer（0.1.34-antigravity.0）

Pi SDK 1.11（Pi Web 0.25.0）的 `DefaultResourceLoader` 在擴充套件的 `dependencies` 看到主機提供的套件就發出警告，Pi Web 每個新對話都把它顯示成 toast。`@earendil-works/pi-coding-agent` 改成只寫在 `peerDependencies`（`"*"`）與 `devDependencies`；`src/supervisor.mjs` 只在查 Pi 套件登記時才載入 SDK：先用擴充套件交給它的主機 SDK（`extensions/index.ts` 的 import 由 Pi 的擴充載入器解析到主機的 SDK），再試一般 import，都沒有時依序看 `PI_PASEO_SDK_ROOT`（主機啟動 supervisor 時，從它實際載入的 SDK 取得）與 `npm root -g`（`src/host-sdk.mjs`），否則回報 `PI_SDK_UNAVAILABLE`。注意：拿掉靜態 import 後，Pi 1.11 的 jiti 會直接用 Node 原生載入 `src/supervisor.mjs`，其中的動態 `import()` 不經過載入器的 alias，所以主機 SDK 要由擴充套件交過去。`bin/repair-sdk-dependency.mjs` 只修補插件自己 `node_modules` 內的 SDK 副本。

- 單元測試：`tests/host-sdk.test.mjs`（沒有任何 SDK、`npm root -g` 指向空目錄、PATH 只有 node／npm／flock／ps 時，postinstall、status、health、diagnose 照常；supervisor 回 `PI_SDK_UNAVAILABLE`；`PI_PASEO_SDK_ROOT` 與全域安裝可用），`tests/lifecycle.test.mjs`（主機啟動 supervisor 時傳入 SDK 位置、沒有 SDK 時 postinstall 完成且不改使用者的開關），`tests/sdk-dependency.test.mjs`（上層主機 SDK、連到主機的 `node_modules`、連結的 SDK 目錄一律不改寫，逐檔比對）。
- `scripts/verify-package-install.mjs`：打包後分三種安裝核對：Pi 的 `--legacy-peer-deps` 安裝（沒有 SDK）、裝在已有 SDK 的主機底下（postinstall 前後 SDK 目錄雜湊相同；舊版修補器在這一步失敗 `HOST_SDK_MODIFIED`）、`npm ci --include=dev` 的自有副本（巢狀套件安全修補照舊核對）。
- Pi SDK 1.11 載入器實測：0 筆警告、5 個工具；本機與 CI 紀錄見 PR 說明。

# Pi Web 0.25.0 主機整合層（0.1.33-antigravity.0）

`host/adapter.patch` 以 Pi Web 0.25.0（`167d493f94a52682f70fe63bbc918cd8792886b7`）重做。Pi SDK 1.11.0 沒有 `npm-shrinkwrap.json`，宣告精確的 `semver` 7.8.5；主機鎖檔的根層 7.8.6 加上 overrides，讓 SDK 直接載入根層副本，`scripts/host-semver.test.mjs` 改為核對 SDK 1.11.0 實際載入的位置與版本（若日後鎖檔又出現私有副本，仍須是同一份 7.8.6）。`bin/repair-sdk-dependency.mjs` 在這版仍保留「SDK 繼承上層的 7.8.5 時，在 SDK 的 `dist/node_modules` 補私有副本」的退路；0.1.34-antigravity.0 起拿掉這條退路，只修補插件自己 `node_modules` 內的 SDK 副本，SDK 解析到其他位置的 7.8.5 時回 `SDK_PATCH_PATH_INVALID`。插件自己建置的 Pi Web stage（`bin/install-host.mjs`、`scripts/verify-host.mjs`）固定在 Pi Web 0.25.0，鎖檔根層就是 7.8.6，SDK 直接載入根層副本，走不到這條路。`scripts/production-json-http-regression.mjs` 的探測 route 改用 `NextResponse.json()`，`lib/json-response` 已由上游 c7be0e0a 移除；驗證項目不變（Next 正式伺服器只壓一層 gzip、identity 不壓縮）。本機驗證紀錄見 PR 說明。

`/paseo/setup` 轉到 `/?cwd=…&settings=plugins` 後，AppShell 只打開一次設定 › 插件，並把 `settings` 從網址拿掉（`lib/paseo-setup.ts`）：0.25 桌面版收合側欄會用 `router.replace` 寫 `?sidebar=collapsed` 並保留其他參數，參數留著的話，使用者關掉設定後一收合側欄（或視窗跨過手機寬度）就會又被打開。`lib/paseo-setup.test.mjs` 另驗 `proxy.ts` matcher 的 `/paseo/:path*`：沒登入時 `/paseo/setup` 轉到 `/login?next=%2Fpaseo%2Fsetup`，`next` 經 `safeLoginDestination` 只接受同源。`app/api/plugin-paseo/route.test.mjs` 驗 `enable-extension`／`disable-extension` 只寫設定、不觸發 Paseo 套件生命週期。`scripts/verify-host.mjs` 的 browser 階段讓 runner 自成程序群組，逾時、中斷或結束時整群停掉（runner 開的 Chromium、next 伺服器不會變孤兒），輸出只走 stderr，stdout 仍只有 JSON 結果。

# Pi SDK 私有 semver 修補（0.1.31-antigravity.0）

Pi SDK 1.0.0 的 `npm-shrinkwrap.json` 固定 `semver` 7.8.5。即使專案鎖檔記錄 7.8.6，而且插件直接依賴 7.8.6，SDK 的套件管理器仍會優先載入自己的 7.8.5。現在由插件的 postinstall 用固定的 7.8.6 替換這份私有副本，保留已修正的穩定 7.x 版本。略過安裝腳本會略過修補。

- 在乾淨目錄按 CI 設定執行 `npm ci` 後，用 `node --test tests/sdk-dependency.test.mjs` 驗證 SDK 的實際解析位置、版本、範圍運算及 JavaScript 檔案內容。另用 `node scripts/verify-package-install.mjs` 測試打包後的無開發依賴安裝，涵蓋空白專案和已固定 7.8.5 的專案，逐檔比對固定版的 JavaScript。Linux 上分別驗到 SDK 1.0.0 和 1.10.0 載入 7.8.6。
- 若 SDK 會繼承父層的 7.8.5，修補器在 SDK 的 `dist/node_modules` 新增私有副本，供 `core/package-manager.js` 與 `utils/version-check.js` 載入。若直接放在 SDK 的 `node_modules`，同一個封包再安裝一次時，npm 可能刪掉這個額外副本且不重跑 postinstall。驗證會連裝兩次並在新的 Node 程序核對載入位置。這項修補只涵蓋 SDK 的 dist 內程式碼，保留父層版本、SDK 原始依賴宣告及消費端鎖檔。npm 10.9.9 的 `npm ls semver` 可能回報 7.8.6 不符合 SDK 指定的 7.8.5，或從安裝紀錄顯示 7.8.5。檢查時須從 SDK 路徑實際載入。
- 上游 Pi Web 0.10.0 固定 7.8.5。這版獨立 host adapter 將 Pi SDK 由帶有 shrinkwrap 的 1.0.0 升至組合版採用的 1.4.0，並將 Pi Web 和 SDK 的 semver 一併固定到 7.8.6。主機回歸會在執行 repair 前，從兩處檢查安裝結果。原生安裝共用 Pi Web 的依賴，必須搭配更新過的組合補丁並重新建置。舊主機若仍只提供 7.8.5，就不會用它替換 SDK 的副本。

# Pi SDK 私有 minimatch 修補：GHSA-g3hv-75wg-m249（2026-11-10）

Pi SDK 1.0.0 的 npm-shrinkwrap.json 固定私有 `minimatch` 10.2.6，落在 GHSA-g3hv-75wg-m249 的受影響範圍（>=7.0.0 <11.0.1），`npm audit --omit=dev` 因此失敗。插件改為固定 `minimatch` 11.0.1；lockfile 內 SDK 的私有項目指向 11.0.1，`npm ci` 之後的安裝修補以插件副本替換 SDK 私有副本，與 `brace-expansion`、`undici` 相同。

- SDK 只使用具名匯出 `minimatch`（`core/package-manager.js`、`core/model-resolver.js`）；11.0 移除的 `makeRe`、`AST` 沒有被使用。`dist/bundle` 內嵌的 minimatch 程式碼不經由 `node_modules` 載入，不在替換範圍。
- 11.0.1 新增依賴 `@isaacs/nonrecursive-glob-match`，lockfile 為 1.1.0，位於上層 `node_modules`。替換前先在暫存副本核對每個依賴：從 SDK 位置載入的版本必須與來源副本相同，否則中止並保留原檔。
- 只有 Pi SDK 1.0.0 附 shrinkwrap；1.5.0 起自帶 `minimatch` 11.0.3。不用 lockfile 的正式安裝目前解析到 SDK 1.5.1，修補保留其副本；未知版本仍以 `SDK_DEPENDENCY_UNSUPPORTED` 停止。
- Pi Web 主機 adapter 沒有固定 `minimatch`（其上層 10.2.4 是 dev 依賴），主機建置內的 SDK 副本維持 10.2.6。更新 adapter 需同步 Omnigent combined adapter 記錄的 SHA-256。
- 1,382 組 SDK 形態的呼叫（模型 ID 加 `nocase`、套件過濾的相對路徑、絕對路徑、檔名及 SKILL.md 父目錄）在 10.2.6 與 11.0.1 結果完全相同；實際 SDK 的 `DefaultPackageManager` 套件過濾與模型範圍解析結果也相同。
- 乾淨環境 `npm ci` 後，插件與 runtime 的 `npm audit --omit=dev` 均為 0 項；插件測試 196/196、installer 37/37、bootstrap 7/7、TypeScript、發行包檢查及無 dev 依賴的正式安裝通過。只改 lockfile、不改修補程式時，audit 仍為 0 項，但新的已安裝 SDK 測試失敗：lockfile 記錄 11.0.1，實際為 10.2.6。

# 0.1.10：PID 出生證明、共同 writer 鎖與 r2 升級控制（2026-10-26）

在公開 root 0.3.7 映像的隔離 UID1000 容器，疊加精確插件來源 `3585b36d9242931d87769e513e12eca27d4e1cc4`，使用真實 Paseo 0.11.2 daemon 與既有 CLI，完成以下驗證。這是開發來源與實際 daemon 的驗收；新發行映像、combined adapter 與各部署通路仍需各自驗證。

- 健康啟動記錄與核心 boot/start identity 一致的私有 proof；配對走受保護的 `/paseo-web`，配對 URL 沒有輸出。
- 正常停止自己的 daemon 後，以受控 fixture 將 QA PID receipt 綁定到另一個存活 sentinel，保留舊 birth。`status()` 拒絕控制且不改檔；`activate()` 只隔離舊 receipt，重新啟動成功，sentinel 仍存活。
- installation、初始化對話、配對及 server-id 保留；再次啟用沿用同一 PID。兩個獨立插件程序同時冷啟動，最終只有一個 supervisor。
- 健康 r2 回報 `RESTART_REQUIRED`，正常停止／重啟後轉到 r3。即使 r3 尚不存在，新插件仍能顯示並真正停止已驗證的 r2，沒有下載 runtime。
- Claude、Codex、Pi 的真實 CLI 被偵測；模型呼叫為零。本次沒有宣稱強制產生核心 PID 重用、OOM 或三引擎付費對話。

插件 163 項測試、installer/bootstrap 44 項、host 94 項及 TypeScript 通過。兩份官方 PID module 的四種 writer 均以真實子程序測試共同 transition 鎖；另包含舊 proof 缺失、未知 runtime、UID／symlink／權限與重複 supervisor 等拒絕案例。原始錯誤、quarantine 競態、pair 與 r2-only stop 缺口都有修補前失敗的重現。

雲端 host 曾因偏好設定 VM fixture 沒有真實 PID module，卻呼叫嚴格 readiness 寫入而失敗。已將此非 Linux fixture 的 readiness 與其他假 daemon 介面保持一致；正式 UI 與 runtime 檢查未放寬，host 行為斷言全數保留。雲端完整 build/browser 的最終結果以對應 PR checks 為準。

> 2026-10-26 06:30 UTC：Claude 串流中重新整理的重複列及長回覆截斷，已完成來源修補與隔離瀏覽器驗證，兩則回覆文字及 ID 與後端完全一致；**官方網站尚未部署修補**。下方各節保留原驗證日期，不能視為所有部署的最新狀態。

# 官方登入完成後的三種 provider 驗收（2026-10-25）

在部署環境完成 Claude Code 官方帳號登入與 Codex ChatGPT 裝置授權後，再由插件對 Claude、Codex、Pi 各發送兩輪驗收訊息。三者均取得首輪標記與新的續聊記憶回覆，測試 agent 全部歸檔，`chatVerified` 更新為 true。這項結果取代下方較早紀錄中「Claude／Codex 待登入」的狀態。

Pi Web 的 Omnigent、Paseo 面板均實際開啟，首頁及兩個 API 回應 200，沒有 JavaScript 錯誤。完成標記沿用原初始化對話，`onboardingCompleted=true`；狀態 API 保持 `private, no-store`。插件 94 項測試、TypeScript 與文件差異檢查通過。

另以全新隔離瀏覽器連接官方 `app.paseo.sh`，逐一完成以下操作；沒有 JavaScript 錯誤，測試 agent 已歸檔，瀏覽器 profile 已刪除。

| Provider | 模型 | 實際選取模式 | 首輪 | 續聊 |
| --- | --- | --- | --- | --- |
| Claude Code | Opus 5.5 | Always ask | 通過，約 6.6 秒 | 通過，約 3.4 秒 |
| Codex | GPT-6.1-Sol | Default permissions | 通過，約 4.6 秒 | 通過，約 1.9 秒 |

Pi 的本次 daemon 兩輪複驗通過；其瀏覽器驗證見下方既有 Web Remote 紀錄。上述延遲是單次操作量測，未建立並行容量或 SLA。官方網頁實測證據已寫入插件的 relay 歷史驗證，與 daemon 不提供布林值的即時連線欄位分開呈現；新使用者裝置仍須自行配對。

本次同時找出共用 Codex 設定中的 `model_catalog_json` 會使官方登入讀到 gateway 模型清單。為官方 provider 指定獨立 `CODEX_HOME`，移除該目錄中的 gateway 型錄設定並熱重載後，官方模型與兩輪對話恢復；原有自訂 gateway 也另行通過兩輪回歸驗證。操作方式見 [設定隔離說明](../README.md#官方-codex-與-gateway-的設定隔離)。完整帳號與部署資訊只保留在私有環境，不放入公開紀錄。

# 測試主機 B：Omnigent 0.3.8 正式重啟後的 Paseo 複驗（2026-10-25）

測試主機 B 已升至公開 Omnigent 0.3.8 並重新建置共用 Pi Web；新容器均已就緒、重啟數皆為 0。隔離瀏覽器從本機轉發的 Pi Web 實際點開 Omnigent 與 Paseo 分頁，首頁及兩個 API 回 200，沒有 JavaScript 錯誤。Paseo 0.1.4 daemon 仍在運作並可達，官方 relay 已啟用；其即時連線欄位仍是未知，插件歷史驗證仍為 false。

另一個全新隔離瀏覽器從私有配對檔進入 `app.paseo.sh`，選 Pi 的閘道模型 `gateway/model-a`，首輪與同一 Agent 續聊再次回傳正確標記，約 10.1 秒及 1.4 秒。瀏覽器無 JavaScript 錯誤，測試 Agent 已歸檔，profile 已刪除。第一次選模腳本過早讀取尚在 Loading 的型錄，已改為等待指定模型真正出現；這不是模型不可用。使用者自己的裝置仍需私下配對，Paseo 包裝的 Claude／Codex 仍缺個別對話驗證。本次紀錄不包含配對連結、憑證或對話正文。

# 測試主機 B：升至 Omnigent 0.3.7 後的 Paseo Web Remote 複驗（2026-10-25）

測試主機 B 重新啟動後，Paseo 0.1.4 的 0.11.2 daemon 仍由插件管理、可達且啟用官方 relay；Pi Web 原生設定列維持 **MCP → Omnigent → Paseo**，兩個分頁都在實際瀏覽器開啟，原生 API 均回 200，沒有 JavaScript 錯誤。`relayConnected` 仍無布林值，插件的 `relayVerified` 仍為 false；這兩個欄位不能替代遠端實際對話證據。

直接透過 daemon 指定 Pi 閘道模型 `gateway/model-a`，首輪與續聊都回傳正確標記，測試 agent 已歸檔。另一個全新隔離瀏覽器只在記憶體中讀取私有配對檔，到官方 `app.paseo.sh` 按 Connect，從 Web Remote 選同一固定模型；兩輪對話都正確回傳標記，約 19.2 秒及 1.9 秒，網頁無 JavaScript 錯誤。當次兩筆可辨識的瀏覽器驗收代理均已歸檔，活躍測試代理為 0，隔離 profile 已刪除。這是單次量測，不是延遲保證；使用者自己的裝置仍需在受保護設定頁完成配對。本次紀錄不含配對網址或對話正文。

同次檢查也發現預設閘道模型 `gateway/model-b` 在隔離瀏覽器的行為不穩定：一次未在 120 秒內得到指定首輪回覆，另一次首輪正確、續聊雖有回覆卻未記住上一輪標記。直接 daemon 測試此模型曾通過，所以目前不能判定是模型路由、Web Remote 或短暫上游狀態造成。商業操作應從實際驗證成功的模型中明確選取，並持續監測。測試主機 B 的 Paseo Claude／Codex 仍分別回報 `PROVIDER_AUTH_REQUIRED`／`PROVIDER_TURN_FAILED`；Omnigent 對這兩個原生引擎的成功回條不能代替 Paseo CLI 的官方登入與逐一對話驗收。

# 測試主機 B 併裝驗收：Paseo 0.1.4、Omnigent 0.3.5 → 0.3.6

2026-10-25 在測試主機 B 的持久化容器安裝兩個公開 Git tag，執行 `pi-omnigent install-ui` 建置共用 Pi Web 0.10.0 介面，重啟工作負載。當次容器就緒且重啟數為 0；Paseo daemon 由插件管理並可連線。初始化對話「Paseo 連線初始化」只建立一筆，重啟後仍存在。兩個 repo 的 GitHub `private` 欄位均為 `false`。

- [Paseo v0.1.4 CI](https://github.com/WOOWTECH/pi-paseo-plugin/actions/runs/40158799457) 通過；[Omnigent v0.3.5 CI](https://github.com/WOOWTECH/pi-omnigent-plugin/actions/runs/40160314218) 的 Node 22.19、Node 22.23、原生 UI 與共用 UI 工作均通過。
- 桌面版設定列按 **MCP → Omnigent → Paseo** 顯示；手機 390 px 選單含 `Paseo`，文件沒有水平溢出，兩者均無瀏覽器 JavaScript 錯誤。修正了 v0.3.4 實際顯示 `settings.paseo` 的標籤問題。
- 設定面板產生 `https://app.paseo.sh` 官方配對連結；儲存配對資訊的私人檔案權限為 0600。公開狀態 API 回傳 `private, no-store`，沒有輸出配對連結。Pi Web 外層未授權請求回傳 401，內層跨站寫入回傳 403。
- 固定 Paseo 0.11.2 的動態模型目錄當下列出 Claude 17、Codex 8、Pi 53 個模型，模式分別為 5、3、0。這些數量會隨上游及帳號狀態變動。
- Pi provider 使用閘道模型 `gateway/model-b` 完成首輪與續聊兩次實際回覆，驗收 agent 已歸檔；最後一次檢查為 `2026-10-25T04:11:35Z`。
- 測試主機 B 的 Claude Code 與 Codex 官方 CLI 均顯示未登入。實際兩輪驗收分別回報 `PROVIDER_AUTH_REQUIRED`、`PROVIDER_TURN_FAILED`，因此這兩個 provider **尚未通過測試主機 B 對話驗收**。Omnigent server 此容器亦尚未登入。
- 此階段官方 relay 的配對連結已生成，但尚未在另一端完成 Connect；`relayVerified` 仍為 false。後續遠端實測見下方；Claude／Codex 仍需各自完成官方登入與對話驗收，才能將測試主機 B 標記為三種 provider 完整上線。

同日將 Omnigent 升至公開 `v0.3.6`，其 [發行 CI](https://github.com/WOOWTECH/pi-omnigent-plugin/actions/runs/40161080957) 與 [main CI](https://github.com/WOOWTECH/pi-omnigent-plugin/actions/runs/40161080793) 均通過。測試主機 B 共用介面 receipt 為 `omnigent+paseo`，包含 `mcp`、`omnigent`、`paseo` 三個設定區，仍以固定 Pi Web commit 建置。新容器就緒、重啟數 0，初始化對話與私人配對檔案均留存，Paseo daemon 可達。

- 桌面與 390 px 手機重新驗證設定列、Paseo 分頁及無 JavaScript 錯誤；手機無水平溢出。
- 分別從原生設定面板按「讀取 Claude Code／Codex／Pi 模型」，三次 API 均回傳 200 並更新介面；模型數為 17／8／53，模式數為 5／3／0。
- 新容器的 Pi provider 再次完成兩輪實際對話與測試 agent 歸檔，時間為 `2026-10-25T04:18:18Z`。Claude／Codex 登入仍待完成；relay 即時連線欄位未知，插件歷史驗證為 false。

另在全新隔離瀏覽器從測試主機 B 設定頁產生官方 `app.paseo.sh` 配對連結，按 Connect 後讀取插件建立的空驗收工作區。官方 Paseo 介面的模型選單顯示 Claude 17、Codex 8、Pi 53 個模型；選取 Pi 閘道模型 `gateway/model-b`，從遠端介面送出首輪與續聊，兩次都取得正確的 `HOST_B_REMOTE_OK` 回覆。測試 Agent 完成後為 idle，隨即歸檔；瀏覽器無 JavaScript 錯誤。該隔離瀏覽器的配對只用於測試，使用者自己的 Paseo 裝置仍須配對。Paseo 0.11.2 daemon 的即時 relay 欄位未提供布林連線狀態，而插件尚未將這次外部瀏覽器驗證寫入 `relayVerification`，因此 UI 的歷史驗證仍顯示 false；實際遠端對話結果以上述完整兩輪為準。

同日以另一個全新隔離 Chromium 複驗官方 Web Remote。測試程序在記憶體中讀取測試主機 B 權限 0600 的私有配對檔，不輸出配對網址；在 `app.paseo.sh` 按 Connect 後看見測試主機 B 驗收工作區，從 Web 端開啟 Agent 並看到 Claude 17、Codex 8、Pi 53 個模型。選取 Pi 的閘道模型 `gateway/model-b`，首輪回覆及同一 Agent 續聊均精確回傳新產生的驗收標記；當次等待約 9.7 秒及 4.4 秒，僅代表這次操作，不作延遲承諾。網頁無 JavaScript 錯誤。測試 Agent 經官方 CLI 確認為 idle，並於 `2026-10-25T05:05:29Z` 歸檔；隔離瀏覽器 profile 已刪除。此複驗再次證實 Web Remote 可完成測試主機 B 的模型選擇和兩輪對話；使用者自己的瀏覽器配對與 Claude／Codex 登入仍是分開待完成的操作。插件狀態的 `relayVerified` 仍為 false，不能據此否定已觀察到的 Web 對話。

# 0.1.3 商業部署驗證

2026-10-11，以 `471bbbb` 的 0.1.0 為基準，在獨立 checkout 及測試主機 A 實測。

- 插件測試 94/94、安裝與 bootstrap 測試 42/42、主機整合與安全 route 測試 91/91。
- TypeScript、主機 lint、production 建置、發行包檢查、無 dev/peer 依賴的全新 production 安裝通過。
- 插件、主機、固定 Paseo runtime 的執行依賴 `npm audit --omit=dev` 均為 0 項已知弱點；另核對實際安裝的 Pi SDK 私有依賴為 `brace-expansion` 5.0.12。
- 固定修補 runtime revision：`0.11.2-r1-b60170bb6826`。Paseo 0.11.2 API 相容性及 CLI 啟動通過。
- 真實故障注入後自動復原約 56.5 秒；手動停止後觀察 16 秒不會自行啟動，再啟用沿用相同初始化對話。
- CI 曾因測試僅允許 20 ms 啟動 `flock` 而偶發失敗；回收測試使用 2 秒完整操作時限，避免 CPU 排程速度左右斷言，正式服務時限不變。其後補上截止時間耗盡的錯誤分類；3 個確定性重現修正前失敗、修正後通過，獨立工具失敗仍保留專用錯誤代碼。
- 三項跨程序鎖回收重現測試修正前失敗、修正後通過。缺少 Linux `flock`、不安全路徑及取消操作會以固定代碼停止。
- 初始化對話在真實 ID 確認後立即存檔；命名、prompt 或 shutdown 失敗仍保留同一對話。
- 更新採不可變 source/runtime 版本目錄、核心鎖、時限與程序群組清理；發布中斷後可依 hash receipt 恢復。回滾保留已偵測的外部改動。

測試主機 A 同一環境連續 5 組、每組 4 個並行 runtime 狀態讀取：0.1.0 P50 2,190 ms、P95 3,225 ms；最終部署的 0.1.3 暖快取 P50 3 ms、P95 4 ms。此數字為 runtime 函式量測，並非外部 HTTP 延遲；冷查詢仍需 provider 探測。快取使用單調時鐘，校時不延長上限 3 秒；停止及程序身分變更每次重新確認。

從驗收主機連續發出 20 次已登入的正式 HTTPS 狀態請求，P50 750 ms、P95 2,375 ms、最大 2,626 ms；包含入口代理、網路及快取過期後的冷探測。因此此次尚未證明外部端到端 P95 顯著下降。

在測試主機 A 的獨立測試 daemon 使用上述修補 runtime 與現有帳號，完成以下真實驗收；每項有新的續聊回覆，並在最後歸檔測試 agent、停止測試 daemon。

| Provider | 驗收模型 | 初次回覆 | 續聊 | 測試資源清理 |
| --- | --- | --- | --- | --- |
| Claude Code | `claude-opus-5-5` | 通過 | 通過 | 通過 |
| Codex | `gpt-6.1-sol` | 通過 | 通過 | 通過 |
| Pi | `openai-codex/gpt-5.6-sol` | 通過 | 通過 | 通過 |

已將測試主機 A 的正式部署切換到公開 `v0.1.3`，固定 source commit `415e0aa37b6244a63270c216087325d4a944f8b7`。正式主機建置使用固定 Pi Web 基底，完整 prebuilt 的 65,153 個檔案大小、SHA-256 或 symlink 目標均經核對。原安裝及建置保留供回滾；Pi package 登記已替換為單一新來源。

- 兩個 0.1.3 發行 CI 都通過：[main](https://github.com/WOOWTECH/pi-paseo-plugin/actions/runs/38175896202)、[tag](https://github.com/WOOWTECH/pi-paseo-plugin/actions/runs/38175896089)。
- 正式服務重啟及入口防護更新後，再次完成上述三種 provider 的首輪、續聊與歸檔；最後一次驗收時間為 `2026-10-11T21:51:41.897Z`。測試保留對話紀錄，只歸檔此次建立的 agent。
- 沿用原初始化對話，沒有重複建立；重啟後容器就緒，重啟數為 0。一次觀察記憶體約 1,433 MiB，低於 4 GiB 限制，這不是容量上限測試。
- 正式設定頁回應 200；桌面 1,440 px 與手機 390 px 沒有水平溢位或 JavaScript 錯誤。
- 從設定頁生成配對、開啟官方 Paseo 並完成 Connect；透過 relay 讀取本容器工作區。更新入口防護後重新配對仍通過。
- 在官方 Paseo 實際選取 Claude `Opus 5.5`、Codex `GPT-6.1-Sol`、Pi `GPT-5.6 Sol`。目錄分別為 17/7/9 個模型、5/3/0 個 provider 權限模式；Pi 此版本沒有額外權限模式選單，提供模型思考設定。
- Claude 模式選单實際顯示 Plan mode、Always ask、Accept file edits、Auto mode、Bypass，並成功選取 Always ask。
- 官方 Paseo UI 選取 Codex 的 Default permissions 後，送出兩輪訊息並收到正確的記憶回覆；沒有 JavaScript 錯誤，測試 agent 已歸檔。
- 外部 API 拒絕無效 JSON 400、內容類型 415、無效 action 400、超過 16 KiB 的 body 413，以及不可存取工作目錄 404；回應帶 `private, no-store` 與 `no-referrer`。

外部驗收另發現 Nginx 登入代理會清空 Origin：直連插件後端為 403 的異站請求，經代理卻回傳 200。已在代理加入僅針對 Paseo API 的來源檢查，通過 `nginx -t`、重新部署並重跑原始重現；異站 Origin 與瀏覽器 cross-site 現在均回傳 403，且具有上述隱私標頭。部署方式見 [代理來源防護](proxy-origin.md)。

驗收範圍為 Linux 單一 Pi Web 使用者環境；尚未以長期 soak 或大量並行模型對話建立容量/SLA 承諾。狀態快取和歷史對話驗證不能代替目前 provider 登入、額度及實際連線。外部非合作寫入者的最後檔案 rename race、刻意逃離 session 的程序需由部署管理及 OS/容器隔離處理。

# 0.1.0 驗證紀錄

2026-10-11 在目標 Pi 容器使用公開 GitHub 網址完成直接安裝，重新啟動後驗證正式 Pi Web 整合層。

- 插件測試：45 項通過。
- 安裝器測試：12 項通過。
- Pi Web 整合及 route 測試：44 項通過。
- TypeScript、production 安裝（略過開發及 peer 依賴）、發行包及 GitHub CI：通過。
- Pi Web 正式建置、設定頁與插件 API：通過；桌面／手機版沒有水平溢位或 JavaScript 錯誤。
- 首次啟動建立初始化對話；重複啟動沿用相同對話。
- 從插件配對入口開啟官方 Paseo，完成 Connect 後透過 relay 讀取本容器工作區。

| Provider | 動態模型數 | 驗收模型 | 初次回覆 | 續聊 |
| --- | ---: | --- | --- | --- |
| Claude Code | 17 | `claude-opus-5-5` | 通過 | 通過 |
| Codex | 7 | `gpt-6.1-sol` | 通過 | 通過 |
| Pi | 9 | `openai-codex/gpt-5.6-sol` | 通過 | 通過 |

模型與帳號狀態會隨執行環境改變；以上是此次實際驗證結果。新裝置仍需由受保護設定頁產生自己的配對連結。

此次修正了 production 安裝缺少 Pi SDK、更新時誤啟動已停止服務，以及容器建置記憶體不足的問題。安裝器將 Next.js 建置 worker 限制為兩個；目標容器的 4 GiB 記憶體限制下重試建置成功。完整安裝及首次 Pi Web 重啟步驟見 [README](../README.md)。

## 2026-10-25：手機 Paseo 捲動修正

Paseo v0.1.5 與合併介面 v0.3.10 已部署驗證。舊版設定面板及獨立初始化頁的觸控測試都能重現底部不可達；新版在 390×780 的實際服務狀態畫面可滑到「讀取 Pi 模型」。手機、小手機、橫向、桌面與初始化頁的五個合併介面案例，均可滑到底部、展開 60 個合成模型、再回到頂端。獨立版另通過四種尺寸。

這次是 Chromium 觸控模擬驗證，沒有手機硬體測試。版面矩陣使用合成狀態／模型，另有未模擬狀態的部署後滑動驗證；沒有以這次版面測試重新宣稱模型對話通過。提供者登入檔、Paseo 設定與配對檔的部署前後雜湊相同。

## 測試主機 C／D／E 部署驗收（2026-10-25）

Paseo v0.1.7 + Omnigent v0.3.12 已部署至測試主機 C、D；兩台都在重新啟動後重新驗收，原有配對及初始化對話保留。已透過插件設定頁配對官方 Paseo Web，實際選擇 Claude Code、Codex、Pi 的模型並完成兩輪對話及頁面重新載入。Claude Code 使用既有的 Omnigent 閘道；此結果不代表 Anthropic 訂閱登入已驗證。

手機設定頁的備註儲存、模型讀取，以及直向／橫向／小螢幕的觸控捲動回歸均通過。模型對話使用真實服務；長模型清單的版面測試以模擬資料搭配 Chromium 觸控模擬驗證，未使用實體手機。測試套件數量可能重疊；回覆耗時是單次樣本，不能視為負載基準。

修正了 gateway 設定未沿用、啟動 PATH 代理指令遮蔽、無效的 daemon.name 設定、驗收錯誤狀態碼、重複建立驗收工作區，以及安裝資源錯誤缺乏診斷等問題。成功的新建置移除可重建的 `.next/cache`，原有可回復介面保留。

測試主機 E 因儲存空間不足，先清出空間（保留既有資料與備份），再完成相同公開版本安裝。官方 Paseo Web 實際選擇 Claude Code、Codex、Pi 的模型與支援的權限模式，三者均通過兩輪記憶回覆及重新載入，測試 agent 已歸檔。設定儲存、模型讀取及上述五種捲動案例也通過。容器重建及 daemon 重啟後可重新連線，原有登入／模型檔案、配對及兩個插件的初始化對話保留。

測試主機 E 在 15:45 UTC 的實測另外發現以下兩項部署限制；之後已擴充儲存空間、完成復原並恢復語音。以下保留當時的診斷紀錄：

- Paseo 預設會在啟動時下載本機語音模型，在儲存空間有限的主機上曾使可用空間降到近乎耗盡。當時將 `features.dictation.enabled` 與 `features.voiceMode.enabled` 設為 `false`，並清除本次安裝新增的兩個語音下載檔以回收空間。當時文字對話驗證通過；本機聽寫與語音模式暫停。上游下載行為見 [Paseo 語音文件](https://paseo.sh/docs/voice.md)。
- 容器重建時，新實例曾因儲存卷仍掛在原位置、無法同時掛載到新位置而啟動失敗。將該工作負載暫時固定在既有的掛載位置後，容器就緒並恢復服務；這項限制在後續復原後解除。

以上僅驗證列出的文字對話與 UI 路徑，未進行所有模型、長時間負載或完整故障切換測試。Relay 驗證記錄代表已完成的官方瀏覽器測試，並非即時連線保證。
