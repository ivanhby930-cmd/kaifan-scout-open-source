'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {createEmptyRecord} = require('../miniprogram/domain/record');
const {
  createStoreProfile,
  storeKey,
  validateStoreProfile,
} = require('../miniprogram/domain/store-profile');
const {
  calculateFromProfile,
  profileInput,
} = require('../miniprogram/services/business-estimate-service');
const {
  LocalRepository,
  memoryStorage,
} = require('../miniprogram/repositories/local-repository');

function repository() {
  return new LocalRepository({storage: memoryStorage(), demoMode: false});
}

function loadPage(t, modulePath) {
  const originalPage = global.Page;
  let definition;
  global.Page = (value) => {
    definition = value;
  };
  const resolved = require.resolve(modulePath);
  delete require.cache[resolved];
  require(modulePath);
  t.after(() => {
    delete require.cache[resolved];
    if (typeof originalPage === 'undefined') delete global.Page;
    else global.Page = originalPage;
  });
  return definition;
}

function pageInstance(definition) {
  const page = {...definition, data: structuredClone(definition.data)};
  page.setData = function setData(patch) {
    Object.assign(this.data, patch);
  };
  return page;
}

test('侦察记录可同步为带固定单位来源的店铺档案，并拒绝倒置区间', () => {
  const repo = repository();
  const record = createEmptyRecord('mode', {recordNo: 'REC-20260729-STORE-1'});
  record.facts = '现场估算店铺空间与菜单';
  record.classification = {
    storeName: '__proto__',
    majorCategory: '中式正餐',
    minorCategory: '江西小炒',
    venueType: '购物中心',
    floorLevel: 'B1',
  };
  record.location.name = '测试中心';
  record.storeSnapshot.space.areaMinSqm = '55';
  record.storeSnapshot.space.areaMaxSqm = '65';
  record.storeSnapshot.space.frontageWidthM = '6.5';
  record.storeSnapshot.space.ceilingHeightM = '3.8';
  record.storeSnapshot.menu.signatureDish1Name = '莲花血鸭';
  record.storeSnapshot.menu.signatureDish1Price = '68';
  repo.save(record);

  const profile = repo.syncStoreProfileFromRecord(record);
  assert.match(profile.storeKey, /^store:v1:/);
  assert.equal(profile.storeKey, storeKey('__proto__', '测试中心'));
  assert.equal(profile.space.areaMinSqm, '55');
  assert.equal(profile.space.frontageWidthM, '6.5');
  assert.equal(profile.menu.signatureDish1Name, '莲花血鸭');
  assert.equal(repo.getStoreProfile(profile.storeKey).storeName, '__proto__');

  const invalid = structuredClone(profile);
  invalid.space.areaMinSqm = '80';
  invalid.space.areaMaxSqm = '60';
  assert.ok(validateStoreProfile(invalid).includes('预估面积最小值不能大于最大值'));

  profile.space.areaMinSqm = '100';
  profile.space.areaMaxSqm = '120';
  profile.menu.averageSpend = '88';
  repo.saveStoreProfile(profile);
  const partial = createEmptyRecord('product', {recordNo: 'REC-20260729-STORE-2'});
  partial.facts = '只补充一道招牌菜，不应清空店铺已有估算';
  partial.classification = structuredClone(record.classification);
  partial.location.name = '测试中心';
  partial.storeSnapshot.menu.signatureDish2Name = '辣椒炒肉';
  partial.storeSnapshot.menu.signatureDish2Price = '42';
  const merged = repo.syncStoreProfileFromRecord(partial);
  assert.equal(merged.space.areaMinSqm, '100');
  assert.equal(merged.space.areaMaxSqm, '120');
  assert.equal(merged.menu.averageSpend, '88');
  assert.equal(merged.menu.signatureDish2Price, '42');
});

test('店铺部分输入只计算可支持指标，员工数需前厅与后厨均已填写', () => {
  const profile = createStoreProfile({
    storeName: '部分输入测试店',
    space: {areaMinSqm: '40', areaMaxSqm: '60'},
    menu: {
      signatureDish1Price: '28',
      signatureDish2Price: '38',
      signatureDish3Price: '48',
    },
    operations: {
      dailyCustomers: '80',
      businessDays: '26',
      frontStaff: '2',
    },
  });
  const input = profileInput(profile);
  assert.equal(input.areaSqm, 50);
  assert.equal(input.employeeCount, '');
  const result = calculateFromProfile(profile);
  assert.equal(result.scenarios.baseline.averageTicket.value, 38);
  assert.equal(result.scenarios.baseline.metrics.monthlyRevenue.value, 79040);
  assert.equal(result.scenarios.baseline.metrics.revenuePerSqmPerMonth.value, 1580.8);
  assert.equal(result.scenarios.baseline.metrics.laborEfficiency, undefined);

  profile.space.areaMinSqm = '80';
  profile.space.areaMaxSqm = '60';
  const invalidRange = calculateFromProfile(profile);
  assert.equal(invalidRange.scenarios.baseline.metrics.monthlyRevenue.value, 79040);
  assert.equal(invalidRange.scenarios.baseline.metrics.revenuePerSqmPerMonth, undefined);
  assert.ok(invalidRange.validationErrors.some((item) => (
    item.code === 'INVALID_RANGE'
    && item.message.includes('面积最小值不能大于最大值')
  )));
});

