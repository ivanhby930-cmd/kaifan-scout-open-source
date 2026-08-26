#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const TEXT_EXTENSIONS = new Set([
  '.css', '.html', '.js', '.json', '.md', '.mjs', '.ts', '.txt',
  '.wxml', '.wxss', '.yaml', '.yml',
]);
const IGNORED_DIRECTORIES = new Set([
  '.git', '.verify-output', 'coverage', 'dist', 'miniprogram_npm', 'node_modules',
]);
const ALLOWED_COVERAGE_STATUSES = new Set([
  'TODO', 'PASS', 'LOCAL_PASS', 'BLOCKED_EXTERNAL', 'FAIL',
]);
const REQUIRED_EXPORT_FILES = [
  'README_AI.md',
  'export-meta.json',
  'records.json',
  'records.md',
  'media-manifest.json',
];
const WXML_BASE_TAGS = new Set([
  'view', 'text', 'button', 'input', 'textarea', 'picker',
  'switch', 'image', 'icon', 'scroll-view',
]);

function parseArguments(argv) {
  const options = {
    root: path.resolve(__dirname, '..'),
    exportDir: null,
    sourceRecords: null,
    only: null,
    json: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--root') options.root = path.resolve(argv[++index]);
    else if (argument === '--export-dir') options.exportDir = path.resolve(argv[++index]);
    else if (argument === '--source-records') options.sourceRecords = path.resolve(argv[++index]);
    else if (argument === '--only') options.only = new Set(argv[++index].split(','));
    else if (argument === '--json') options.json = true;
    else if (argument === '--help' || argument === '-h') options.help = true;
    else throw new Error(`未知参数：${argument}`);
  }
  return options;
}

function usage() {
  return [
    '用法：node scripts/qa-audit.js [选项]',
    '',
    '  --root <path>            项目根目录（默认脚本上一级）',
    '  --export-dir <path>      本轮真实导出目录',
    '  --source-records <path>  导出前的权威记录 JSON，用于检查字段静默丢失',
    '  --only <id,id>           只运行指定门禁',
    '  --json                   输出机器可读 JSON',
    '',
    '门禁 id：prd-schema-ui、wxml-crossref、app-registration、secret-scan、',
    '          scope-boundary、local-mode、export-consistency、responsive-static',
  ].join('\n');
}

function walkFiles(start, predicate = () => true) {
  if (!fs.existsSync(start)) return [];
  const output = [];
  const visit = (current) => {
    for (const entry of fs.readdirSync(current, {withFileTypes: true})) {
      if (entry.isDirectory() && IGNORED_DIRECTORIES.has(entry.name)) continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) visit(fullPath);
      else if (entry.isFile() && predicate(fullPath)) output.push(fullPath);
    }
  };
  visit(start);
  return output.sort();
}

function readText(file) {
  return fs.readFileSync(file, 'utf8');
}

function readJson(file) {
  return JSON.parse(readText(file));
}

function relative(root, file) {
  return path.relative(root, file) || '.';
}

function makeResult(id, title, errors = [], warnings = [], evidence = []) {
  return {
    id,
    title,
    status: errors.length === 0 ? 'PASS' : 'FAIL',
    errors,
    warnings,
    evidence,
  };
}

