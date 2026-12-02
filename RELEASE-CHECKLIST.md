# 发布清单 · v2.1.0

无 VPN 环境下的发布流程。分三段：**本地打包 → npm 直连发布 → GitHub（或 Gitee）上线**。
每一条都能独立勾选，卡住时按「失败怎么办」那一行处理，不要跳步。

> 目标产物：npm 上可安装的 `dsh-poor-agent@2.1.0` + GitHub 仓库 `RedPig-yj/dsh-poor-agent` + Release（附 tgz）。

---

## 0. 发布前自查（10 分钟）

- [ ] 版本号统一为 `2.1.0`：与内部版本一致，不再维护 0.x 对外号
- [ ] 注意：npm 账号尚未注册成功，本清单第 2–3 节**暂缓执行**；本轮只做第 1 节本地打包校验
- [ ] `package.json` 的 `private` 已删掉（留着 `private: true` 会被 npm 拒绝发布）
- [ ] `name` 改成 `dsh-poor-agent`，且 `cordis.patch.yml` 里的插件行名与之一致 —— 见
      [CONTRIBUTING.md](CONTRIBUTING.md#发布产物与包名)
- [ ] `CHANGELOG.md` 顶部有 `## [2.1.0] - 2026-12-02`
- [ ] `LICENSE` 版权行为 `Copyright (c) 2026 RedPig-yj`
- [ ] 仓库里没有遗留的内部占位注释（`grep -rn "TODO" .` 只应命中设计性 TODO；发布前确认）
- [ ] 文档里没有本机路径、内部 profile 名、账号信息（`grep -rn "C:\\\\Users" .`）
- [ ] 测试全绿（见 [CONTRIBUTING.md](CONTRIBUTING.md#测试)），至少跑完 `validate` / `smoke` / `state` / `wake` / `store`
- [ ] `git status` 干净，没有 `*.bak-*`、`state.db`、`output/` 之类残留
- [ ] 记下 `git rev-parse --short HEAD`，写进发布备注

## 1. 本地打包校验

- [ ] Node ≥ 22.5：`node --version`
- [ ] 干跑打包，确认**只有白名单文件**进包：

      npm pack --dry-run

- [ ] 输出里应该只有：`index.js`、`client.js`、`cordis.patch.yml`、`locale/*.json`、`icon.svg`、`README.md`、`README.zh-CN.md`、`docs/ARCHITECTURE.md`、`package.json`、`LICENSE`
- [ ] 若出现 `test/`、`docs/`、运行时数据 → 回头改 `package.json` 的 `files`，不要靠 `.npmignore`
- [ ] 确认 `README.md`（英文）与 `README.zh-CN.md` 已经就位，`files` 里两个都加上
- [ ] 真打包留档：`npm pack` → 得到 `dsh-poor-agent-2.1.0.tgz`（Release 要挂它）

  > 失败怎么办：`npm pack --dry-run` 报 `EPERM`/`ENOENT` 多半是当前目录权限或 Node 版本过低；
  > 换到用户目录下重试，不要用管理员终端硬跑。

## 2. npm 登录与 2FA

- [ ] 确认走官方源（**不要**用国内镜像发布，镜像只读、不接受 publish）：

      npm config get registry
      # 期望：https://registry.npmjs.org/

      若不是：npm config set registry https://registry.npmjs.org/

- [ ] 登录：`npm login`（浏览器会打开 npm 页面；无 VPN 时若页面打不开，用 `npm login --auth-type=legacy` 走终端输入）
- [ ] 确认身份：`npm whoami` → 期望输出 `RedPig-yj`
- [ ] 确认包名没被占用：`npm view dsh-poor-agent version` → 期望 `404 Not Found`（已存在则先谈转让或改名）
- [ ] 账号已开 2FA（Authenticator 或安全密钥），**recovery codes 已离线保存**
- [ ] 发布时准备 OTP：`npm publish` 会提示输入 6 位码，或用 `--otp=123456`
- [ ] 确认没有在用 automation token 发布（automation token 会绕过 2FA，导致这次发布无二次验证）
- [ ] 确认仓库里**没有** `.npmrc` 含 `_authToken`（`.gitignore` 已挡 `.env`，`.npmrc` 请手动确认）

  > 失败怎么办：`EOTP` → 重新取一次码，注意 30 秒有效期；`E401` → `npm logout && npm login`；
  > `E403` → 看是否包名被占、或账号未验证邮箱。

## 3. 发布到 npm

- [ ] 首次公开发布（作用域包才需要 `--access public`，无作用域可省）：

      npm publish --otp=<6位码>

- [ ] 校验版本与 dist-tag：

      npm view dsh-poor-agent version
      npm view dsh-poor-agent dist-tags

- [ ] 校验 tarball 内容（应只有白名单文件）：

      npm view dsh-poor-agent dist.tarball
      # 下载后 tar -tzf 检查

- [ ] 在**干净**的 DSH profile 里装一次（见第 5 节），确认能加载

  > 失败怎么办：
  > - `402 Payment Required` → 包名/作用域需要付费命名空间，改无作用域名或换名；
  > - 网络超时（无 VPN 常见）→ `npm publish --fetch-timeout=120000 --fetch-retries=5`，仍失败就换时段重试，**不要**换镜像；
  > - 发错内容 → 24 小时内 `npm unpublish dsh-poor-agent@2.1.0`，超过 24 小时改用 `npm deprecate` + 发 `2.1.1`。

## 4. 上线 GitHub（路径 A）或 Gitee 镜像（路径 B）

两条路径二选一；A 是主路径，B 用于国内访问或纯网页操作。

### 路径 A：GitHub 网页上传（无需本地 git）

- [ ] 新建仓库：`RedPig-yj/dsh-poor-agent`，Public，**不要**勾选自动生成 README/.gitignore/License（会和本地文件冲突）
- [ ] 网页「Add file → Upload files」，把以下文件/目录拖进去：
      `README.md`、`README.zh-CN.md`、`CONTRIBUTING.md`、`CHANGELOG.md`、`SECURITY.md`、
      `CODE_OF_CONDUCT.md`、`LICENSE`、`.gitignore`、`.github/`、`RELEASE-CHECKLIST.md`、
      `index.js`、`client.js`、`cordis.patch.yml`、`package.json`、`locale/`、`docs/`、`test/`、`icon.svg`
- [ ] 提交信息：`feat: sync Poor Agent 2.1 source (markdown rendering) into open-source release`
- [ ] 确认 `.github/ISSUE_TEMPLATE/` 与 `PULL_REQUEST_TEMPLATE.md` 上传成功（网页上传对隐藏目录偶尔丢文件，逐个核对）
- [ ] 确认仓库首页渲染正常：README 里的相对链接（`CONTRIBUTING.md`、`docs/ARCHITECTURE.md`）能点开
- [ ] 打 tag：Releases → Draft a new release → tag `v2.1.0` → target 选 `main`
- [ ] 标题：`Poor Agent v2.1.0`；说明直接粘 `CHANGELOG.md` 的 `## [2.1.0]` 段
- [ ] 附件上传 `dsh-poor-agent-2.1.0.tgz`（第 1 节产物）
- [ ] 勾选 `Set as the latest release` → Publish release
- [ ] 仓库 Settings → Security → 确认 Private vulnerability reporting 已开启（SECURITY.md 指向的入口依赖它）

  > 失败怎么办：单个文件 >25MB 会被网页拒绝（本项目不会）；拖拽整个目录失败的，先在本地压缩成 zip 再逐个解压上传，或用路径 B 的 git 方式。

### 路径 B：Gitee 镜像

- [ ] 在 Gitee 建同名公开仓库 `dsh-poor-agent`（需实名认证才能公开）
- [ ] 优先用 Gitee「从 GitHub 导入仓库」入口同步（省去重复上传）
- [ ] 若导入入口不可用：本地 `git remote add gitee <仓库地址>` → `git push gitee main --tags`
- [ ] Gitee 侧创建 `v2.1.0` 发行版，说明与 GitHub Release 保持一致，附件同样挂 tgz
- [ ] 在两个 README 顶部互相注明镜像地址（可选，但建议写清「以 GitHub 为准」）

## 5. 发布后验证（必做，20 分钟）

- [ ] 换一个干净 profile（或用另一台机器）：插件管理器搜 `dsh-poor-agent` → 安装 → 重启 DSH → 刷新页面
- [ ] 自检四步全过：侧栏出现 Poor Agent；Router 预设可选；状态接口正常；重启不丢界面
- [ ] 冒烟一条真实链路：建 1 张工单 → Worker 跑完 → 结果回流到 Router → 工单变 `done`
- [ ] 验证失败路径：故意让 Worker 失败一次 → 工单变 `failed` → `ticket_retry` 能重开（第 2 次尝试）
- [ ] 卸载验证：插件管理器卸载 → 重启 → 前台不再出现；`~/.dsh/super-agent` 数据仍在（说明清理方式在 FAQ）
- [ ] `npm view dsh-poor-agent` 的 README 渲染正常（npm 页面用的是包内 `README.md`，不是 GitHub 上的）
- [ ] 把本次发布备注（tag、commit、npm 版本、验证人）记进 CHANGELOG 或 Release 说明

## 6. 回滚预案

- [ ] 24 小时内发现严重问题：`npm unpublish dsh-poor-agent@2.1.0 --force`（同版本号不可再发，需改版本）
- [ ] 超过 24 小时：`npm deprecate dsh-poor-agent@2.1.0 "存在严重问题，请升级到 2.1.1"` → 立刻发补丁版
- [ ] GitHub Release：编辑为 Pre-release 或删除 tag（`git push --delete origin v2.1.0`）
- [ ] 在 issue 置顶说明影响范围与绕过方式

## 7. 发布后 24 小时

- [ ] 关注 issue 与 Security Advisory 通知
- [ ] 确认 `README` 里的 GitHub 链接全部可达（含 `#faq`、`#installation` 锚点）
- [ ] 把仓库 About 填好：描述用一句话定位、Topics 加 `dsh`、`dsh-plugin`、`agent-orchestration`、`multi-agent`
- [ ] 需要的话发一条发布说明（X / 掘金 / V2EX 任选），文末统一指回仓库
