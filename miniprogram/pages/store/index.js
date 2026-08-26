const { clone, getByPath, setByPath } = require("../../domain/value-utils");
const {
  profileFromRecord,
  recordLocationText,
  storeKey,
} = require("../../domain/store-profile");
const { CONFIDENCE_LEVELS, ESTIMATE_SOURCES } = require("../../domain/record-schema");
const { formatDate, recordCard } = require("../../utils/presentation");

const SECTIONS = [
  {
    id: "space",
    title: "空间估算",
    description: "按现场观察填写，数值与来源一起保存。",
    fields: [
      { path: "space.areaMinSqm", label: "营业面积最小值", unit: "㎡" },
      { path: "space.areaMaxSqm", label: "营业面积最大值", unit: "㎡" },
      { path: "space.frontageWidthM", label: "门头展示面宽", unit: "米" },
      { path: "space.depthM", label: "预估纵深", unit: "米" },
      { path: "space.ceilingHeightM", label: "层高", unit: "米" },
      { path: "space.source", label: "信息来源", control: "select", options: ESTIMATE_SOURCES },
      { path: "space.confidence", label: "可信度", control: "select", options: CONFIDENCE_LEVELS },
    ],
  },
  {
    id: "menu",
    title: "菜单与客单",
    description: "客单价问不到时可留空，经营测算会标明推算依据。",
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
    title: "经营观察",
    description: "只填能确认或合理估算的项目，不完整也可以测算。",
    fields: [
      { path: "operations.seats", label: "座位数", unit: "席" },
      { path: "operations.frontStaff", label: "前厅人数", unit: "人" },
      { path: "operations.kitchenStaff", label: "后厨人数", unit: "人" },
      { path: "operations.businessDays", label: "每月营业天数", unit: "天" },
      { path: "operations.dailyCustomers", label: "每日顾客数", unit: "人 / 天" },
      { path: "operations.monthlyRent", label: "月租", unit: "元 / 月" },
      { path: "operations.monthlyPayroll", label: "月人工成本", unit: "元 / 月" },
      { path: "operations.foodCostRate", label: "食材成本率", unit: "%" },
      { path: "operations.source", label: "信息来源", control: "select", options: ESTIMATE_SOURCES },
      { path: "operations.confidence", label: "可信度", control: "select", options: CONFIDENCE_LEVELS },
    ],
  },
];

function fieldViews(profile) {
  return SECTIONS.map((section) => ({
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
      };
    }),
  }));
}

function numberText(value) {
  return Number.isFinite(Number(value))
    ? Number(value).toLocaleString("zh-CN", { maximumFractionDigits: 2 })
    : "";
}

