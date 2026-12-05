# Agent Connect × Antigravity 候選研究

基準為 Agent Connect `0.1.28` commit `5f93b865a63a64bbacbdd9a0401c96575d726111`、原生包 `0.2.17` 和固定 `@getpaseo/{cli,server,plugin,protocol}@0.18.1`。這份候選不安裝 agy、不搬移 Google 登入、不修改現有 daemon 或機器；登入、驗證與部署由整合方完成。

## 上游實際邊界

Paseo 標籤 `v0.18.1` commit `d3f4161cb60f5eda671e9f7ab6063aed351d8948` 和實際 npm server tarball 都內建 `antigravity-provider`。兩份 `server/provider.ts` 的 SHA-256 同為 `79e4e4a1a8ee943d2b48d8cdc95611507585a34476afeb4973d4d0a608b449c1`。官方 server 0.18.1 tarball 的 SHA-256 為 `7d1ece69c140a739a13b59cf8d367d8852d2d08a6f2abbfc31e2a2cbe32bc403`，其 npm integrity 與本 repo 固定 lock 一致。provider 預設命令為 `agy acp`，檢查最低 `agy 1.5.1`，而不是 Gemini CLI 或 Google API 的代用實作。它有真正的 ACP 事件、模式及模型清單；不能由 CLI 版本推論登入或模型回合成功。

上游 provider 在 0.18.1 設定 `autoAcceptMode.default: true`。在未指定模式的 session，SDK 選 `full-access`，對符合條件的 allow-once 權限請求自行核准；這份版本的命令本身**沒有**附加 `--dangerously-skip-permissions`。某些舊版上游總覽仍描述該旗標和只有 Full access，不能套用到此固定版本。明確選 `default` 會讓 ACP 權限請求進入 Paseo 的 permission 事件，是否提示仍取決於使用者既有 agy 設定與 permission rules。[Google 官方 ACP 文件](https://antigravity.google/docs/ide/extensions/acp/)明確說明一般模式會顯示 Allow/Deny，跳過提示是另外的旗標；[Paseo 官方 Antigravity 文件](https://paseo.sh/docs/supported-providers/antigravity)列出各模式且標示 Full access 為預設。

Paseo 0.18.1 的 `daemon.agentProfiles` 可定義 `provider: "antigravity"` 和 `modeId: "default"`，但只有使用該 profile 建立 agent 才套用；目前檢視的 provider override schema 沒有全域預設 mode 欄位。SDK 的 `config.mode` 可逐個 session 明確設定。**不可把 profile 或本候選 API 的預設行為當作所有 Web、Smart、排程、第三方 SDK 入口的全域安全預設。** 官方 Paseo web 以及其他客戶端若不傳 mode，仍走上游 Full access；使用者須明確選 Default，其他客戶端的 picker 與提示需各自驗證。未經使用者指示不切換既有對話模式、permission rules 或使用者檔案。

## 本候選做了什麼

- `agy --version` 只做診斷，缺少或低於 1.5.1 時標示狀態，不安裝、不更新、不讀取憑證、不依此聲稱已登入。`agents.providers.antigravity` 若已有 command、env、啟用狀態或其他設定，保持原樣；實際的 daemon PATH／使用者 command override 才決定上游能否找到 agy。
- Pi Web Agent Connect 設定提供 Antigravity 狀態及模型讀取，顯示上游 Full access 預設警示。候選的 `createChat` 和明確指定 Antigravity 的 acceptance，沒有傳 mode 時使用 `default`；CLI 沒提供 `default` 時失敗而不降級到 Full access。既有三個 provider 的整體 health／預設 acceptance 不因 optional agy 缺席而失敗。官方 Paseo、Woowtech Smart、Apporo Smart 的實際建立對話畫面不受此 API 保護。
- Paseo daemon 由 Pi Web 的環境啟動，`HOME`、PATH 與 Pi data 遵照原本安裝模式；必須檢查 daemon 最終環境是否指向使用者的 agy 登入和 native wrapper。使用者自行完成官方 Google 登入，不能以登入檔存在就宣稱已驗證。
- ACP 的 `session/new` 可傳 stdio MCP server，測試已核對轉換；這不證明 agy 實際已連上 Pi bridge 或能執行工具。native agy wrapper 可在啟動前以實際 HOME、工作區與適用的 gemini dir 呼叫 shared-runtime `sync-antigravity`。Omnigent 的 per-session `--gemini_dir` 與 Paseo 的一般 `agy acp` 路徑不同；不得裝兩套 Omnigent patch／wrapper。Pi skills、Pi global MCP、OAuth、權限與動態重載仍須在各目標環境以真正 agy 驗收。

## 相容及驗證

候選只修改 `pi-paseo-plugin` 的 host API／Pi Web adapter，沒有升級 Paseo daemon 或修改其內建 provider。原生版 Omnigent `0.3.43` 的 `combined.adapter-meta.json` 固定 Agent Connect `0.1.28` 和舊 adapter hash；本候選是另一版本及新 hash，**不能直接塞進既有原生包**。整合方必須協同更新 Omnigent 的 combined adapter、版本／hash pin、原生 prebuilt binding 與測試後，才能建構候選；保留舊 runtime 與明確回退路徑。其他 Smart 前端是否顯示動態 provider、支援 ACP permission prompt 和模式選擇，也要各自驗收；Paseo daemon 版本本身不能證明前端支援。

目前測試是隔離目錄中的 provider、ACP SDK、Pi Web route／狀態 UI 與測試替身；替身沒有 Google 登入、模型呼叫或真實外部工具。最終驗收至少需要：實際登入的 agy 1.5.1+、Gemini 模型清單、新回合及續聊、Default Allow/Deny（並核對未傳危險旗標）、選用 Full access 的明確行為、Pi bridge 無副作用工具與 skill、不同 HOME／session-home、workspace 和重啟後重載、目標 Web／手機客戶端。除明確授權的測試外不得改動既有使用者的登入或運行中的服務。
