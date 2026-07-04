# yunxiao-thoughts-dl

云效 Thoughts 知识库 Markdown 下载器。

## 使用

```bash
thoughts-dl <url> --ticket <login_aliyunid_ticket> -d download
```

`--ticket` 只会构造 `login_aliyunid_ticket=<value>` 请求头。调试时可使用 `--cookie <raw-cookie>`，但不建议保存完整 Cookie。

## 当前边界

- 下载用户已有权限访问的单个知识库。
- 输出本地 Markdown、正文图片、正文附件和目录索引。
- 支持断点续跑。
- 不下载外站 embed 内容。
- 不写入 Cookie、ticket、token、storage 字段或资源签名 URL。
