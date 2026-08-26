const { clone, getByPath, setByPath } = require("../../domain/value-utils");
const {
  createStoreProfile,
  normalizeStoreProfile,
  profileFromRecord,
  recordLocationText,
  storeKey,
} = require("../../domain/store-profile");
const {
  CONFIDENCE_LEVELS,
  DINING_CATEGORIES,
  ESTIMATE_SOURCES,
  FLOOR_LEVELS,
  VENUE_TYPES,
  minorCategoriesFor,
} = require("../../domain/record-schema");
const {
  calculateFromProfile,
  profileInput,
  requestAiEstimate,
} = require("../../services/business-estimate-service");

const FORMULA_VERSION = "business-estimator-v1";
const SCENARIO_LABELS = {
  conservative: "保守",
  baseline: "基准",
  optimistic: "乐观",
};
const METRIC_LABELS = {
  dailyRevenue: "单日营收",
  monthlyRevenue: "月营收",
  revenuePerSqmPerMonth: "月平效",
  laborEfficiency: "月人效",
  laborCostRate: "人工成本率",
  rentCostRate: "租金成本率",
};
const MISSING_LABELS = {
  averageTicketOrSignatureDishPrices: "客单价或招牌菜价位",
  dailyCustomerCount: "每日顾客数",
  operatingDaysPerMonth: "每月营业天数",
  areaSqm: "营业面积",
  positiveAreaSqm: "大于 0 的营业面积",
  employeeCount: "完整的前厅与后厨人数",
  positiveEmployeeCount: "大于 0 的员工总数",
  monthlyLaborCost: "月人工成本",
  monthlyRent: "月租",
  positiveMonthlyRevenue: "大于 0 的月营收",
};

function sectionDefinitions(profile) {
  return [
    {
      id: "identity",
      title: "店铺与位置",
      description: "从店铺档案进入时自动带入；单独测算也可以临时填写。",
      fields: [
        { path: "storeName", label: "店铺 / 铺位名称", control: "text", placeholder: "同步到档案时必填" },
        { path: "locationText", label: "地点", control: "text", placeholder: "商圈、商场或街道" },
        { path: "classification.majorCategory", label: "大品类", control: "select", options: DINING_CATEGORIES.map((item) => item.value) },
        { path: "classification.minorCategory", label: "小品类", control: "select", options: minorCategoriesFor(profile.classification.majorCategory) },
        { path: "classification.venueType", label: "位置", control: "select", options: VENUE_TYPES },
        { path: "classification.floorLevel", label: "楼层", control: "select", options: FLOOR_LEVELS },
      ],
    },
    {
      id: "space",
      title: "空间估算",
      description: "面积可填范围，平效使用范围中值并保留原始上下限。",
      fields: [
        { path: "space.areaMinSqm", label: "营业面积最小值", unit: "㎡" },
        { path: "space.areaMaxSqm", label: "营业面积最大值", unit: "㎡" },
        { path: "space.frontageWidthM", label: "门头展示面宽", unit: "米" },
        { path: "space.ceilingHeightM", label: "层高", unit: "米" },
        { path: "space.source", label: "信息来源", control: "select", options: ESTIMATE_SOURCES },
        { path: "space.confidence", label: "可信度", control: "select", options: CONFIDENCE_LEVELS },
      ],
    },
    {
      id: "menu",
      title: "菜单与客单",
      description: "客单价可留空；系统会用最多三道招牌菜价位生成低可信度区间。",
      fields: [
        { path: "menu.priceMin", label: "菜单最低价", unit: "元" },
        { path: "menu.priceMax", label: "菜单最高价", unit: "元" },
        { path: "menu.signatureDish1Name", label: "招牌菜一", control: "text", placeholder: "菜名" },
        { path: "menu.signatureDish1Price", label: "招牌菜一价位", unit: "元" },
        { path: "menu.signatureDish2Name", label: "招牌菜二", control: "text", placeholder: "菜名" },
        { path: "menu.signatureDish2Price", label: "招牌菜二价位", unit: "元" },
        { path: "menu.signatureDish3Name", label: "招牌菜三", control: "text", placeholder: "菜名" },
        { path: "menu.signatureDish3Price", label: "招牌菜三价位", unit: "元" },
        { path: "menu.averageSpend", label: "预估客单价", unit: "元 / 人" },
        { path: "menu.source", label: "信息来源", control: "select", options: ESTIMATE_SOURCES },
        { path: "menu.confidence", label: "可信度", control: "select", options: CONFIDENCE_LEVELS },
      ],
    },
    {
      id: "operations",
      title: "经营输入",
      description: "不用全部填完；系统只计算已有依据支持的指标。",
      fields: [
        { path: "operations.dailyCustomers", label: "每日顾客数", unit: "人 / 天" },
        { path: "operations.businessDays", label: "每月营业天数", unit: "天" },
        { path: "operations.seats", label: "座位数", unit: "席" },
        { path: "operations.frontStaff", label: "前厅人数", unit: "人" },
        { path: "operations.kitchenStaff", label: "后厨人数", unit: "人" },
        { path: "operations.monthlyPayroll", label: "月人工成本", unit: "元 / 月" },
        { path: "operations.monthlyRent", label: "月租", unit: "元 / 月" },
        { path: "operations.foodCostRate", label: "食材成本率", unit: "%" },
        { path: "operations.source", label: "信息来源", control: "select", options: ESTIMATE_SOURCES },
        { path: "operations.confidence", label: "可信度", control: "select", options: CONFIDENCE_LEVELS },
      ],
    },
  ];
}

