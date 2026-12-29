'use strict';

function createIndex(data = {}, network = {}, additions = [], overrides = {}) {
  const normalize = x => String(x ?? '').normalize('NFKC').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const doi = p => String(p.doi || '').trim().toLowerCase()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//, '');
  const key = p => doi(p) || p.id;
  const seedNames = new Map((data.seeds ?? []).filter(s => s.verified_id).map(s => [s.verified_id, s.short]));

  // The first direction is reserved for the base collection.
  const monitors = new Map((data.config?.directions ?? []).slice(1).map(d => [d.id, d]));
  const topics = (data.taxonomy?.topics ?? []).map(t => ({ aliases: [], patterns: [], ...t }));
  const groups = data.taxonomy?.groups ?? [];
  const byTopic = new Map(topics.map(t => [t.id, t]));
  for (const [id, d] of monitors) {
    let t = byTopic.get(id);
    if (!t) {
      t = {
        id, group: d.group || groups[0]?.id || 'default', name: d.name, aliases: [], patterns: [],
        description: '自定义方向。采集标签由已成功执行的监测式提供。',
      };
      topics.push(t);
      byTopic.set(id, t);
    }
    t.priority = d.priority;
    t.terms = d.terms;
    if (d.group) t.group = d.group;
    if (d.name !== t.name) t.aliases = [...t.aliases, t.name];
    t.name = d.name;
  }

  const alias = new Map();
  const patterns = new Map();
  for (const t of topics) {
    t.searchNames = [...new Set([t.name, ...t.aliases, t.id].map(normalize))];
    for (const a of t.searchNames) {
      if (!alias.has(a)) alias.set(a, []);
      alias.get(a).push(t.id);
    }
    for (const terms of t.patterns) {
      const parts = terms.map(normalize);
      const first = parts[0].split(' ')[0];
      if (!patterns.has(first)) patterns.set(first, []);
      patterns.get(first).push({ id: t.id, parts });
    }
  }

  const general = {
    '分割': ['seg', 'ov', 'instance', 'structure', 'rseg'],
    '分类': ['landcover', 'urban', 'trees'],
    '图模型': ['gnn', 'hyper', 'graphfm'],
    '泛化': ['dg', 'crosscity'],
    '跨域': ['dg', 'crosscity', 'adapt'],
    '先验': ['prior', 'structure'],
    '蓝绿灰景观精细分类': ['bgg'],
    '城市蓝绿灰景观精细分类': ['bgg'],
  };
  // A built-in label and a user's alias may refer to different topics.
  for (const [name, topicIds] of Object.entries(general)) {
    const merged = new Set(alias.get(name));
    for (const id of topicIds) {
      if (byTopic.has(id)) merged.add(id);
    }
    if (merged.size) alias.set(name, [...merged]);
  }

  const records = [];
  const ids = new Map();
  const dois = new Map();

  function tag(p) {
    const fields = [p.title, p.abstract, ...(p.keywords || [])]
      .filter(Boolean).map(x => ' ' + normalize(x) + ' ');
    const words = new Set(fields.join(' ').split(' '));
    const hits = Object.create(null);
    for (const w of words) {
      for (const { id, parts } of patterns.get(w) || []) {
        if (!hits[id] && parts.every(part => fields.some(f => f.includes(' ' + part + ' ')))) {
          hits[id] = parts;
        }
      }
    }
    const labels = new Set([...Object.keys(hits), ...(p.directions || []).filter(i => byTopic.has(i))]);
    for (const [id, ok] of Object.entries(overrides[key(p)] || {})) {
      if (!byTopic.has(id)) continue;
      if (ok) labels.add(id);
      else labels.delete(id);
    }
    return { labels, hits };
  }

  function add(p, source) {
    if (typeof p?.id !== 'string' || !p.id.trim()) {
      throw new TypeError('每条文献的 id 必须是非空字符串。');
    }
    const normalizedDoi = doi(p);
    const byId = ids.get(p.id);
    const byDoi = dois.get(normalizedDoi);
    if (byId && byDoi && byId !== byDoi) {
      throw new Error('文献 id 与 DOI 分别指向两条已有记录。');
    }
    let r = byId || byDoi;
    if (!r) {
      const seed = seedNames.get(p.id) || '';
      const f = {
        title: normalize(p.title),
        abstract: normalize(p.abstract),
        author: normalize((p.authors || []).join(' ')),
        venue: normalize(p.venue),
        keyword: normalize([...(p.keywords || []), ...(p.topics || [])].join(' ')),
        id: normalize([seed, p.short, p.doi, p.id, p.url].join(' ')),
        institution: normalize(p.institutions?.join(' ')),
      };
      r = {
        p, seed, f, all: Object.values(f).join(' | '), ...tag(p),
        sources: new Set(), citing: [], citedBy: [],
      };
      records.push(r);
    }
    ids.set(p.id, r);
    if (normalizedDoi) dois.set(normalizedDoi, r);
    r.sources.add(source);
    r.citing = [...new Set(r.citing.concat(p.citesSeeds || []))];
    r.citedBy = [...new Set(r.citedBy.concat(p.citedBySeeds || []))];
    if (p.archive) r.archive = p.archive;
    return r;
  }

  (data.papers ?? []).forEach(p => add(p, 'sample'));
  (network.items ?? []).forEach(p => add(p, 'network'));
  additions.forEach(p => add(p, 'import'));

  function match(id, r, mode) {
    if (mode === 'rules') return !!r.hits[id];
    if (mode === 'sample') return r.p.directions?.includes(id);
    return r.labels.has(id);
  }

  function suggest(q) {
    const s = normalize(q);
    return topics
      .filter(t => !s || t.searchNames.some(x => x.includes(s)) || normalize(t.description).includes(s))
      .sort((a, b) => Number(b.searchNames.includes(s)) - Number(a.searchNames.includes(s)));
  }

  function topicExpr(t) {
    if (!t.patterns.length) return t.terms || t.name;
    const groups = t.patterns.map(row => row.map(x => `"${x.replaceAll('"', '')}"`).join(' AND '));
    return '(' + groups.map(x => x.includes(' AND ') ? `(${x})` : x).join(' OR ') + ')';
  }

  const translations = {
    '遥感': 'remote sensing',
    '地球观测': 'earth observation',
    '地理空间': 'geospatial',
    '高分辨率': 'high resolution',
    '城市': 'urban',
    '遥感影像': 'remote sensing images',
    '地物': 'land cover',
    '地理空间人工智能': 'geoai',
    '医学': 'medical',
  };

  // Recursive descent. NOT binds tighter than AND, which binds tighter than OR.
  function compile(query, field = 'all', mode = 'all') {
    const raw = query.trim().replace(/[“”]/g, '"').replace(/（/g, '(').replace(/）/g, ')');
    if (!raw) return { test: () => true, oa: '', cr: '', terms: [] };
    if (raw.length > 2000) throw Error('请把查询拆分成 2000 字以内的条件。');

    const original = raw.match(/-?(?:[a-zA-Z]+:)?"[^"]*"|[()]|[^\s()"]+|"/g) || [];
    const tokens = original.flatMap(token => {
      if (alias.has(token) || !/^[\u3400-\u9fff]+$/u.test(token) || token.length > 40) return [token];
      const matches = Array(token.length + 1).fill(null);
      matches[token.length] = [];
      for (let i = token.length - 1; i >= 0; i--) {
        for (let j = token.length; j >= i + 2; j--) {
          const part = token.slice(i, j);
          if (matches[j] && alias.has(part)) {
            matches[i] = [part, ...matches[j]];
            break;
          }
        }
      }
      return matches[0] || [token];
    });
    if (tokens.length > 160) throw Error('条件过多，请拆分检索。');
    if (tokens.includes('"')) throw Error('短语缺少另一侧的双引号。');

    const terms = [];
    let pos = 0;
    const op = () => tokens[pos];
    function err() {
      throw Error('请检查括号、引号和 AND / OR / NOT 两侧的检索词。');
    }

    function atom(negated) {
      if (op() === 'NOT') {
        pos++;
        const a = atom(!negated);
        return { test: r => !a.test(r), oa: `NOT (${a.oa})`, cr: '' };
      }
      if (op() === '(') {
        pos++;
        const a = or(negated);
        if (tokens[pos++] !== ')') err();
        return a;
      }
      if (!op() || [')', 'AND', 'OR'].includes(op())) err();
      let token = tokens[pos++];
      const neg = token.startsWith('-');
      if (neg) token = token.slice(1);
      const prefix = token.match(/^(title|author|abstract|venue|keyword|id|institution|topic):/i);
      const target = prefix ? prefix[1].toLowerCase() : field;
      if (prefix) token = token.slice(prefix[0].length);
      const quoted = token.startsWith('"');
      const txt = token.replaceAll('"', '');
      const s = normalize(txt);
      if (!s) err();

      const mapped = alias.get(s) || [];
      const shorthand = /^[a-z0-9]{2,6}$/.test(s) && mapped.length > 0;
      const domain = translations[txt];
      const english = typeof domain === 'string' && !quoted ? domain : '';
      const isTopic = target === 'topic'
        || (target === 'all' && !quoted && (/[\u3400-\u9fff]/.test(txt) || shorthand) && mapped.length);
      if (target === 'topic' && !mapped.length) throw Error(`没有找到方向「${txt}」。`);
      const mappedTopics = isTopic ? mapped.map(i => byTopic.get(i)) : [];
      function literal(r) {
        const text = target === 'all' ? r.all : r.f[target];
        if (english && text.includes(english)) return true;
        if (quoted || shorthand) return (' ' + text + ' ').includes(' ' + s + ' ');
        return text.includes(s);
      }
      const test = r => mappedTopics.some(t => match(t.id, r, mode)) || (target !== 'topic' && literal(r));
      const oa = mappedTopics.length
        ? '(' + mappedTopics.map(topicExpr).join(' OR ') + ')'
        : quoted || english ? `"${english || txt}"` : txt;
      const cr = mappedTopics.length
        ? mappedTopics.map(t => t.patterns[0]?.join(' ') || t.name).join(' ')
        : english || txt;

      // Only positive terms contribute to ranking, even inside NOT (...).
      if (neg === negated) terms.push({ s, ids: mappedTopics.map(t => t.id) });
      return neg ? { test: r => !test(r), oa: `NOT (${oa})`, cr: '' } : { test, oa, cr };
    }

    function join(a, b, and) {
      return {
        test: and ? r => a.test(r) && b.test(r) : r => a.test(r) || b.test(r),
        oa: `(${a.oa} ${and ? 'AND' : 'OR'} ${b.oa})`,
        cr: `${a.cr} ${b.cr}`.trim(),
      };
    }

    function and(negated) {
      let a = atom(negated);
      while (op() && op() !== 'OR' && op() !== ')') {
        if (op() === 'AND') pos++;
        a = join(a, atom(negated), true);
      }
      return a;
    }

    function or(negated) {
      let a = and(negated);
      while (op() === 'OR') {
        pos++;
        a = join(a, and(negated), false);
      }
      return a;
    }

    const expr = or(false);
    if (pos !== tokens.length) err();
    return { ...expr, terms };
  }

  function rank(r, terms) {
    let s = 0;
    for (const t of terms) {
      if ([r.seed, r.p.short, r.p.id, doi(r.p)].some(x => normalize(x) === t.s)) s += 50;
      if (r.f.title.includes(t.s)) s += 12;
      if (r.f.keyword.includes(t.s)) s += 4;
      if (r.f.author.includes(t.s)) s += 3;
      if (r.f.abstract.includes(t.s)) s += 1;
      if (t.ids.some(id => r.hits[id]?.some(w => r.f.title.includes(w)))) s += 8;
    }
    return s;
  }

  return {
    records, ids, topics, groups, byTopic, add, tag, match, normalize, key, topicExpr,
    compile, rank, suggest, lookup: p => ids.get(p.id) || dois.get(doi(p)),
  };
}

if (typeof module !== 'undefined') module.exports = { createIndex };
