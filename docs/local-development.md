# 本機開發與驗證環境

照這份文件做，可以在自己的電腦上跑起完整的報名系統，裡面有一個示範活動、各種權限的帳號和幾筆報名紀錄。全部都是虛構資料，不需要任何正式環境的憑證，也不會真的寄信或發簡訊。

## 需要先安裝

- Node.js 26.12.1（和 `Dockerfile.backend` 相同）
- pnpm 12.3.4（和根目錄 `package.json` 的 `packageManager` 相同）：`npm install -g pnpm@12.3.4`
- Docker，用來執行 PostgreSQL 和 Redis
- GitHub CLI（`gh`），只有要 checkout PR 時才需要

## 從零開始

在乾淨的 checkout 根目錄執行：

```bash
pnpm install
docker compose -f compose.dev.yaml up -d --wait   # PostgreSQL 在 54320、Redis 在 63790，只有本機連得到
pnpm --filter backend dev:env                     # 建立 backend/.env 和 frontend/.env.local；已經存在的檔案不會被覆蓋
pnpm --filter backend dev:db sitcontix_dev        # 建立資料庫並放入測試資料，約 20 秒
pnpm dev                                          # 前端 http://localhost:4322 ，後端 http://localhost:3000
```

打開 <http://localhost:4322/zh-Hant/sitcon-demo> 就會看到示範活動。

網站的 Google Tag Manager 是寫死在程式裡的，在本機開頁面也會把瀏覽紀錄送到正式的分析工具。請用會擋追蹤的瀏覽器或擴充功能操作，不要讓測試的瀏覽混進正式數據。

`next dev` 會自動產生 `frontend/AGENTS.md`，不要 commit。

`dev:db` 每次執行都會**刪除並重建**你指定的那個資料庫，所以測試資料弄亂時再跑一次就會恢復。執行中的後端不用手動重開，等幾秒再重新整理網頁就好。

切換分支之後，請執行下面三行再啟動。lockfile 沒有變動時，`pnpm install` 會直接結束，不會重新產生 `types/dist` 和 Prisma Client，前後端就會繼續用上一個分支的版本：

```bash
pnpm install
pnpm --filter types build
pnpm --filter backend exec prisma generate
```

## 登入

本機不會寄登入信。開另一個終端機，用 `dev:login` 取得登入連結，再用瀏覽器打開：

```bash
pnpm --filter backend dev:login admin@example.com
```

這個連結和使用者信中收到的是同一種，走同一個驗證流程；只能用一次，15 分鐘後失效。要同時登入兩個帳號，請用無痕視窗或另一個瀏覽器。

登入頁的表單也可以操作到送出為止，但因為本機沒有設定寄信服務，最後會顯示寄送失敗，這是正常的。

### 帳號

| 帳號                       | 身分       | 狀態                                                                          |
| -------------------------- | ---------- | ----------------------------------------------------------------------------- |
| `admin@example.com`        | 管理員     | 所有權限                                                                      |
| `user-manager@example.com` | 自訂角色   | 只能檢視與修改使用者                                                          |
| `event-admin@example.com`  | 活動管理員 | 只能管理示範活動                                                              |
| `event-staff@example.com`  | 自訂角色   | 只能檢視示範活動和它的報名，以及推薦碼                                        |
| `alice@example.com`        | 一般使用者 | 已完成報名，推薦碼 `ALICE1`。報名時用了 Dave 的 `DAVE01`                      |
| `bob@example.com`          | 一般使用者 | 用 `ALICE1` 完成報名，還沒有自己的推薦碼                                      |
| `carol@example.com`        | 一般使用者 | 用 `ALICE1` 報名後取消，所以不算在 Alice 的推薦人數裡                         |
| `dave@example.com`         | 一般使用者 | 取消後重新報名，兩筆報名各有一組推薦碼：`DAVE01`（已取消）和 `DAVE02`（有效） |
| `erin@example.com`         | 一般使用者 | 只有帳號，還沒有報名                                                          |

邀請票的邀請碼是 `DEMO-INVITE`，可以用 20 次，已經用掉 3 次。

## 切換「尚未開放」和「已開放索票」

測試資料的日期以執行 `dev:db` 的時間推算。預設邀請票已經開放，一般票和學生票 30 天後才開放。

- 要直接從「已開放」的狀態開始，重建時加上 `--sale-open`：

  ```bash
  pnpm --filter backend dev:db sitcontix_dev --sale-open
  ```

- 要保留現有資料、只改開放時間，用 `admin@example.com` 登入，到後台的「票種管理」按該票種的鉛筆圖示，把「開始時間」改成過去的時間並儲存。