function fieldViews(profile) {
  return sectionDefinitions(profile).map((section) => ({
    ...section,
    fields: section.fields.map((field) => {
      const value = getByPath(profile, field.path);
      const options = field.options || [];
      return {
        control: "number",
        inputType: [
          "operations.seats",
          "operations.frontStaff",
          "operations.kitchenStaff",
          "operations.businessDays",
          "operations.dailyCustomers",
        ].includes(field.path) ? "number" : "digit",
        placeholder: "可留空",
        ...field,
        value: value == null ? "" : String(value),
        optionIndex: Math.max(0, options.indexOf(value)),
        disabled: field.path === "classification.minorCategory" && !options.length,
      };
    }),
  }));
}

function formatValue(value, unit) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "暂不可算";
  if (unit === "ratio") return `${(number * 100).toFixed(1)}%`;
  const formatted = number.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  const units = {
    "CNY/day": "元 / 天",
    "CNY/month": "元 / 月",
    "CNY/sqm/month": "元 / ㎡ / 月",
    "CNY/person/month": "元 / 人 / 月",
    "CNY/person": "元 / 人",
  };
  return `${formatted} ${units[unit] || unit || ""}`.trim();
}

function resultView(result) {
  const baseline = result.scenarios.baseline;
  const missing = [...new Set(
    Object.values(baseline.missingInputs || {}).flat(),
  )].map((key) => MISSING_LABELS[key] || key);
  const scenarios = Object.entries(result.scenarios).map(([key, scenario]) => {
    const ticket = scenario.averageTicket;
    const rows = [];
    if (ticket) {
      rows.push({
        key: "averageTicket",
        label: "测算客单价",
        value: formatValue(ticket.value, "CNY/person"),
        confidence: ticket.confidence === "high" ? "高" : "低",
        basis: ticket.provenance === "known_average_ticket"
          ? "采用已填写客单价"
          : "由三道招牌菜价位推算",
      });
    }
    Object.entries(scenario.metrics || {}).forEach(([metricKey, metric]) => {
      rows.push({
        key: metricKey,
        label: METRIC_LABELS[metricKey] || metricKey,
        value: formatValue(metric.value, metric.unit),
        confidence: metric.confidence === "high" ? "高" : "低",
        basis: metric.basis && metric.basis.formula,
      });
    });
    return {
      key,
      label: SCENARIO_LABELS[key],
      rows,
    };
  });
  return {
    raw: result,
    scenarios,
    missing,
    validationErrors: result.validationErrors.map((item) => item.message),
    confidence: baseline.averageTicket && baseline.averageTicket.confidence === "high"
      ? "高"
      : "低",
    availableCount: baseline.availableMetrics.length,
  };
}

function estimateId(now = new Date()) {
  return `EST-${now.toISOString().replace(/\D/g, "").slice(0, 17)}-${Math.random().toString(36).slice(2, 8)}`;
}