function estimateView(snapshot) {
  const result = snapshot.result || snapshot;
  const baseline = result.scenarios && result.scenarios.baseline;
  const metrics = [];
  if (baseline && baseline.averageTicket) {
    metrics.push({
      label: "测算客单价",
      display: `${numberText(baseline.averageTicket.value)} 元 / 人`,
    });
  }
  Object.entries((baseline && baseline.metrics) || {}).forEach(([key, metric]) => {
    const labels = {
      dailyRevenue: "单日营收",
      monthlyRevenue: "月营收",
      revenuePerSqmPerMonth: "月平效",
      laborEfficiency: "月人效",
      laborCostRate: "人工成本率",
      rentCostRate: "租金成本率",
    };
    const unit = {
      "CNY/day": "元 / 天",
      "CNY/month": "元 / 月",
      "CNY/sqm/month": "元 / ㎡ / 月",
      "CNY/person/month": "元 / 人 / 月",
    }[metric.unit] || metric.unit;
    metrics.push({
      label: labels[key] || key,
      display: metric.unit === "ratio"
        ? `${(Number(metric.value) * 100).toFixed(1)}%`
        : `${numberText(metric.value)} ${unit || ""}`.trim(),
    });
  });
  const missingLabels = {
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
  const missing = [...new Set(Object.values((baseline && baseline.missingInputs) || {}).flat())]
    .map((key) => missingLabels[key] || key);
  const input = snapshot.input && snapshot.input.profile || {};
  const operations = input.operations || {};
  const menu = input.menu || {};
  const space = input.space || {};
  const inputSummary = [
    menu.averageSpend && `客单 ${menu.averageSpend} 元`,
    operations.dailyCustomers && `客流 ${operations.dailyCustomers} 人 / 天`,
    operations.businessDays && `营业 ${operations.businessDays} 天 / 月`,
    (space.areaMinSqm || space.areaMaxSqm) && `面积 ${space.areaMinSqm || "?"}–${space.areaMaxSqm || "?"} ㎡`,
    (operations.frontStaff || operations.kitchenStaff)
      && `人员 ${operations.frontStaff || 0}+${operations.kitchenStaff || 0} 人`,
  ].filter(Boolean).join(" · ");
  const sources = {
    formula_only: "本机公式",
    ai_assisted: "AI 补充假设 + 本机公式",
  };
  return {
    estimateId: snapshot.estimateId,
    createdText: formatDate(snapshot.createdAt, true),
    confidence: result.confidence
      || snapshot.confidence
      || (baseline && baseline.averageTicket && baseline.averageTicket.confidence === "high" ? "高" : "低"),
    sourceText: sources[snapshot.source] || snapshot.source || "来源待补",
    formulaVersion: snapshot.formulaVersion || "版本待补",
    inputSummary: inputSummary || "输入快照暂未填写可概括字段",
    missingText: missing.join("、"),
    metrics: metrics.map((metric) => ({
      label: metric.label || "测算指标",
      value: metric.display || "暂不可算",
    })),
  };
}

Page({
  data: {
    loading: true,
    error: "",
    profile: null,
    sections: [],
    records: [],
    estimates: [],
    saveStatus: "尚未修改",
  },

  onLoad(options) {
    this.profileKey = decodeURIComponent(options.storeKey || "");
  },

  async onShow() {
    this.repository = getApp().globalData.repository;
    await this.loadProfile();
  },

  async loadProfile() {
    this.setData({ loading: true, error: "" });
    try {
      if (typeof this.repository.ready === "function") await this.repository.ready();
      const all = this.repository.allRecords().filter((record) => !record.deletedAt);
      const matching = all.filter((record) => storeKey(
        record.classification && record.classification.storeName,
        recordLocationText(record),
      ) === this.profileKey);
      let profile = this.repository.getStoreProfile(this.profileKey);
      if (!profile && matching.length) {
        profile = matching.reduce(
          (current, record) => profileFromRecord(record, current),
          null,
        );
      }
      if (!profile && this.profileKey) {
        profile = matching.length ? profileFromRecord(matching[0]) : null;
      }
      if (!profile || !profile.storeName) throw new Error("找不到对应的店铺档案");
      this.profile = clone(profile);
      this.profileKey = profile.storeKey;
      const estimates = this.repository.businessEstimates(profile.storeKey).map(estimateView);
      this.setData({
        loading: false,
        profile: clone(profile),
        sections: fieldViews(profile),
        records: matching.map(recordCard),
        estimates,
        saveStatus: "尚未修改",
      });
    } catch (error) {
      this.setData({
        loading: false,
        error: `${error.message || "店铺档案读取失败"}；原数据没有被修改`,
      });
    }
  },

  onFieldInput(event) {
    setByPath(this.profile, event.currentTarget.dataset.path, event.detail.value);
    this.setData({
      sections: fieldViews(this.profile),
      saveStatus: "有修改未保存",
    });
  },

  onFieldSelect(event) {
    const path = event.currentTarget.dataset.path;
    const field = SECTIONS.flatMap((section) => section.fields)
      .find((item) => item.path === path);
    const options = (field && field.options) || [];
    setByPath(this.profile, path, options[Number(event.detail.value)] || "");
    this.setData({
      sections: fieldViews(this.profile),
      saveStatus: "有修改未保存",
    });
  },

  async saveProfile() {
    try {
      const saved = await this.repository.saveStoreProfile(this.profile);
      this.profile = clone(saved);
      this.profileKey = saved.storeKey;
      this.setData({
        profile: clone(saved),
        sections: fieldViews(saved),
        saveStatus: "已保存到店铺档案",
      });
      wx.showToast({ title: "店铺档案已保存", icon: "success" });
    } catch (error) {
      wx.showToast({ title: error.message || "档案保存失败", icon: "none" });
    }
  },

  openEstimator() {
    wx.navigateTo({
      url: `/pages/estimator/index?storeKey=${encodeURIComponent(this.profileKey)}`,
    });
  },

  openRecord(event) {
    wx.navigateTo({
      url: `/pages/detail/index?recordNo=${encodeURIComponent(event.currentTarget.dataset.recordNo)}`,
    });
  },
});
