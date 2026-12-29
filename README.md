# Literature Search JS · 中英文文献检索

A dependency-free JavaScript module for searching local paper metadata. Combine field filters, Boolean queries and topic aliases, then merge duplicate records by ID or DOI.

这个模块从科研情报系统中独立出来。把题名、摘要等元数据传给它，就能在本机筛选、去重和排序。示例只使用虚构条目，不需要联网、数据库或 API 密钥。

## 运行第一个查询

使用 Node.js 20 或更高版本。下载代码后在项目目录执行以下命令，无须安装依赖。

```sh
node example.cjs
node example.cjs "遥感 AND NOT title:ice"
node --test search.test.cjs
```

默认查询 `遥感 AND topic:水域 NOT 医学` 只返回 `Mapping urban wetlands`。其中「遥感」可匹配 `remote sensing`，「水域」由示例词典映射到水体主题。

## 在自己的项目中使用

```js
const { createIndex } = require('./search-engine.js');
const index = createIndex({
  papers: [
    { id: 'p1', title: 'Urban rivers', abstract: 'Remote sensing of rivers' },
    { id: 'p2', title: 'Forest inventory' }
  ]
});

const { test, terms } = index.compile('遥感 AND title:rivers');
const titles = index.records.filter(test)
  .sort((a, b) => index.rank(b, terms) - index.rank(a, terms))
  .map(record => record.p.title);
console.log(titles); // [ 'Urban rivers' ]
```

浏览器可用普通 `<script src="search-engine.js"></script>` 加载，随后调用 `createIndex`。

| 检索式 | 含义 |
| --- | --- |
| `title:"urban rivers"` | 在规范化后的题名中匹配完整短语 |
| `遥感 (rivers OR glacier)` | 空格表示 AND，括号内任一词命中即可 |
| `author:"Example A" NOT 医学` | 限定作者并排除医学相关条目 |
| `topic:水域` | 只匹配已配置的主题或别名，详见 [example.cjs](example.cjs) |
| `-title:ice` | 排除题名中包含 ice 的条目 |

逻辑运算符使用大写，按 `NOT`、`AND`、`OR` 的顺序结合。还可用 `abstract`、`venue`、`keyword`、`institution` 和 `id` 字段。空查询返回全部记录。查询上限为 2000 个字符、160 个词法单元。括号、引号或主题有误时，`compile` 会抛出异常。

## 数据约定

- 每条记录必须有非空字符串 `id`。`doi`、`title`、`abstract` 和 `venue` 为可选字符串，`authors`、`keywords`、`topics`、`institutions` 为可选字符串数组。
- `createIndex(data, network, additions, overrides)` 从 `data.papers`、`network.items` 和 `additions` 依次读入记录，三个集合均可省略。`index.add(paper, 'import')` 可继续添加条目。
- 相同 ID 或规范化 DOI 的条目保留第一条的主体信息，并合并来源及引用关系。若同一输入的 ID 与 DOI 指向两条不同的既有记录，模块会拒绝合并。
- `data.taxonomy.topics` 可定义 `id`、`name`、`aliases` 与 `patterns`。例如 `[['water', 'mapping'], ['wetlands']]` 表示同时出现 water 与 mapping，或出现 wetlands。内置中英文对照仅覆盖部分遥感术语。新领域建议自建主题词典。
- 兼容原监测系统的 `data.config.directions` 首项为基础集合，后续项用于配置主题。`overrides` 按规范化 DOI 或记录 ID 覆盖主题标签。`compile` 返回的 `oa`、`cr` 是供外部检索参考的文本，使用前需核对目标平台的语法。

## 范围与许可

检索在内存中逐条匹配，排序使用题名、关键词和作者等字段的启发式权重。仓库仅包含检索模块、示例和测试，未附带文献库、采集器或在线服务。

代码按 [MIT](LICENSE) 许可发布。`package.json` 的 `private` 选项用于防止误发到 npm。
