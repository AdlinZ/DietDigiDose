# 私人食谱的公开链接导入

默认关闭。服务端环境变量 `RECIPE_IMPORT_PUBLIC_PINS` 是精确 URL 到单个公网 IPv4 的 JSON 对象。空值或 `{}` 不允许任何来源。只有在管理员确认公开访问、内容使用授权和目标地址后才能设置。没有预置站点。

仅接受小写 HTTPS 域名、默认端口 443 以及 `/recipes/<slug>.json`。slug 为 1 至 96 个小写字母、数字、下划线或短横线。DNS 所有答案都必须等于批准地址。地址变动、双栈、重定向、查询参数、凭据、登录页、压缩响应和其他内容均不支持。单次读取上限为 64 KiB，含 DNS 在内最多等待 4.5 秒。生产环境还应通过出口策略限制可达公网目标。

响应必须是 UTF-8 的 application/json 或 application/ld+json，顶层为单个 Schema.org Recipe，包含 name、recipeIngredient 字符串数组、recipeInstructions 字符串或 HowToStep 数组。食材可用中文或英文冒号分隔名称与原始用量，没有分隔符时保留整行，等待核对。未知的份数、用时和营养不填。不会读取 HTML、脚本、上下文 URL、图片或其他媒体，不调用通用 Fetch、Search 或模型。

可用 server/test/recipeImport.test.ts 和 helpers/recipeLinkFixture.ts 验证。测试仅使用替换后的 DNS 和 HTTPS 传输，示例域名及地址不是生产配置。确认后仅保存私人食谱和来源 URL。