Page({
  data: {
    sections: [],
    result: null,
    demoMode: true,
    aiEnabled: false,
    calculating: false,
    syncStatus: "未同步",
    loadedFromStore: false,
  },

  async onLoad(options) {
    this.repository = getApp().globalData.repository;
    this.env = getApp().globalData.env;
    const key = decodeURIComponent(options.storeKey || "");
    let existing = null;
    try {
      if (typeof this.repository.ready === "function") {
        await this.repository.ready();
      }
      existing = key ? this.repository.getStoreProfile(key) : null;
      if (!existing && key) {
        existing = this.repository.allRecords()
          .filter((record) => !record.deletedAt)
          .filter((record) => storeKey(
            record.classification && record.classification.storeName,
            recordLocationText(record),
          ) === key)
          .reduce((profile, record) => profileFromRecord(record, profile), null);
      }
    } catch (error) {
      wx.showToast({ title: error.message || "云端档案读取失败", icon: "none" });
    }
    this.profile = existing || createStoreProfile();
    this.loadedStoreKey = key;
    this.setData({
      sections: fieldViews(this.profile),
      demoMode: this.env.DEMO_MODE,
      aiEnabled: !this.env.DEMO_MODE
        && this.env.CLOUD_ENABLED
        && this.env.ESTIMATOR_AI_ENABLED,
      loadedFromStore: Boolean(existing),
    });
  },

  onFieldInput(event) {
    this.aiSupplement = null;
    setByPath(this.profile, event.currentTarget.dataset.path, event.detail.value);
    this.setData({
      sections: fieldViews(this.profile),
      result: null,
      syncStatus: "输入已修改，需重新测算",
    });
  },

  onFieldSelect(event) {
    this.aiSupplement = null;
    const path = event.currentTarget.dataset.path;
    const field = sectionDefinitions(this.profile)
      .flatMap((section) => section.fields)
      .find((item) => item.path === path);
    const options = (field && field.options) || [];
    setByPath(this.profile, path, options[Number(event.detail.value)] || "");
    if (path === "classification.majorCategory") {
      const allowed = minorCategoriesFor(this.profile.classification.majorCategory);
      if (!allowed.includes(this.profile.classification.minorCategory)) {
        this.profile.classification.minorCategory = "";
      }
    }
    this.setData({
      sections: fieldViews(this.profile),
      result: null,
      syncStatus: "输入已修改，需重新测算",
    });
  },

  calculate() {
    this.aiSupplement = null;
    this.setData({ calculating: true });
    try {
      const view = resultView(calculateFromProfile(this.profile));
      this.lastResult = view.raw;
      this.setData({
        result: view,
        calculating: false,
        syncStatus: "本机公式测算完成，尚未同步",
      });
    } catch (error) {
      this.setData({ calculating: false });
      wx.showToast({ title: error.message || "测算失败", icon: "none" });
    }
  },

  async calculateWithAi() {
    if (!this.data.aiEnabled) {
      wx.showToast({ title: "正式云环境尚未启用 AI 测算", icon: "none" });
      return;
    }
    const fallback = resultView(calculateFromProfile(this.profile));
    this.setData({ calculating: true });
    try {
      const result = await requestAiEstimate(this.profile, this.env);
      this.aiSupplement = result.aiSupplement || null;
      this.lastResult = result.formulaResult || result;
      this.setData({
        result: resultView(this.lastResult),
        calculating: false,
        syncStatus: "AI 已补充假设，金额仍由本机公式计算，尚未同步",
      });
    } catch (error) {
      this.aiSupplement = null;
      this.lastResult = fallback.raw;
      this.setData({
        result: fallback,
        calculating: false,
        syncStatus: "AI 暂不可用，已保留本机公式结果",
      });
      wx.showToast({ title: "AI 暂不可用，已使用本机公式", icon: "none" });
    }
  },

  async syncToStore() {
    if (!this.lastResult) {
      wx.showToast({ title: "请先完成一次测算", icon: "none" });
      return;
    }
    try {
      const normalized = normalizeStoreProfile(this.profile);
      const now = new Date();
      const snapshot = {
        estimateId: estimateId(now),
        storeKey: storeKey(normalized.storeName, normalized.locationText),
        createdAt: now.toISOString(),
        formulaVersion: FORMULA_VERSION,
        source: this.aiSupplement ? "ai_assisted" : "formula_only",
        input: {
          profile: clone(normalized),
          normalized: profileInput(normalized),
        },
        result: {
          ...clone(this.lastResult),
          confidence: this.data.result.confidence,
          aiSupplement: clone(this.aiSupplement),
        },
      };
      await this.repository.saveBusinessEstimate(snapshot);
      normalized.latestEstimateId = snapshot.estimateId;
      const savedProfile = await this.repository.saveStoreProfile(normalized);
      this.profile = clone(savedProfile);
      this.loadedStoreKey = savedProfile.storeKey;
      this.setData({
        sections: fieldViews(savedProfile),
        syncStatus: "测算快照已同步到店铺档案",
      });
      wx.showToast({ title: "已同步到店铺档案", icon: "success" });
    } catch (error) {
      wx.showToast({ title: error.message || "同步失败", icon: "none" });
    }
  },
});