## 手機驗證

登入後打開 <http://localhost:4322/zh-Hant/verify> 就是手機驗證頁。簡訊會送到本機的假簡訊服務，請開另一個終端機執行它，驗證碼會直接印在畫面上：

```bash
pnpm --filter backend dev:sms
```

手機號碼隨便填一個 `09` 開頭的十位數字就可以。

登入頁和手機驗證頁的 Turnstile 用的是 Cloudflare 公開的測試金鑰，會自動通過，並顯示一行紅色的測試用提示。這個元件要從 Cloudflare 載入，所以需要能上網。

## 驗證包含 migration 的 PR

後端用 `pnpm dev` 啟動時，會用 `prisma db push` 直接把資料庫改成新的樣子，**不會執行 migration 裡轉換舊資料的 SQL**。正式站執行的則是 `prisma migrate deploy`。所以要先用 `main` 建立舊的資料庫和資料，再切到 PR 執行 migration，最後才啟動：

```bash
git switch main && git pull
pnpm install
pnpm --filter types build
pnpm --filter backend dev:db sitcontix_dev             # 舊的資料表、舊格式的資料

gh pr checkout <PR 編號> -R sitcon-tw/tickets
pnpm install
pnpm --filter types build
pnpm --filter backend exec prisma generate
pnpm --filter backend exec prisma migrate deploy       # 只會執行這個 PR 新增的 migration
pnpm dev
```

不要在切到 PR 之後才執行 `dev:db`：它會直接建出新的資料表，並把 PR 的 migration 標記成已經執行過，就測不到資料轉換了。

正式站的 migration 紀錄不完整，第一個 migration 就假設資料表已經存在，所以在空的資料庫上直接執行 `prisma migrate deploy` 一定會失敗。`dev:db` 會重現正式站的狀況：先用 `prisma db push` 建表，再用 `backend/scripts/db-baseline.ts` 把當時已有的 migration 標記成已套用。

## 驗證還沒有這套工具的分支

分支如果是在這套工具合併之前切出來的，就沒有 `compose.dev.yaml` 和 `dev:*` 指令。這時準備兩份 checkout：`tickets-dev` 有這套工具，只負責資料庫、測試資料和登入連結；`tickets-review` 是要驗證的分支，負責執行前後端。

```bash
# tickets-dev：第一次使用時先照「從零開始」做到 dev:env。資料庫名稱要和 backend/.env 相同
cd tickets-dev
pnpm --filter backend dev:db sitcontix_dev

# tickets-review：要驗證的 PR，和 tickets-dev 放在同一層
cd ..
git clone https://github.com/sitcon-tw/tickets.git tickets-review
cd tickets-review
gh pr checkout <PR 編號> -R sitcon-tw/tickets
pnpm install
cp ../tickets-dev/backend/.env backend/.env
cp ../tickets-dev/frontend/.env.local frontend/.env.local
pnpm --filter backend exec prisma migrate deploy       # PR 有 migration 時才有作用，沒有時不會改變資料庫
pnpm dev
```

`dev:login` 和 `dev:sms` 都在 `tickets-dev` 執行。兩份 checkout 用相同的連接埠，所以同一時間只能啟動其中一份的 `pnpm dev`。

想讓不同 PR 各用自己的資料庫，把兩邊 `backend/.env` 的 `POSTGRES_URI` 最後面的資料庫名稱一起改掉，再用新的名稱執行 `dev:db`。

## 執行自動檢查

```bash
pnpm check-format
pnpm lint
pnpm --filter types test
pnpm --filter backend type-check
pnpm --filter frontend build
```

後端測試會寫入和刪除資料，所以只接受名稱以 `_test` 結尾的本機資料庫：

```bash
export POSTGRES_URI=postgresql://sitcontix:sitcontix@127.0.0.1:54320/sitcontix_test
export BETTER_AUTH_SECRET=local-test
pnpm --filter backend exec prisma db push
pnpm --filter backend test
unset POSTGRES_URI BETTER_AUTH_SECRET
```

## 安全限制

`dev:db`、`dev:login` 和 seed 只會對本機資料庫執行。`NODE_ENV` 是 `production`，或 `POSTGRES_URI` 的主機不是 `localhost`、`127.0.0.1`、`[::1]` 時，會在連線之前就停止。

它只看連線字串，分辨不出透過 SSH 通道或 port forwarding 接到本機的遠端資料庫。開著這類連線時不要執行這些指令。

## 清除環境

```bash
docker compose -f compose.dev.yaml down -v             # 停止服務，並刪除所有本機測試資料庫
rm backend/.env frontend/.env.local
```
