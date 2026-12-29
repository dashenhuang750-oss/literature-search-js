'use strict';

const { createIndex } = require('./search-engine.js');

// Fictional metadata. All queries run locally.
const papers = [
  { id: 'a', title: 'Mapping urban wetlands', abstract: 'Remote sensing of water in a simulated city.' },
  { id: 'b', title: 'Winter ice', abstract: 'Remote sensing of glaciers.' },
  { id: 'c', title: 'Water in medical imaging', keywords: ['medical', 'water'] },
];
const taxonomy = {
  topics: [
    { id: 'water', name: '水体', aliases: ['水域'], patterns: [['water'], ['wetlands']] },
  ],
};
const index = createIndex({ papers, taxonomy });
const input = process.argv.slice(2).join(' ') || '遥感 AND topic:水域 NOT 医学';
try {
  const { test, terms } = index.compile(input);
  const matches = index.records
    .filter(test)
    .map(record => ({ title: record.p.title, score: index.rank(record, terms) }))
    .sort((a, b) => b.score - a.score);
  console.log(JSON.stringify(matches, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
