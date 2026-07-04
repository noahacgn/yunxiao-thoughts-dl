# yunxiao-thoughts-dl

云效 Thoughts 知识库 Markdown 下载器。首版输入一个 Thoughts 知识库、文档、文件夹或文件 URL，解析其中的 `workspaceId` 后下载整个知识库。

## 安装与构建

```bash
pnpm install
pnpm build
```

本项目要求 Node.js `>=20`。本地开发可直接运行：

```bash
pnpm exec thoughts-dl <url> --ticket <login_aliyunid_ticket>
```

## CLI

```bash
thoughts-dl <url> --ticket <login_aliyunid_ticket> [-d download] [--ignore-assets] [--concurrency 3] [--resource-concurrency 2] [--retry 3]
thoughts-dl <url> --cookie <raw-cookie> [-d download]
```

参数说明：

- `<url>` 支持 `https://thoughts.aliyun.com/workspaces/{workspaceId}`、`/workspaces/{workspaceId}/docs/{documentId}`、`/workspaces/{workspaceId}/folders/{folderId}`、`/workspaces/{workspaceId}/files/{fileId}`，以及携带 `workspaceId` 查询参数的 `/docs/{documentId}`、`/folders/{folderId}`、`/files/{fileId}`。首版统一下载整个 workspace。
- `--ticket` 是推荐鉴权方式，只会构造 `login_aliyunid_ticket=<value>` 请求头。
- `--cookie` 仅用于调试兜底，不建议保存完整 Cookie。
- `-d, --dist-dir` 指定输出根目录，默认 `download`。
- `--ignore-assets` 跳过图片和附件下载，Markdown 中写入“资源未下载”文本。
- `--concurrency` 控制文档并发，默认 `3`。
- `--resource-concurrency` 控制全局资源下载并发，默认 `2`。
- `--retry` 控制资源下载失败后的重试次数，默认 `3`。

## 输出

输出目录为：

```text
<dist-dir>/<知识库名称>/
```

目录规则：

- folder 节点输出为目录。
- 无子节点 document 输出为 `标题.md`。
- 有子节点 document 输出为 `标题/index.md`，子节点放在同名目录下。
- 同目录重名会追加 `-2`、`-3` 后缀。
- Windows 非法路径字符会替换为空格；空标题使用节点 ID。

资源规则：

- 正文图片和附件下载到文档旁的 `assets/{documentId}/`。
- Markdown 只写本地相对路径，不写远程签名 URL。
- 文件名格式为 `0001-<原文件名或 URL basename>.<扩展名>`。
- 扩展名从原文件名、URL path 和 MIME type 推断。

根目录会生成 `index.md` 作为知识库目录页；`progress.json` 记录断点续跑状态。

## 断点续跑

成功写出 Markdown 且资源下载完成后，文档才会标记为 completed。重跑时：

- completed 且本地 Markdown 仍存在的文档会跳过。
- 失败文档会重新拉取 sections 和资源 URL。
- 资源失败会让该文档标记失败，但不会把签名 URL 写入 Markdown 或 `progress.json`。

## 错误语义

- 401：提示 `login_aliyunid_ticket` 失效或当前账号无权限。
- 404 workspace：提示知识库不存在或无权限。
- 404 document sections：记录该文档失败，继续处理其他文档。
- 资源下载失败：记录该文档失败，重跑时重试。

## Markdown 覆盖范围

已实现块类型：

- `paragraph`
- `header-one`、`header-two`、`header-three`
- `unordered-list-wrapper`、`ordered-list-wrapper`
- `blockquote-wrapper`
- `code-wrapper`
- `table`
- `image`
- `attachment`
- `embed`
- `relation`
- `hr`

未知块会输出 HTML 注释 `<!-- unsupported thoughts block: type -->`，并记录 warning。

行内样式支持：

- `LINK`
- `BOLD`
- `ITALIC`
- `STRIKETHROUGH`
- `CODE`

`COLOR_*`、`BACKGROUND_*`、`UNDERLINE` 会忽略视觉样式。

## 安全边界

工具只读取当前账号已有权限访问的内容，不绕过登录、不破解权限。以下内容不会写入输出文件：

- 完整 Cookie
- ticket 原值
- `TEAMBITION_SESSIONID`
- `token`、`storage` 对象
- 带 `Signature`、`token` 等查询参数的资源 URL

## 开发检查

```bash
pnpm lint
pnpm test
pnpm build
```
