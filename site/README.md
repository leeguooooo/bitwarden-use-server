# 官网

```sh
node site/build.mjs                                   # dist/site，全站 noindex
SITE_ORIGIN=https://example.org node site/build.mjs   # 正式构建：canonical、hreflang、sitemap 和分享图用这个域名
```

纯 Node，没有依赖。还会读取 `ui/mark.svg`、`docs/vault.png` 和 `docs/mobile.png`。

- `words.mjs`：首页文案，三种语言的键必须一致。
- `docs.mjs`：安装、Android 下载、自托管、迁移、隐私五页。
- `android.json`：当前放出的 APK 的文件名、大小、SHA-256 和签名证书指纹。
- `draw.mjs`：全部插画。同一份图形输出页面里的 SVG 和 1200×630 的分享图 PNG。
- `style.css`、`main.js`：样式和互动。关掉 JS 也能读完整站。
- `build.mjs`：拼页面，生成 robots.txt、sitemap.xml、llms.txt、_headers，最后检查死链、重复 id 和表单控件，有问题就让构建失败。

`/` 是英文页，canonical 指向 `/en/`。`_headers` 是 Cloudflare 静态资源的格式，换别的托管要照着配。

## 发布 Android 安装包

APK 不进 Git。换版本时先核对签名和验收记录，更新 `android.json` 与 `docs.mjs` 三种语言里的版本、大小和两个校验值，再带上文件构建：

```sh
KEYTOMO_APK=path/to/KeyTomo.apk SITE_ORIGIN=https://keytomo.leeguoo.com node site/build.mjs
```

文件和 `android.json` 对不上时构建失败。不设 `KEYTOMO_APK` 时下载按钮换成「安装包还没有放上来」，部署前确认按钮在。Cloudflare 静态资源单个文件上限 25 MiB。

## 发布边界

`site/wrangler.json` 只发布 dist/site 静态目录，不引用密码库 Worker 的任何绑定和密钥。不要在官网配置中加入实际密码库域名、数据库、登录入口、导出文件或账户状态。部署前核对目标账户和 Worker 名，保留未配置 SITE_ORIGIN 时的 noindex 默认值。

在浏览器验收环境中设置 PLAYWRIGHT_MODULE 和 CHROME_BIN，使用与构建相同的 SITE_ORIGIN，运行 `node test/site-browser.mjs`。检查 18 个页面的语言链接、规范地址、分享图、结构化数据、独立资源、核心交互和多种宽度。上线后核验 sitemap.xml、robots.txt、llms.txt 与三语页面。通过这些检查不能保证搜索引擎已收录或 AI 服务会引用。