test('经营测算页可在本地公式模式完成计算并同步版本化快照到店铺档案', async (t) => {
  const originalGetApp = global.getApp;
  const originalWx = global.wx;
  t.after(() => {
    if (typeof originalGetApp === 'undefined') delete global.getApp;
    else global.getApp = originalGetApp;
    if (typeof originalWx === 'undefined') delete global.wx;
    else global.wx = originalWx;
  });
  const repo = repository();
  const toasts = [];
  global.getApp = () => ({
    globalData: {
      repository: repo,
      env: {
        DEMO_MODE: true,
        CLOUD_ENABLED: false,
        ESTIMATOR_AI_ENABLED: false,
      },
    },
  });
  global.wx = {
    showToast(options) {
      toasts.push(options.title);
    },
  };
  const page = pageInstance(loadPage(t, '../miniprogram/pages/estimator/index'));
  await page.onLoad({});
  for (const [path, value] of [
    ['storeName', '经营测算测试店'],
    ['locationText', '测试中心 B1'],
    ['menu.averageSpend', '45'],
    ['operations.dailyCustomers', '100'],
    ['operations.businessDays', '26'],
  ]) {
    page.onFieldInput({
      currentTarget: {dataset: {path}},
      detail: {value},
    });
  }
  page.calculate();
  assert.equal(page.data.result.availableCount, 2);
  assert.equal(page.data.result.scenarios[1].label, '基准');
  await page.syncToStore();

  const key = storeKey('经营测算测试店', '测试中心 B1');
  const profile = repo.getStoreProfile(key);
  const history = repo.businessEstimates(key);
  assert.ok(profile.latestEstimateId);
  assert.equal(history.length, 1);
  assert.equal(history[0].formulaVersion, 'business-estimator-v1');
  assert.equal(history[0].source, 'formula_only');
  assert.equal(history[0].input.profile.storeName, '经营测算测试店');
  assert.equal(history[0].result.scenarios.baseline.metrics.monthlyRevenue.value, 117000);
  assert.ok(toasts.includes('已同步到店铺档案'));
});

test('从店铺档案进入测算时可直接带入尚未手动保存的侦察字段', async (t) => {
  const originalGetApp = global.getApp;
  const originalWx = global.wx;
  t.after(() => {
    if (typeof originalGetApp === 'undefined') delete global.getApp;
    else global.getApp = originalGetApp;
    if (typeof originalWx === 'undefined') delete global.wx;
    else global.wx = originalWx;
  });
  const repo = repository();
  const record = createEmptyRecord('site', {recordNo: 'REC-20260729-ESTIMATOR-PREFILL'});
  record.facts = '现场估算门店尺寸';
  record.classification = {
    storeName: '未保存档案测试店',
    majorCategory: '中式正餐',
    minorCategory: '江西小炒',
    venueType: '购物中心',
    floorLevel: 'B1',
  };
  record.location.name = '测试商场';
  record.storeSnapshot.space.areaMinSqm = '50';
  record.storeSnapshot.space.areaMaxSqm = '60';
  repo.save(record);
  global.getApp = () => ({
    globalData: {
      repository: repo,
      env: {
        DEMO_MODE: true,
        CLOUD_ENABLED: false,
        ESTIMATOR_AI_ENABLED: false,
      },
    },
  });
  global.wx = {showToast() {}};

  const page = pageInstance(loadPage(t, '../miniprogram/pages/estimator/index'));
  const key = storeKey('未保存档案测试店', '测试商场');
  await page.onLoad({storeKey: encodeURIComponent(key)});

  assert.equal(page.data.loadedFromStore, true);
  assert.equal(page.profile.storeName, '未保存档案测试店');
  assert.equal(page.profile.space.areaMinSqm, '50');
  assert.equal(page.profile.space.areaMaxSqm, '60');
});

test('正式 AI 调用失败时仍立即返回本机公式结果且不伪装 AI 成功', async (t) => {
  const originalGetApp = global.getApp;
  const originalWx = global.wx;
  t.after(() => {
    if (typeof originalGetApp === 'undefined') delete global.getApp;
    else global.getApp = originalGetApp;
    if (typeof originalWx === 'undefined') delete global.wx;
    else global.wx = originalWx;
  });
  const repo = repository();
  const toasts = [];
  global.getApp = () => ({
    globalData: {
      repository: repo,
      env: {
        DEMO_MODE: false,
        CLOUD_ENABLED: true,
        CLOUD_ENV_ID: 'test-env',
        ESTIMATOR_AI_ENABLED: true,
      },
    },
  });
  global.wx = {
    cloud: {
      callFunction: async () => {
        throw new Error('upstream unavailable');
      },
    },
    showToast(options) {
      toasts.push(options.title);
    },
  };
  const page = pageInstance(loadPage(t, '../miniprogram/pages/estimator/index'));
  await page.onLoad({});
  for (const [path, value] of [
    ['menu.averageSpend', '50'],
    ['operations.dailyCustomers', '80'],
    ['operations.businessDays', '25'],
  ]) {
    page.onFieldInput({
      currentTarget: {dataset: {path}},
      detail: {value},
    });
  }

  await page.calculateWithAi();
  assert.equal(page.data.result.scenarios[1].rows.find(
    (row) => row.key === 'monthlyRevenue',
  ).value, '100,000 元 / 月');
  assert.equal(page.data.syncStatus, 'AI 暂不可用，已保留本机公式结果');
  assert.equal(page.aiSupplement, null);
  assert.ok(toasts.includes('AI 暂不可用，已使用本机公式'));
});
