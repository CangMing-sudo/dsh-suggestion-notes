# 便签指令（suggestion-notes）

把任务过程中 AI 给出的**建议、方法、方案、步骤**存成一张张便签；之后在**左侧「便签」面板**里点「发送到会话」，它的内容就会**作为指令直接发给 AI**，不用再翻聊天记录复制粘贴。

## 安装

- **插件市场**：在 DSH 的「插件市场」里搜 **便签 / suggestion-notes**，点安装（已提交收录 PR）。
- **npm 直接装**：`npm i dsh-suggestion-notes`（已发布 https://www.npmjs.com/package/dsh-suggestion-notes），或对 AI 说一句「用 plugin_manager 安装 `dsh-suggestion-notes@latest`」，等价于
  ```
  plugin_manager install_bundle  target: "dsh-suggestion-notes@latest"
  ```
- **从文件装**：拿到 `.tgz` 后，「用 plugin_manager 把这个 tgz 装成插件：`<完整路径>`」。

装完**重启一次 DSH**（客户端 bundle 在页面加载时注入）。本版本在 DSH 桌面版 `@deepseek-ai/dsh-base 0.2.2-rc.5` 上开发并验证；需要宿主提供 `sidebar.panellist`、`main`、`conversation.composer.dock` 与 `conversation.chat.text-interaction` 四个槽位，槽位缺失时相应 UI 会静默不出现（不会崩）。

## 用起来是什么样

侧边栏「更多」里多一项 **便签**，点开是一个整页管理面板：

```
便签  共 3 条   [搜索标题、正文或标签]  新建便签  刷新
发送到 [当前会话（输入框） ▾]

示例：拆图方案        2026-12-12 20:28
把第二章第三节的整页图按 1/3 处横向拆成两张……
示例 拆图                     [发送到会话] [编辑] [删除]
```

- **卡片列表**：标题、时间、正文（4 行截断）、标签；顶部 `新建便签` / `刷新`，10 秒自动轮询文件变化。
- **选中聊天文字直接入库**：在会话里选中一段文字，浮动条上会多出一个 **「加入便签」** 胶囊，和内置的 **「引用文本」** 并排出现。点它就按选区存成一条便签（标题自动取首行前 24 字，标签为 `选区`），按钮会短暂变成「✓ 已加入便签」，选区自动取消，不用切页面。
  - 实现说明：DSH 的选区动作注册表（`uiConversation.interactions`）每次手势只放行**一个**插件的浮层，内置「引用」先注册先赢，所以这里没有去抢那个唯一名额，而是把自己的胶囊**停靠在它旁边**（读 `[data-text-interaction-surface]` 的位置，120ms 跟随），两条并存互不干扰。
- **发送到（目标会话）**：下拉里是**当前会话**加最近有标题的其它会话（运行中的会标「生成中」）。
  - 选「当前会话（输入框）」→ 走本地输入框通道：填进输入框并提交，排队 / 流式 / 权限和手打完全一致。
  - 选某个具体会话 → 走后端 `sessionController.prompt` 直接投递到那个会话，**不会切换你当前的页面**，也不受当前输入框状态影响。
  - 输入框里已有草稿、或当前正在生成时，本地通道改为**追加到输入框**并提示"按 Enter 发送"，不会吞掉你已经写的东西。
- **编辑 / 删除**（删除需在卡片上二次确认）。
- 记录便签主要交给 AI：它觉得某段建议值得留用时会调用 `suggestion_note` 工具存下来；你也可以直接说"把刚才那条建议存成便签"。

> 面板在 root scope，拿不到输入框动作，所以同时保留了一个**不可见的 composer bridge**（`conversation.composer.dock` 里的空座位），把 `setDraft` / `submit` 传到面板里；1.0.x 的"输入框下方横条"就是它变的，现在不显示任何东西。

## AI 侧的工具 `suggestion_note`

| action | 作用 |
| --- | --- |
| `save` | 存一条（body 必填，title 简短，tags 逗号分隔） |
| `list` | 列出全部（可带 query 过滤） |
| `get` | 取某条全文（需要 id） |
| `update` | 改标题/正文/标签（需要 id） |
| `delete` | 删除（需要 id） |

当你说"用便签里的拆图方案""按第 2 条便签做"时，AI 会先 `list` 定位、再 `get` 取全文，然后照做。

## 数据存在哪

```
<DSH_HOME>/plugin-data/suggestion-notes/notes.json
```

DSH_HOME 通常是 `C:\Users\<你>\.dsh`。文件很小（每条几十字节到几 KB），整份重写、原子替换，崩溃不会写坏。上限 200 条 / 单条 8000 字。

## 结构

| 文件 | 作用 |
| --- | --- |
| `index.js` | Host：`suggestion_note` 工具 + `/suggestion-notes/api/*` JSON 接口 + 存储 |
| `client.js` | 客户端：侧边栏图标 + 便签面板 + 隐形 composer bridge（浏览器 module loader 形态，无需构建） |
| `cordis.patch.yml` | 把本包插进 Loader 的补丁 |
| `locale/` | 插件详情的标题与一句话说明（zh / en） |
| `icon.svg` | 插件图标 |

## 开发与安装（本机踩坑记录）

**只从打包产物安装，不要把源码目录交给 `install_bundle`。** 直接装源码目录会以链接方式注册，Loader 因此从源码目录加载、解析不到 DSH 自带包（报 `Cannot find package '@deepseek-ai/dsh-tools'`）；更糟的是 `plugin_manager remove_bundle` 会把源码目录一起清空。

```bash
cd "D:/LiuKeBing/AI Work/dsh-plugins/suggestion-notes"
"C:/Program Files/nodejs/node.exe" "C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js" \
  pack --cache "D:/LiuKeBing/AI Work/.tmp-npmcache" --pack-destination ../_dist --silent
```

再把 `../_dist/local-suggestion-notes-<版本>.tgz` 交给 `plugin_manager` 的 `install_bundle`。之所以写全 node 路径 + `npm-cli.js` + 独立 `--cache`：`npm` 包装脚本遇到含空格路径会报 `'C:\Program' is not recognized`，而默认缓存目录在沙箱下不可写。

- 本插件**自包含**：Host 只依赖 `node:fs` / `node:path` / `node:os`，不 import `@deepseek-ai/dsh-tools`。
- 改完 `client.js` / `index.js` 后要重新 pack + install；已在运行的窗口仍持有旧代码（前端 bundle 和 Host 模块都在进程内），**重启 DSH 才会切到新版本**。
- `notes.json` 由 Host 缓存 + 文件 mtime 双重校验：外部改文件后，10 秒轮询会自动刷新面板；改版本前的老代码只有内存缓存，需重启。

## 卸载

```bash
dsh plugin remove suggestion-notes
```

（或在插件管理里禁用。）已存的便签文件不会被自动删除，可手动删目录。
