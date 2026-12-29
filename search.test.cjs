'use strict';

const { createIndex } = require('./search-engine.js');
const test = require('node:test');
const assert = require('node:assert/strict');

// All entries below are invented. No network or personal collection is needed.
const papers = [
  {
    id: 'demo-1',
    doi: '10.0000/demo-one',
    title: 'Urban water segmentation',
    authors: ['Example A'],
    abstract: 'Remote sensing in a synthetic city.',
  },
  {
    id: 'demo-2',
    title: 'A glacier survey',
    authors: ['Example B'],
    abstract: 'Remote sensing and ice.',
  },
  {
    id: 'demo-3',
    title: 'Indoor maps',
    authors: ['Example A'],
    abstract: 'A synthetic floor plan.',
  },
];

const water = {
  id: 'water',
  group: 'geo',
  name: '水体',
  aliases: ['水域'],
  patterns: [['water']],
};

function sample({ topics = [water], entries = papers, items = [], additions = [] } = {}) {
  return createIndex({
    config: { directions: [{ id: 'base' }] },
    seeds: [],
    papers: entries,
    taxonomy: { groups: [{ id: 'geo' }], topics },
  }, { items }, additions);
}

const idx = sample({
  items: [{ ...papers[0], id: 'duplicate', doi: 'https://doi.org/10.0000/DEMO-one' }],
});

function query(q, index = idx) {
  return index.records.filter(index.compile(q).test).map(r => r.p.id);
}

test('DOI 归一化与去重', () => {
  assert.equal(idx.records.length, 3);
  assert.equal(idx.ids.get('duplicate'), idx.ids.get('demo-1'));
  assert.equal(idx.lookup({ doi: '10.0000/DEMO-one' }), idx.ids.get('demo-1'));
});

test('所有导入路径均拒绝缺少有效 id 的文献', () => {
  for (const id of [undefined, null, '', '   ', 123]) {
    const entry = { ...papers[0], id };
    assert.throws(() => sample({ entries: [entry] }), /id/);
    assert.throws(() => sample({ items: [entry] }), /id/);
    assert.throws(() => sample({ additions: [entry] }), /id/);
    assert.throws(() => idx.add(entry, 'test'), /id/);
  }
  assert.equal(idx.records.length, 3);
  assert.equal(idx.ids.has(undefined), false);
});

test('已有 id 和 DOI 指向不同记录时保留原索引', () => {
  const index = sample();
  assert.throws(() => index.add({ ...papers[1], doi: papers[0].doi }, 'test'), /DOI/);
  assert.equal(index.lookup({ doi: papers[0].doi }).p.id, 'demo-1');
  assert.equal(index.lookup({ id: 'demo-2' }).p.id, 'demo-2');
});

test('中文检索英文摘要', () => {
  assert.deepEqual(query('遥感'), ['demo-1', 'demo-2']);
});

test('字段与短语组合', () => {
  assert.deepEqual(query('title:"water segmentation" AND author:"Example A"'), ['demo-1']);
  assert.deepEqual(query('-title:"water segmentation"'), ['demo-2', 'demo-3']);
  assert.deepEqual(query('-"water segmentation"'), query('NOT "water segmentation"'));
});

test('中英文主题映射', () => {
  assert.deepEqual(query('topic:水域'), ['demo-1']);
});

test('显式别名与内置词同名时保留双方已有的主题', () => {
  const custom = { ...water, aliases: ['分割'] };
  const other = { ...water, id: 'seg', name: '冰川', aliases: [], patterns: [['glacier']] };
  assert.deepEqual(query('topic:分割', sample({ topics: [custom] })), ['demo-1']);
  assert.deepEqual(query('topic:分割', sample({ topics: [custom, other] })), ['demo-1', 'demo-2']);
});

test('主题 id 可与对象属性重名', () => {
  const index = sample({ topics: [{ ...water, id: 'constructor' }] });
  assert.deepEqual(query('topic:水体', index), ['demo-1']);
  assert.equal(index.rank(index.records[0], index.compile('topic:水体').terms), 8);
});

test('逻辑组合和括号', () => {
  assert.deepEqual(query('(遥感 OR title:indoor) AND NOT title:glacier'), ['demo-1', 'demo-3']);
});

test('NOT 与减号排除的词不参与排序，双重否定恢复计分', () => {
  const positive = idx.compile('遥感').terms;
  assert.deepEqual(idx.compile('遥感 OR NOT glacier').terms, positive);
  assert.deepEqual(idx.compile('遥感 OR -glacier').terms, positive);
  assert.deepEqual(idx.compile('遥感 OR NOT (glacier AND indoor)').terms, positive);
  assert.deepEqual(idx.compile('NOT (NOT 遥感 OR indoor)').terms, positive);
});

test('错误检索式被拒绝', () => {
  assert.throws(() => idx.compile('title:"unfinished'));
  assert.throws(() => idx.compile('x OR (y'));
  assert.throws(() => idx.compile('topic:unknown'));
});

test('只提供文献数组即可检索题名与摘要', () => {
  const index = createIndex({ papers: [
    { id: 'p1', title: 'Urban rivers', abstract: 'Remote sensing of rivers' },
    { id: 'p2', title: 'Forest inventory' },
  ] });
  assert.deepEqual(query('遥感 AND title:rivers', index), ['p1']);
  const blank = createIndex();
  assert.equal(blank.records.length, 0);
  blank.add({ id: 'new', title: 'Glacier' }, 'import');
  assert.deepEqual(query('title:glacier', blank), ['new']);
});

test('主题和监测方向可以省略分组', () => {
  const index = createIndex({
    papers: [{ id: 'a', title: 'Water', directions: ['ice'] }],
    config: { directions: [{ id: 'base' }, { id: 'ice', name: '冰川' }] },
    taxonomy: { topics: [{ id: 'river', name: '河流', patterns: [['water']] }] },
  });
  assert.deepEqual(query('topic:冰川 AND topic:河流', index), ['a']);
});