function tokenInCorpus(corpus, token) {
  if (/^[A-Za-z_$][\w$]*$/.test(token)) {
    return new RegExp(`\\b${escapeRegExp(token)}\\b`).test(corpus);
  }
  return corpus.includes(token);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function fieldMappedInUi(field, uiCorpus) {
  if ((field.labels || []).some((label) => uiCorpus.includes(label))) return true;
  if ((field.paths || []).some((fieldPath) => uiCorpus.includes(fieldPath))) return true;
  return (field.keys || []).some((key) => {
    const escaped = escapeRegExp(key);
    return new RegExp(
      `(?:\\b(?:record|draft|form|filters?|item)\\.${escaped}\\b`
      + `|\\b(?:data-field|data-key|name)\\s*=\\s*["']${escaped}["']`
      + `|\\bpath\\s*:\\s*["']${escaped}["'])`,
    ).test(uiCorpus);
  });
}

function extractCoverageRequirements(value, output = []) {
  if (Array.isArray(value)) {
    for (const item of value) extractCoverageRequirements(item, output);
  } else if (value && typeof value === 'object') {
    if (typeof value.requirementId === 'string') output.push(value);
    for (const child of Object.values(value)) extractCoverageRequirements(child, output);
  }
  return output;
}

function auditPrdSchemaUi(options) {
  const {root} = options;
  const errors = [];
  const warnings = [];
  const evidence = [];
  const contractPath = path.join(root, 'tests', 'prd-contract.json');
  const coveragePath = path.join(root, 'docs', 'prd-coverage.json');
  const prdPath = process.env.KAIFAN_PRD_PATH
    ? path.resolve(process.env.KAIFAN_PRD_PATH)
    : path.join(path.dirname(root), 'KFCD_PRD_v3.3.md');

  for (const [label, file] of [
    ['PRD', prdPath],
    ['测试契约', contractPath],
    ['覆盖矩阵', coveragePath],
  ]) {
    if (!fs.existsSync(file)) errors.push(`${label}缺失：${file}`);
  }
  if (errors.length > 0) {
    return makeResult('prd-schema-ui', 'PRD、schema 与 UI 映射', errors, warnings, evidence);
  }

  let contract;
  let coverage;
  try {
    contract = readJson(contractPath);
  } catch (error) {
    errors.push(`测试契约不是合法 JSON：${error.message}`);
  }
  try {
    coverage = readJson(coveragePath);
  } catch (error) {
    errors.push(`覆盖矩阵不是合法 JSON：${error.message}`);
  }
  if (!contract || !coverage) {
    return makeResult('prd-schema-ui', 'PRD、schema 与 UI 映射', errors, warnings, evidence);
  }

  const requirements = extractCoverageRequirements(coverage);
  if (requirements.length === 0) {
    errors.push('覆盖矩阵中没有任何 requirementId，不能证明 PRD 已原子化。');
  } else {
    const seen = new Set();
    const duplicates = new Set();
    const incompleteByStatus = {TODO: [], FAIL: []};
    const requiredColumns = [
      'requirementId', 'source', 'ui', 'data', 'implementation',
      'tests', 'runtimeEvidence', 'status', 'notes',
    ];
    for (const requirement of requirements) {
      if (seen.has(requirement.requirementId)) duplicates.add(requirement.requirementId);
      seen.add(requirement.requirementId);
      for (const column of requiredColumns) {
        if (!Object.prototype.hasOwnProperty.call(requirement, column)) {
          errors.push(`${requirement.requirementId} 缺少覆盖矩阵字段 ${column}。`);
        }
      }
      if (!ALLOWED_COVERAGE_STATUSES.has(requirement.status)) {
        errors.push(`${requirement.requirementId} 使用非法状态 ${String(requirement.status)}。`);
      }
      if (requirement.status === 'TODO' || requirement.status === 'FAIL') {
        incompleteByStatus[requirement.status].push(requirement.requirementId);
      }
      if (requirement.status === 'BLOCKED_EXTERNAL' && !String(requirement.notes || '').trim()) {
        errors.push(`${requirement.requirementId} 标为 BLOCKED_EXTERNAL 但没有外部依赖和解锁说明。`);
      }
      if (requirement.status === 'PASS' || requirement.status === 'LOCAL_PASS') {
        for (const evidenceField of ['implementation', 'tests', 'runtimeEvidence']) {
          const value = String(requirement[evidenceField] || '').trim();
          if (!value || /^(?:待|未|无证据|不可采集)/.test(value)) {
            errors.push(
              `${requirement.requirementId} 标为 ${requirement.status}，`
              + `但 ${evidenceField} 没有可复核证据。`,
            );
          }
        }
      }
    }
    if (duplicates.size > 0) {
      errors.push(`覆盖矩阵 requirementId 重复：${[...duplicates].join('、')}`);
    }
    for (const status of ['FAIL', 'TODO']) {
      if (incompleteByStatus[status].length > 0) {
        errors.push(
          `覆盖矩阵仍有 ${incompleteByStatus[status].length} 个 ${status}：`
          + incompleteByStatus[status].slice(0, 12).join('、')
          + (incompleteByStatus[status].length > 12 ? '…' : ''),
        );
      }
    }
    evidence.push(`读取覆盖矩阵 ${requirements.length} 项，唯一编号 ${seen.size} 个。`);
  }

  const domainDir = path.join(root, 'miniprogram', 'domain');
  const uiRoots = [
    path.join(root, 'miniprogram', 'pages'),
    path.join(root, 'miniprogram', 'components'),
  ];
  const domainFiles = walkFiles(
    domainDir,
    (file) => ['.js', '.json', '.mjs', '.ts'].includes(path.extname(file)),
  );
  const uiFiles = uiRoots.flatMap((dir) => walkFiles(
    dir,
    (file) => ['.js', '.json', '.ts', '.wxml'].includes(path.extname(file)),
  ));
  if (domainFiles.length === 0) errors.push('miniprogram/domain 中没有 schema/领域定义文件。');
  if (uiFiles.length === 0) errors.push('miniprogram/pages 或 components 中没有可审查的 UI 文件。');

  const domainCorpus = domainFiles.map(readText).join('\n');
  const uiCorpus = uiFiles.map(readText).join('\n');
  const combinedCorpus = `${domainCorpus}\n${uiCorpus}`;
  const wxmlCorpus = uiFiles.filter((file) => file.endsWith('.wxml')).map(readText).join('\n');
  const dynamicRenderer = (
    /wx:for\s*=/.test(wxmlCorpus)
    && /data-(?:field|key|name)\s*=/.test(wxmlCorpus)
    && /\b(?:bind|catch)(?::)?[a-z]/i.test(wxmlCorpus)
    && /\b(?:schema|fieldDefinitions|formFields|fields)\b/.test(uiCorpus)
  );

  if (domainFiles.length > 0 && uiFiles.length > 0) {
    for (const type of contract.recordTypes || []) {
      const hasKey = (type.keys || []).some((token) => tokenInCorpus(domainCorpus, token));
      const hasLabel = (type.labels || []).some((token) => combinedCorpus.includes(token));
      if (!hasKey) errors.push(`记录类型 ${type.id} 未出现在领域定义中（${type.keys.join(' / ')}）。`);
      if (!hasLabel) errors.push(`记录类型 ${type.id} 缺少中文 UI 标签（${type.labels.join(' / ')}）。`);
    }

    for (const field of contract.fields || []) {
      const structuralTokens = field.paths && field.paths.length > 0 ? field.paths : (field.keys || []);
      const keyFound = structuralTokens.some((token) => tokenInCorpus(domainCorpus, token));
      const labelFound = (field.labels || []).some((token) => combinedCorpus.includes(token));
      if (!keyFound) {
        errors.push(`${field.id} 缺少 schema 字段路径（接受：${structuralTokens.join(' / ')}）。`);
      }
      if (field.ui && !labelFound) {
        errors.push(`${field.id} 缺少字段标签（接受：${(field.labels || []).join(' / ')}）。`);
      }
      if (field.ui) {
        const directlyMapped = fieldMappedInUi(field, uiCorpus);
        if (!directlyMapped && !(dynamicRenderer && keyFound && labelFound)) {
          errors.push(`${field.id} 未映射到静态 UI，也没有检测到可信的 schema 动态表单渲染器。`);
        }
      }
    }

    for (const enumDefinition of contract.enums || []) {
      const missingValues = enumDefinition.values
        .filter((value) => !tokenInCorpus(combinedCorpus, value));
      if (missingValues.length > 0) {
        errors.push(`${enumDefinition.id} 枚举缺值：${missingValues.join('、')}`);
      }
    }
    evidence.push(
      `扫描领域文件 ${domainFiles.length} 个、UI 文件 ${uiFiles.length} 个；`
      + `动态表单渲染器=${dynamicRenderer ? '是' : '否'}。`,
    );
  }

  const prdText = readText(prdPath);
  for (const requiredHeading of ['## 6. 通用数据结构', '## 7. 五类记录字段', '## 15. 验收标准']) {
    if (!prdText.includes(requiredHeading)) errors.push(`PRD 缺少权威章节：${requiredHeading}`);
  }

  return makeResult('prd-schema-ui', 'PRD、schema 与 UI 映射', errors, warnings, evidence);
}

function lineNumberAt(source, index) {
  return source.slice(0, index).split('\n').length;
}

function extractEventHandlers(wxml) {
  const handlers = [];
  const pattern = /\b(?:capture-)?(?:mut-)?(?:bind|catch)(?::)?[A-Za-z][\w-]*\s*=\s*["']([A-Za-z_$][\w$]*)["']/g;
  let match;
  while ((match = pattern.exec(wxml))) {
    handlers.push({name: match[1], line: lineNumberAt(wxml, match.index)});
  }
  return handlers;
}

function extractStaticClasses(wxml) {
  const classes = [];
  const pattern = /\bclass\s*=\s*(["'])([\s\S]*?)\1/g;
  let match;
  while ((match = pattern.exec(wxml))) {
    const value = match[2];
    const line = lineNumberAt(wxml, match.index);
    for (const expression of value.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
      for (const literal of expression[1].matchAll(/(["'])([A-Za-z_][\w-]*)\1/g)) {
        const before = expression[1].slice(0, literal.index).trimEnd();
        const after = expression[1].slice(literal.index + literal[0].length).trimStart();
        const isComparisonOperand = /(?:===|!==|==|!=)$/.test(before)
          || /^(?:===|!==|==|!=)/.test(after);
        if (!isComparisonOperand) {
          classes.push({name: literal[2], line, prefix: false});
        }
      }
    }
    const staticPart = value.replace(/\{\{[\s\S]*?\}\}/g, ' ');
    for (const name of staticPart.split(/\s+/).filter(Boolean)) {
      if (/^[A-Za-z_][\w-]*$/.test(name)) {
        classes.push({name, line, prefix: /[-_]$/.test(name)});
      }
    }
  }
  return classes;
}

function extractMustacheMethodCalls(wxml) {
  const calls = [];
  for (const expression of wxml.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
    for (const call of expression[1].matchAll(/\.([A-Za-z_$][\w$]*)\s*\(/g)) {
      calls.push({
        name: call[1],
        line: lineNumberAt(wxml, expression.index + 2 + call.index),
      });
    }
  }
  return calls;
}

function extractWxmlTags(wxml) {
  const source = wxml.replace(
    /<!--[\s\S]*?-->/g,
    (comment) => comment.replace(/[^\n]/g, ' '),
  );
  const tags = [];
  for (const match of source.matchAll(/<\/?([A-Za-z][\w-]*)\b/g)) {
    tags.push({
      name: match[1],
      line: lineNumberAt(source, match.index),
    });
  }
  return tags;
}

function jsDefinesMethod(js, methodName) {
  const escaped = escapeRegExp(methodName);
  const objectMethod = new RegExp(
    `(?:^|[,{;\\n]\\s*)(?:async\\s+)?${escaped}\\s*(?:\\([^)]*\\)\\s*\\{|:\\s*(?:async\\s+)?function\\b|:\\s*(?:async\\s*)?(?:\\([^)]*\\)|[A-Za-z_$][\\w$]*)\\s*=>)`,
    'm',
  );
  const assignedFunction = new RegExp(
    `\\b(?:const|let|var)\\s+${escaped}\\s*=\\s*(?:function\\b|(?:async\\s*)?(?:\\([^)]*\\)|[A-Za-z_$][\\w$]*)\\s*=>)`,
  );
  return objectMethod.test(js) || assignedFunction.test(js);
}

function auditWxmlCrossReferences(options) {
  const {root} = options;
  const errors = [];
  const warnings = [];
  const evidence = [];
  const miniprogramDir = path.join(root, 'miniprogram');
  const wxmlFiles = walkFiles(
    miniprogramDir,
    (file) => file.endsWith('.wxml')
      && (file.includes(`${path.sep}pages${path.sep}`) || file.includes(`${path.sep}components${path.sep}`)),
  );
  if (wxmlFiles.length === 0) {
    errors.push('没有找到 miniprogram/pages 或 components 下的 WXML 文件。');
    return makeResult('wxml-crossref', 'WXML 事件、方法和样式交叉检查', errors, warnings, evidence);
  }

  const wxssFiles = walkFiles(miniprogramDir, (file) => file.endsWith('.wxss'));
  if (wxssFiles.length === 0) errors.push('没有找到任何 WXSS，无法验证 class 映射。');
  const selectors = new Set();
  for (const file of wxssFiles) {
    const source = readText(file);
    for (const match of source.matchAll(/\.([A-Za-z_][\w-]*)/g)) selectors.add(match[1]);
  }

  let handlerCount = 0;
  let classCount = 0;
  let mustacheMethodCallCount = 0;
  let unknownTagCount = 0;
  for (const wxmlFile of wxmlFiles) {
    const wxml = readText(wxmlFile);
    const jsFile = wxmlFile.replace(/\.wxml$/, '.js');
    const wxssFile = wxmlFile.replace(/\.wxml$/, '.wxss');
    const jsonFile = wxmlFile.replace(/\.wxml$/, '.json');
    if (!fs.existsSync(jsFile)) {
      errors.push(`${relative(root, wxmlFile)} 缺少同名 JS。`);
    }
    if (!fs.existsSync(wxssFile)) {
      errors.push(`${relative(root, wxmlFile)} 缺少同名 WXSS。`);
    }
    const js = fs.existsSync(jsFile) ? readText(jsFile) : '';
    for (const handler of extractEventHandlers(wxml)) {
      handlerCount += 1;
      if (!jsDefinesMethod(js, handler.name)) {
        errors.push(
          `${relative(root, wxmlFile)}:${handler.line} 绑定 ${handler.name}，`
          + `但 ${relative(root, jsFile)} 未定义该方法。`,
        );
      }
    }
    for (const className of extractStaticClasses(wxml)) {
      classCount += 1;
      const selectorExists = className.prefix
        ? [...selectors].some((selector) => selector.startsWith(className.name))
        : selectors.has(className.name);
      if (!selectorExists) {
        errors.push(
          `${relative(root, wxmlFile)}:${className.line} 使用 class "${className.name}"，`
          + '但项目 WXSS 中没有对应选择器。',
        );
      }
    }
    for (const call of extractMustacheMethodCalls(wxml)) {
      mustacheMethodCallCount += 1;
      errors.push(
        `${relative(root, wxmlFile)}:${call.line} 在 Mustache 表达式中调用 .${call.name}()；`
        + '微信 WXML 不支持该写法，请在 JS 中预计算后绑定结果。',
      );
    }
    const allowedTags = new Set(WXML_BASE_TAGS);
    if (fs.existsSync(jsonFile)) {
      try {
        const pageJson = readJson(jsonFile);
        Object.keys(pageJson.usingComponents || {}).forEach((tag) => allowedTags.add(tag));
      } catch (error) {
        errors.push(`${relative(root, jsonFile)} 不是合法 JSON：${error.message}`);
      }
    }
    const reportedTags = new Set();
    for (const tag of extractWxmlTags(wxml)) {
      if (allowedTags.has(tag.name) || reportedTags.has(tag.name)) continue;
      reportedTags.add(tag.name);
      unknownTagCount += 1;
      errors.push(
        `${relative(root, wxmlFile)}:${tag.line} 使用未知 WXML 标签 <${tag.name}>；`
        + '请改用微信基础组件，或在同名 JSON 的 usingComponents 中注册。',
      );
    }
  }
  evidence.push(
    `扫描 WXML ${wxmlFiles.length} 个、事件绑定 ${handlerCount} 个、`
    + `静态 class 引用 ${classCount} 个、Mustache 方法调用 ${mustacheMethodCallCount} 个、`
    + `未知标签 ${unknownTagCount} 个。`,
  );
  return makeResult('wxml-crossref', 'WXML 事件、方法和样式交叉检查', errors, warnings, evidence);
}

function registeredRoutesFromAppJson(appJson) {
  const routes = new Set(Array.isArray(appJson.pages) ? appJson.pages : []);
  const subpackages = appJson.subPackages || appJson.subpackages || [];
  for (const subpackage of subpackages) {
    const packageRoot = String(subpackage.root || '').replace(/^\/|\/$/g, '');
    for (const page of subpackage.pages || []) {
      routes.add([packageRoot, page].filter(Boolean).join('/'));
    }
  }
  return routes;
}

function auditAppRegistration(options) {
  const {root} = options;
  const errors = [];
  const warnings = [];
  const evidence = [];
  const miniprogramDir = path.join(root, 'miniprogram');
  const appJsonPath = path.join(miniprogramDir, 'app.json');
  if (!fs.existsSync(appJsonPath)) {
    errors.push('miniprogram/app.json 缺失。');
    return makeResult('app-registration', 'app.json 页面注册', errors, warnings, evidence);
  }

  let appJson;
  try {
    appJson = readJson(appJsonPath);
  } catch (error) {
    errors.push(`miniprogram/app.json 不是合法 JSON：${error.message}`);
    return makeResult('app-registration', 'app.json 页面注册', errors, warnings, evidence);
  }
  const routes = registeredRoutesFromAppJson(appJson);
  if (routes.size === 0) errors.push('app.json 没有注册任何页面。');

  const pageWxmlFiles = walkFiles(
    path.join(miniprogramDir, 'pages'),
    (file) => file.endsWith('.wxml'),
  );
  for (const file of pageWxmlFiles) {
    const route = relative(miniprogramDir, file).replace(/\.wxml$/, '').split(path.sep).join('/');
    if (!routes.has(route)) errors.push(`页面 ${route} 存在但未在 app.json 注册。`);
  }
  for (const route of routes) {
    for (const extension of ['.wxml', '.js', '.wxss']) {
      const file = path.join(miniprogramDir, `${route}${extension}`);
      if (!fs.existsSync(file)) errors.push(`app.json 注册了 ${route}，但缺少 ${relative(root, file)}。`);
    }
  }
  evidence.push(`app.json 注册 ${routes.size} 条路由，发现 ${pageWxmlFiles.length} 个页面 WXML。`);
  return makeResult('app-registration', 'app.json 页面注册', errors, warnings, evidence);
}

function auditScopeBoundary(options) {
  const {root} = options;
  const errors = [];
  const warnings = [];
  const evidence = [];
  const appJsonPath = path.join(root, 'miniprogram', 'app.json');
  const forbiddenRoutes = [
    ['内置 AI 或聊天分析', /(?:^|[/_-])(?:ai|chat|analysis|insight)(?:$|[/_-])/i],
    ['商业计划或经营测算', /(?:^|[/_-])(?:business|plan|profit|finance|forecast)(?:$|[/_-])/i],
    ['热力图、社区或社交功能', /(?:^|[/_-])(?:heatmap|community|social|feed)(?:$|[/_-])/i],
    ['平台推荐功能', /(?:^|[/_-])(?:recommend|recommendation)(?:$|[/_-])/i],
  ];
  let routeCount = 0;
  if (fs.existsSync(appJsonPath)) {
    try {
      const routes = registeredRoutesFromAppJson(readJson(appJsonPath));
      routeCount = routes.size;
      for (const route of routes) {
        for (const [label, pattern] of forbiddenRoutes) {
          if (pattern.test(route)) errors.push(`非目标范围路由 ${route}：${label}。`);
        }
      }
    } catch (error) {
      errors.push(`无法检查非目标路由：${error.message}`);
    }
  }

  const forbiddenDependencies = new Map([
    ['openai', '内置大模型调用'],
    ['@anthropic-ai/sdk', '内置大模型调用'],
    ['@google/generative-ai', '内置大模型调用'],
    ['langchain', '内置 AI 编排'],
    ['@langchain/core', '内置 AI 编排'],
    ['ollama', '内置大模型调用'],
    ['mapbox-gl', '热力图或地图可视化'],
    ['leaflet', '热力图或地图可视化'],
    ['echarts', '非目标分析图表'],
  ]);
  const packageFiles = walkFiles(
    root,
    (file) => path.basename(file) === 'package.json',
  );
  let dependencyCount = 0;
  for (const file of packageFiles) {
    let manifest;
    try {
      manifest = readJson(file);
    } catch (error) {
      errors.push(`${relative(root, file)} 不是合法 JSON：${error.message}`);
      continue;
    }
    const dependencies = {
      ...(manifest.dependencies || {}),
      ...(manifest.devDependencies || {}),
      ...(manifest.optionalDependencies || {}),
      ...(manifest.peerDependencies || {}),
    };
    dependencyCount += Object.keys(dependencies).length;
    for (const dependency of Object.keys(dependencies)) {
      const directReason = forbiddenDependencies.get(dependency);
      const langchainReason = dependency.startsWith('@langchain/')
        ? '内置 AI 编排'
        : '';
      const reason = directReason || langchainReason;
      if (reason) {
        errors.push(
          `${relative(root, file)} 引入非目标依赖 ${dependency}：${reason}。`,
        );
      }
    }
  }
  evidence.push(
    `检查 app.json 路由 ${routeCount} 条、package.json ${packageFiles.length} 个、`
    + `依赖声明 ${dependencyCount} 项。`,
  );
  return makeResult('scope-boundary', '非目标路由与依赖边界', errors, warnings, evidence);
}

function isPlaceholderSecret(value) {
  return /^(?:x+|0+|test|demo|example|null|undefined)$/i.test(value)
    || /(?:your|replace|placeholder|changeme|dummy|example|demo|测试|示例|请填写)/i.test(value)
    || /^<[^>]+>$/.test(value)
    || /^__[^_]+__$/.test(value);
}

function auditSecrets(options) {
  const {root} = options;
  const errors = [];
  const warnings = [];
  const evidence = [];
  const files = walkFiles(root, (file) => TEXT_EXTENSIONS.has(path.extname(file).toLowerCase()));
  const assignmentPattern = /\b(secret(?:id|key)?|appsecret|privatekey|accesskey|admintoken|adminkey|openid)\b\s*[:=]\s*["'`]([^"'`\s]{8,})["'`]/ig;
  const appIdPattern = new RegExp(`\\b${'wx'}[0-9a-f]{16}\\b`, 'ig');
  const secretIdPattern = new RegExp(`\\b${'AKID'}[A-Za-z0-9]{13,}\\b`, 'g');
  const privateKeyMarker = ['-----BEGIN', '(?:RSA |EC |OPENSSH )?PRIVATE KEY-----'].join(' ');
  const privateKeyPattern = new RegExp(privateKeyMarker, 'g');
  const samplePiiPatterns = [
    ['中国大陆手机号', /\b1[3-9]\d{9}\b/g],
    ['电子邮箱', /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/ig],
    ['身份证号', /\b\d{17}[\dX]\b/ig],
    ['疑似银行卡号', /\b\d{16,19}\b/g],
  ];
  let scannedLines = 0;
  let sampleDataFiles = 0;

  for (const file of files) {
    const source = readText(file);
    const lines = source.split('\n');
    const relativePath = relative(root, file);
    const allowsWechatAppId = [
      'project.config.json',
      'project.private.config.json',
    ].includes(relativePath);
    scannedLines += lines.length;
    const isSampleData = /(?:^|[/\\])sample-records\.(?:js|json|ts)$/.test(file);
    if (isSampleData) sampleDataFiles += 1;
    lines.forEach((line, index) => {
      assignmentPattern.lastIndex = 0;
      let assignment;
      while ((assignment = assignmentPattern.exec(line))) {
        if (!isPlaceholderSecret(assignment[2])) {
          errors.push(
            `${relative(root, file)}:${index + 1} 含疑似真实 ${assignment[1]} 字面量（值已隐藏）。`,
          );
        }
      }
      appIdPattern.lastIndex = 0;
      if (appIdPattern.test(line) && !allowsWechatAppId) {
        errors.push(`${relativePath}:${index + 1} 在项目配置以外含微信 AppID 字面量。`);
      }
      secretIdPattern.lastIndex = 0;
      if (secretIdPattern.test(line)) {
        errors.push(`${relative(root, file)}:${index + 1} 含疑似腾讯云 SecretId（值已隐藏）。`);
      }
      privateKeyPattern.lastIndex = 0;
      if (privateKeyPattern.test(line)) {
        errors.push(`${relative(root, file)}:${index + 1} 含私钥正文。`);
      }
      if (isSampleData) {
        for (const [label, pattern] of samplePiiPatterns) {
          pattern.lastIndex = 0;
          if (pattern.test(line)) {
            errors.push(
              `${relative(root, file)}:${index + 1} 的示例数据含疑似${label}（值已隐藏）。`,
            );
          }
        }
      }
    });
  }
  evidence.push(
    `扫描文本文件 ${files.length} 个，共 ${scannedLines} 行；`
    + `示例数据文件 ${sampleDataFiles} 个；报告不输出凭证或 PII 值。`,
  );
  return makeResult('secret-scan', '密钥与正式身份值扫描', errors, warnings, evidence);
}

function hasDemoGuard(source, callIndex) {
  const before = source.slice(Math.max(0, callIndex - 1200), callIndex);
  return (
    /if\s*\(\s*!\s*(?:[\w$]+\.)*DEMO_MODE\b[^)]*\)/.test(before)
    || /if\s*\(\s*!\s*(?:[\w$]+\.)*demoMode\b[^)]*\)/.test(before)
    || /if\s*\(\s*!\s*(?:[\w$]+\.)*isDemoMode\s*\(\s*\)[^)]*\)/.test(before)
    || /if\s*\(\s*(?:[\w$]+\.)*DEMO_MODE\s*\)\s*\{?[\s\S]{0,500}\b(?:return|throw)\b/.test(before)
    || /if\s*\(\s*(?:[\w$]+\.)*demoMode\s*\)\s*\{?[\s\S]{0,500}\b(?:return|throw)\b/.test(before)
    || /if\s*\(\s*(?:[\w$]+\.)*isDemoMode\s*\(\s*\)\s*\)\s*\{?[\s\S]{0,500}\b(?:return|throw)\b/.test(before)
  );
}

function auditLocalMode(options) {
  const {root} = options;
  const errors = [];
  const warnings = [];
  const evidence = [];
  const miniprogramDir = path.join(root, 'miniprogram');
  const projectConfigPath = path.join(root, 'project.config.json');
  let projectAppId = '';
  if (!fs.existsSync(projectConfigPath)) {
    errors.push('project.config.json 缺失，无法核验微信 AppID。');
  } else {
    try {
      const projectConfig = readJson(projectConfigPath);
      projectAppId = String(projectConfig.appid || '');
      if (projectAppId !== 'touristappid' && !/^wx[0-9a-f]{16}$/i.test(projectAppId)) {
        errors.push('project.config.json appid 必须是 touristappid 或合法微信 AppID。');
      }
      if (projectConfig.setting && projectConfig.setting.useApiHostProcess === true) {
        errors.push('project.config.json 不得启用 useApiHostProcess，否则当前微信工具会漏打包子目录模块。');
      }
    } catch (error) {
      errors.push(`project.config.json 不是合法 JSON：${error.message}`);
    }
  }

  const privateConfigPath = path.join(root, 'project.private.config.json');
  if (fs.existsSync(privateConfigPath)) {
    try {
      const privateConfig = readJson(privateConfigPath);
      if (privateConfig.appid && privateConfig.appid !== projectAppId) {
        errors.push('project.private.config.json 覆盖了不同的微信 AppID。');
      }
    } catch (error) {
      errors.push(`project.private.config.json 不是合法 JSON：${error.message}`);
    }
  }

  const envFiles = walkFiles(
    miniprogramDir,
    (file) => /(?:^|[/\\])env(?:\.[\w-]+)?\.(?:js|json|ts)$/.test(file),
  );
  const envCorpus = envFiles.map(readText).join('\n');
  const activeEnvPath = path.join(miniprogramDir, 'env.js');
  if (!fs.existsSync(activeEnvPath)) {
    errors.push('miniprogram/env.js 缺失，不能用 env.example.js 冒充当前运行配置。');
  } else {
    const activeEnv = readText(activeEnvPath);
    if (!/\bDEMO_MODE\s*[:=]\s*true\b/.test(activeEnv)) {
      errors.push('miniprogram/env.js 未明确设置 DEMO_MODE=true。');
    }
    if (!/\bCLOUD_ENABLED\s*[:=]\s*false\b/.test(activeEnv)) {
      errors.push('miniprogram/env.js 未明确设置 CLOUD_ENABLED=false。');
    }
    const cloudEnvironment = activeEnv.match(
      /\bCLOUD_ENV_ID\s*[:=]\s*["'`]([^"'`]*)["'`]/,
    );
    if (!cloudEnvironment || cloudEnvironment[1].trim()) {
      errors.push('miniprogram/env.js 的 CLOUD_ENV_ID 必须存在且为空。');
    }
  }
  if (!/\bDEMO_MODE\s*[:=]\s*true\b/.test(envCorpus)) {
    errors.push('未找到任何明确的 DEMO_MODE=true 配置。');
  }
  const privateEnvPath = path.join(miniprogramDir, 'env.private.js');
  if (fs.existsSync(privateEnvPath)) {
    const privateEnv = readText(privateEnvPath);
    if (/\bDEMO_MODE\s*[:=]\s*false\b/.test(privateEnv)) {
      errors.push('miniprogram/env.private.js 不得在本地阶段关闭 DEMO_MODE。');
    }
    if (/\bCLOUD_ENABLED\s*[:=]\s*true\b/.test(privateEnv)) {
      errors.push('miniprogram/env.private.js 不得在权限验收前启用 CloudBase。');
    }
  }

  const jsFiles = walkFiles(
    miniprogramDir,
    (file) => ['.js', '.mjs', '.ts'].includes(path.extname(file)),
  );
  const networkPattern = /\b(?:wx\.cloud\.(?:init|callFunction|database|uploadFile|downloadFile|getTempFileURL)|wx\.(?:request|uploadFile|downloadFile))\s*\(/g;
  let guardedCalls = 0;
  let networkCalls = 0;
  for (const file of jsFiles) {
    const source = readText(file);
    for (const match of source.matchAll(networkPattern)) {
      networkCalls += 1;
      if (hasDemoGuard(source, match.index)) guardedCalls += 1;
      else {
        errors.push(
          `${relative(root, file)}:${lineNumberAt(source, match.index)} 在 DEMO_MODE 下可能调用 ${match[0].trim()}，`
          + '未检测到本地模式短路保护。',
        );
      }
    }
    for (const match of source.matchAll(/\benv\s*:\s*["'`]([^"'`]+)["'`]/g)) {
      if (!isPlaceholderSecret(match[1])) {
        errors.push(
          `${relative(root, file)}:${lineNumberAt(source, match.index)} 硬编码了云环境标识（值已隐藏）。`,
        );
      }
    }
  }

  const localRepositories = jsFiles.filter((file) => /local[-_.]?repository/i.test(path.basename(file)));
  if (localRepositories.length === 0) {
    errors.push('未找到 localRepository 实现文件。');
  } else {
    const clientCorpus = jsFiles.map(readText).join('\n');
    const localName = path.basename(localRepositories[0], path.extname(localRepositories[0]));
    if (!clientCorpus.includes(localName) && !/\blocalRepository\b/i.test(clientCorpus)) {
      errors.push('找到 localRepository 文件，但没有发现应用代码引用它。');
    }
    for (const file of localRepositories) {
      if (networkPattern.test(readText(file))) {
        errors.push(`${relative(root, file)} 是本地仓库却包含网络或云调用。`);
      }
      networkPattern.lastIndex = 0;
    }
  }

  evidence.push(
    `扫描客户端 JS/TS ${jsFiles.length} 个；网络/云调用 ${networkCalls} 处，`
    + `有本地模式保护 ${guardedCalls} 处；env 配置 ${envFiles.length} 个。`,
  );
  return makeResult('local-mode', '本地模式不得调用云端', errors, warnings, evidence);
}

function findExportDirectory(root) {
  const candidates = walkFiles(root, (file) => path.basename(file) === 'records.json')
    .map((file) => path.dirname(file))
    .filter((dir) => REQUIRED_EXPORT_FILES.every((name) => fs.existsSync(path.join(dir, name))));
  candidates.sort((left, right) => {
    const timeDifference = fs.statSync(right).mtimeMs - fs.statSync(left).mtimeMs;
    return timeDifference || left.localeCompare(right);
  });
  return candidates[0] || null;
}

function recordsFromJson(value) {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.records)) return value.records;
  return null;
}

function collectObjects(value, output = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectObjects(item, output);
  } else if (value && typeof value === 'object') {
    output.push(value);
    for (const child of Object.values(value)) collectObjects(child, output);
  }
  return output;
}

function compareSourceValue(source, exported, prefix = '', missing = [], changed = []) {
  if (source === null || typeof source !== 'object') {
    if (typeof exported === 'undefined') missing.push(prefix);
    else if (JSON.stringify(source) !== JSON.stringify(exported)) changed.push(prefix);
    return {missing, changed};
  }
  if (Array.isArray(source)) {
    if (!Array.isArray(exported)) {
      missing.push(prefix);
      return {missing, changed};
    }
    if (source.length !== exported.length) changed.push(`${prefix}.length`);
    source.forEach((item, index) => {
      compareSourceValue(item, exported[index], `${prefix}[${index}]`, missing, changed);
    });
    return {missing, changed};
  }
  if (!exported || typeof exported !== 'object' || Array.isArray(exported)) {
    missing.push(prefix);
    return {missing, changed};
  }
  for (const [key, value] of Object.entries(source)) {
    if (/^(?:_local|localPath|tempFilePath)$/i.test(key)) continue;
    const childPrefix = prefix ? `${prefix}.${key}` : key;
    compareSourceValue(value, exported[key], childPrefix, missing, changed);
  }
  return {missing, changed};
}

function auditExportConsistency(options) {
  const {root} = options;
  const errors = [];
  const warnings = [];
  const evidence = [];
  const exportDir = options.exportDir || findExportDirectory(root);
  if (!exportDir || !fs.existsSync(exportDir)) {
    errors.push(
      '没有找到真实导出目录；请先生成导出，再传 --export-dir <目录>，不能用 Toast 代替文件证据。',
    );
    return makeResult('export-consistency', '导出文件与源记录一致性', errors, warnings, evidence);
  }
  for (const name of REQUIRED_EXPORT_FILES) {
    if (!fs.existsSync(path.join(exportDir, name))) errors.push(`导出缺少 ${name}。`);
  }
  if (errors.length > 0) {
    return makeResult('export-consistency', '导出文件与源记录一致性', errors, warnings, evidence);
  }

  let meta;
  let records;
  let mediaManifest;
  try {
    meta = readJson(path.join(exportDir, 'export-meta.json'));
  } catch (error) {
    errors.push(`export-meta.json 非法：${error.message}`);
  }
  try {
    const recordsValue = readJson(path.join(exportDir, 'records.json'));
    records = recordsFromJson(recordsValue);
    if (!records) errors.push('records.json 必须是数组或包含 records 数组。');
  } catch (error) {
    errors.push(`records.json 非法：${error.message}`);
  }
  try {
    mediaManifest = readJson(path.join(exportDir, 'media-manifest.json'));
  } catch (error) {
    errors.push(`media-manifest.json 非法：${error.message}`);
  }
  if (!meta || !records || !mediaManifest) {
    return makeResult('export-consistency', '导出文件与源记录一致性', errors, warnings, evidence);
  }

  const ids = records.map((record) => record && record.recordNo);
  const missingIds = ids.filter((id) => typeof id !== 'string' || !id.trim());
  if (missingIds.length > 0) errors.push(`${missingIds.length} 条导出记录缺少 recordNo。`);
  const uniqueIds = new Set(ids.filter(Boolean));
  if (uniqueIds.size !== ids.filter(Boolean).length) errors.push('records.json 中 recordNo 不唯一。');
  const unusualIds = [...uniqueIds].filter((id) => !/^REC-\d{8}-\d{4,}$/.test(id));
  if (unusualIds.length > 0) {
    warnings.push(`recordNo 未采用 PRD 示例格式：${unusualIds.slice(0, 5).join('、')}`);
  }

  if (meta.recordCount !== records.length) {
    errors.push(`export-meta.recordCount=${String(meta.recordCount)}，records.json 实际 ${records.length}。`);
  }
  for (const key of ['schemaVersion', 'exportedAt', 'filters']) {
    if (!Object.prototype.hasOwnProperty.call(meta, key)) errors.push(`export-meta.json 缺少 ${key}。`);
  }

  const markdown = readText(path.join(exportDir, 'records.md'));
  for (const id of uniqueIds) {
    if (!markdown.includes(id)) errors.push(`records.md 缺少记录编号 ${id}。`);
  }
  const markdownIds = new Set(markdown.match(/REC-\d{8}-\d{4,}/g) || []);
  const extraMarkdownIds = [...markdownIds].filter((id) => !uniqueIds.has(id));
  if (extraMarkdownIds.length > 0) {
    errors.push(`records.md 出现 records.json 不存在的记录：${extraMarkdownIds.join('、')}`);
  }

  const manifestObjects = collectObjects(mediaManifest);
  const manifestRefs = manifestObjects.filter((item) => item.recordNo || item.recordId);
  for (const item of manifestRefs) {
    const recordNo = item.recordNo || item.recordId;
    if (!uniqueIds.has(recordNo)) errors.push(`媒体清单引用未知记录 ${recordNo}。`);
    const url = item.tempFileURL || item.temporaryUrl || item.url;
    if (/^https?:\/\//.test(String(url || '')) && !(item.expiresAt || item.expiredAt || item.expiration)) {
      errors.push(`媒体 ${item.mediaId || item.fileID || '(无编号)'} 有临时 URL 但未标注失效时间。`);
    }
  }
  for (const record of records) {
    for (const media of Array.isArray(record.media) ? record.media : []) {
      const found = manifestRefs.some((item) => {
        const recordNo = item.recordNo || item.recordId;
        const mediaId = item.mediaId || item.fileID || item.fileId;
        const expectedId = media.mediaId || media.fileID || media.fileId;
        return recordNo === record.recordNo && mediaId === expectedId;
      });
      if (!found) {
        errors.push(
          `媒体 ${record.recordNo}/${media.mediaId || media.fileID || media.fileId || '(无编号)'}`
          + ' 未映射到 media-manifest.json。',
        );
      }
    }
  }

  const readme = readText(path.join(exportDir, 'README_AI.md'));
  if (!/records\.json/i.test(readme) || !/(权威|authoritative)/i.test(readme)) {
    errors.push('README_AI.md 未说明 records.json 是权威数据源。');
  }

  let sourceRecordsPath = options.sourceRecords;
  if (!sourceRecordsPath) {
    const candidates = [
      path.join(root, 'tests', 'artifacts', 'source-records.json'),
      path.join(root, '.qa-artifacts', 'source-records.json'),
    ];
    sourceRecordsPath = candidates.find(fs.existsSync) || null;
  }
  if (!sourceRecordsPath) {
    errors.push(
      '缺少导出前权威记录快照；传 --source-records <JSON> 后才能证明导出没有静默丢字段。',
    );
  } else {
    try {
      const sourceRecords = recordsFromJson(readJson(sourceRecordsPath));
      if (!sourceRecords) throw new Error('必须是数组或包含 records 数组');
      const sourceById = new Map(sourceRecords.map((record) => [record.recordNo, record]));
      for (const record of records) {
        const source = sourceById.get(record.recordNo);
        if (!source) {
          errors.push(`导出记录 ${record.recordNo} 不存在于权威源快照。`);
          continue;
        }
        const differences = compareSourceValue(source, record);
        if (differences.missing.length > 0) {
          errors.push(
            `${record.recordNo} 导出丢字段：${differences.missing.slice(0, 12).join('、')}`
            + (differences.missing.length > 12 ? '…' : ''),
          );
        }
        if (differences.changed.length > 0) {
          errors.push(
            `${record.recordNo} 导出值被静默改变：${differences.changed.slice(0, 12).join('、')}`
            + (differences.changed.length > 12 ? '…' : ''),
          );
        }
      }
      evidence.push(`与权威源快照 ${relative(root, sourceRecordsPath)} 逐字段比较。`);
    } catch (error) {
      errors.push(`权威源记录快照不可用：${error.message}`);
    }
  }

  evidence.push(
    `检查导出目录 ${relative(root, exportDir)}：记录 ${records.length} 条、`
    + `媒体映射对象 ${manifestRefs.length} 个。`,
  );
  return makeResult('export-consistency', '导出文件与源记录一致性', errors, warnings, evidence);
}

function cssLengthToPx(number, unit) {
  const value = Number(number);
  return unit === 'rpx' ? value / 2 : value;
}

function extractOpeningTags(source, tagName) {
  const tags = [];
  const prefix = `<${tagName}`;
  let cursor = 0;
  while (cursor < source.length) {
    const start = source.indexOf(prefix, cursor);
    if (start < 0) break;
    const boundary = source[start + prefix.length];
    if (boundary && !/[\s/>]/.test(boundary)) {
      cursor = start + prefix.length;
      continue;
    }
    let quote = '';
    let index = start + prefix.length;
    for (; index < source.length; index += 1) {
      const character = source[index];
      if (quote) {
        if (character === quote) quote = '';
        continue;
      }
      if (character === '"' || character === "'") {
        quote = character;
        continue;
      }
      if (character === '>') {
        tags.push(source.slice(start, index + 1));
        index += 1;
        break;
      }
    }
    cursor = Math.max(start + prefix.length, index);
  }
  return tags;
}

function auditResponsiveStatic(options) {
  const {root} = options;
  const errors = [];
  const warnings = [];
  const evidence = [];
  const miniprogramDir = path.join(root, 'miniprogram');
  const wxssFiles = walkFiles(miniprogramDir, (file) => file.endsWith('.wxss'));
  const wxmlFiles = walkFiles(miniprogramDir, (file) => file.endsWith('.wxml'));
  if (wxssFiles.length === 0) {
    errors.push('没有 WXSS，无法做响应式静态检查。');
    return makeResult('responsive-static', '基础响应式与安全区静态检查', errors, warnings, evidence);
  }

  const buttonClasses = new Set();
  for (const file of wxmlFiles) {
    const source = readText(file);
    for (const button of extractOpeningTags(source, 'button')) {
      for (const className of extractStaticClasses(button)) {
        buttonClasses.add(className.name);
      }
    }
  }

  let fixedBottomBlocks = 0;
  let smallTouchTargets = 0;
  let smallText = 0;
  let usesRelativeUnits = false;
  for (const file of wxssFiles) {
    const source = readText(file);
    if (/(?:rpx|vw|vh)\b/.test(source)) usesRelativeUnits = true;
    for (const match of source.matchAll(
      /\b(?:width|min-width|max-width)\s*:\s*(320|360|375|390|440)px\b|\b(?:height|min-height|max-height)\s*:\s*(568|800|812|844|956)px\b/g,
    )) {
      errors.push(
        `${relative(root, file)}:${lineNumberAt(source, match.index)} 把参考设备视口硬编码进 WXSS：${match[0]}。`,
      );
    }
    for (const block of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = block[1].trim();
      const declarations = block[2];
      if (/position\s*:\s*fixed/.test(declarations) && /bottom\s*:\s*0(?:[;\s]|$)/.test(declarations)) {
        fixedBottomBlocks += 1;
        if (!/(?:env|constant)\(\s*safe-area-inset-bottom\s*\)/.test(source)) {
          errors.push(`${relative(root, file)} 的固定底部区域 ${selector} 没有底部安全区处理。`);
        }
      }
      const selectorClasses = [...selector.matchAll(/\.([A-Za-z_][\w-]*)/g)]
        .map((item) => item[1]);
      const mapsToButtonElement = selectorClasses.some((className) => (
        buttonClasses.has(className)
        || [...buttonClasses].some((buttonClass) => (
          /[-_]$/.test(buttonClass) && className.startsWith(buttonClass)
        ))
      ));
      if (
        /(?:btn|button|action|fab|icon-button|touch|tap)(?:\b|[-_])/i.test(selector)
        || mapsToButtonElement
      ) {
        const heights = [...declarations.matchAll(/\b(?:height|min-height)\s*:\s*([\d.]+)(rpx|px)\b/g)];
        if (heights.length > 0) {
          const largestHeight = Math.max(...heights.map((item) => cssLengthToPx(item[1], item[2])));
          if (largestHeight < 44) {
            smallTouchTargets += 1;
            errors.push(
              `${relative(root, file)} 的可点击选择器 ${selector} 显式高度约 ${largestHeight}px，小于 44px。`,
            );
          }
        }
      }
      for (const fontSize of declarations.matchAll(/\bfont-size\s*:\s*([\d.]+)(rpx|px)\b/g)) {
        if (cssLengthToPx(fontSize[1], fontSize[2]) < 11) {
          smallText += 1;
          warnings.push(`${relative(root, file)} 的 ${selector} 字号小于约 11px，请人工审查大字体。`);
        }
      }
      if (
        /^(?:page|\.page|\.page-shell)\b/.test(selector)
        && /overflow\s*:\s*hidden/.test(declarations)
        && /height\s*:\s*(?:100vh|\d+px)/.test(declarations)
      ) {
        errors.push(`${relative(root, file)} 的根页面同时固定高度和 overflow:hidden，长表单可能无法滚到底。`);
      }
    }
  }
  if (!usesRelativeUnits) errors.push('WXSS 未使用 rpx/vw/vh 等相对单位，无法证明基础跨尺寸适配。');

  const appJsonPath = path.join(miniprogramDir, 'app.json');
  const jsonFiles = walkFiles(miniprogramDir, (file) => file.endsWith('.json'));
  let customNavigation = false;
  for (const file of jsonFiles) {
    try {
      const json = readJson(file);
      if (json.navigationStyle === 'custom' || json.window?.navigationStyle === 'custom') {
        customNavigation = true;
      }
    } catch (error) {
      if (file === appJsonPath) errors.push(`app.json 非法，无法检查自定义导航：${error.message}`);
    }
  }
  if (customNavigation) {
    const jsCorpus = walkFiles(
      miniprogramDir,
      (file) => ['.js', '.mjs', '.ts'].includes(path.extname(file)),
    ).map(readText).join('\n');
    for (const api of ['getWindowInfo', 'getMenuButtonBoundingClientRect']) {
      if (!jsCorpus.includes(api)) errors.push(`使用自定义导航但未调用 wx.${api}() 获取真实运行尺寸。`);
    }
  }

  evidence.push(
    `扫描 WXSS ${wxssFiles.length} 个；固定底部区域 ${fixedBottomBlocks} 个；`
    + `小触控目标 ${smallTouchTargets} 个；小字号警告 ${smallText} 个；`
    + `WXML button class ${buttonClasses.size} 个；`
    + `自定义导航=${customNavigation ? '是' : '否'}。`,
  );
  return makeResult('responsive-static', '基础响应式与安全区静态检查', errors, warnings, evidence);
}

const CHECKS = [
  ['prd-schema-ui', auditPrdSchemaUi],
  ['wxml-crossref', auditWxmlCrossReferences],
  ['app-registration', auditAppRegistration],
  ['secret-scan', auditSecrets],
  ['scope-boundary', auditScopeBoundary],
  ['local-mode', auditLocalMode],
  ['export-consistency', auditExportConsistency],
  ['responsive-static', auditResponsiveStatic],
];

function runAudit(options) {
  const results = [];
  for (const [id, check] of CHECKS) {
    if (options.only && !options.only.has(id)) continue;
    results.push(check(options));
  }
  return {
    root: options.root,
    generatedAt: new Date().toISOString(),
    overallStatus: results.length > 0 && results.every((result) => result.status === 'PASS')
      ? 'PASS'
      : 'FAIL',
    results,
  };
}

function printHuman(report) {
  console.log(`KFCD（开饭成功）本地 QA：${report.overallStatus}`);
  console.log(`项目：${report.root}`);
  for (const result of report.results) {
    console.log(`\n[${result.status}] ${result.id} — ${result.title}`);
    for (const item of result.evidence) console.log(`  evidence: ${item}`);
    for (const item of result.errors) console.log(`  error: ${item}`);
    for (const item of result.warnings) console.log(`  warning: ${item}`);
  }
}

if (require.main === module) {
  try {
    const options = parseArguments(process.argv.slice(2));
    if (options.help) {
      console.log(usage());
      process.exit(0);
    }
    const report = runAudit(options);
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else printHuman(report);
    process.exitCode = report.overallStatus === 'PASS' ? 0 : 1;
  } catch (error) {
    console.error(`QA 脚本错误：${error.message}`);
    process.exitCode = 2;
  }
}

module.exports = {
  auditAppRegistration,
  auditExportConsistency,
  auditLocalMode,
  auditPrdSchemaUi,
  auditResponsiveStatic,
  auditScopeBoundary,
  auditSecrets,
  auditWxmlCrossReferences,
  compareSourceValue,
  extractEventHandlers,
  extractMustacheMethodCalls,
  extractStaticClasses,
  extractWxmlTags,
  jsDefinesMethod,
  parseArguments,
  printHuman,
  runAudit,
};
