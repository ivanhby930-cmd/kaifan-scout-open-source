#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const Jimp = require('jimp');

const root = path.resolve(__dirname, '..');
const sourceDir = path.join(root, '.qa-artifacts', 'wechat-current', 'iphone17-promax');
const outputDir = path.join(root, 'prototype', 'baselines', 'kfcd-v3.3-20260729');
const pages = {
  home: 'home.png',
  edit: 'editor.png',
  detail: 'detail.png',
  export: 'export.png',
};

function hash(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

async function main() {
  fs.mkdirSync(outputDir, {recursive: true});
  const manifest = {
    baseline: 'kfcd-v3.3-20260729',
    approvedReference: 'docs/design/references/kfcd-home-annotation-20260729.png',
    target: 'iPhone 17 Pro Max',
    viewport: {width: 440, height: 956, deviceScaleFactor: 2},
    rule: '用户标注后的当前微信实现冻结为视觉回归基线；不得用旧日记流原型判定新版分类档案首页。',
    pages: {},
  };

  for (const [name, sourceName] of Object.entries(pages)) {
    const source = path.join(sourceDir, sourceName);
    if (!fs.existsSync(source)) throw new Error(`缺少当前微信截图：${source}`);
    const target = path.join(outputDir, `${name}.png`);
    const image = await Jimp.read(source);
    await image.writeAsync(target);
    manifest.pages[name] = {
      source: path.relative(root, source),
      sourceSha256: hash(source),
      file: path.relative(root, target),
      baselineSha256: hash(target),
    };
  }

  fs.writeFileSync(
    path.join(outputDir, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  console.log(`[PASS] ui-baseline — 已冻结 ${Object.keys(pages).length} 页至 ${path.relative(root, outputDir)}`);
}

main().catch((error) => {
  console.error(`[FAIL] ui-baseline — ${error.message}`);
  process.exitCode = 1;
});
