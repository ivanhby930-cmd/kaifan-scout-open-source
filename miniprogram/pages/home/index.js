const {
  DINING_CATEGORIES,
  FLOOR_LEVELS,
  RECORD_TYPES,
  STATUSES,
  VENUE_TYPES,
  minorCategoriesFor,
} = require("../../domain/record-schema");
const { storeKey } = require("../../domain/store-profile");
const { recordCard } = require("../../utils/presentation");

function emptyFilters() {
  return {
    types: [],
    statuses: [],
    tags: [],
    majorCategories: [],
    minorCategories: [],
    venueTypes: [],
    floorLevels: [],
    hiddenTags: [],
    keyword: "",
    location: "",
    startAt: "",
    endAt: "",
    includeDeleted: false,
    deletedOnly: false,
  };
}

function toggle(values, value) {
  return values.includes(value)
    ? values.filter((item) => item !== value)
    : [...values, value];
}

function filterControls(filters, tags) {
  const minorCategories = (filters.majorCategories || [])
    .flatMap(minorCategoriesFor)
    .filter((value, index, values) => values.indexOf(value) === index);
  return {
    filterMajorCategories: DINING_CATEGORIES.map((item) => ({
      ...item,
      selected: filters.majorCategories.includes(item.value),
    })),
    filterMinorCategories: minorCategories.map((value) => ({
      value,
      selected: filters.minorCategories.includes(value),
    })),
    filterVenueTypes: VENUE_TYPES.map((value) => ({
      value,
      selected: filters.venueTypes.includes(value),
    })),
    filterFloorLevels: FLOOR_LEVELS.map((value) => ({
      value,
      selected: filters.floorLevels.includes(value),
    })),
    filterTypes: RECORD_TYPES.map((item) => ({
      ...item,
      selected: filters.types.includes(item.value),
    })),
    filterStatuses: STATUSES.map((item) => ({
      ...item,
      selected: filters.statuses.includes(item.value),
    })),
    filterTags: (tags || []).map((item) => ({
      ...item,
      selected: filters.tags.includes(item.label),
    })),
    startDateLabel: filters.startAt ? filters.startAt.slice(0, 10) : "开始日期",
    endDateLabel: filters.endAt ? filters.endAt.slice(0, 10) : "结束日期",
  };
}

function classificationSummary(filters) {
  const category = [
    filters.majorCategories.join("、"),
    filters.minorCategories.join("、"),
  ].filter(Boolean).join(" › ");
  const place = [
    filters.venueTypes.join("、"),
    filters.floorLevels.join("、"),
  ].filter(Boolean).join(" · ");
  return [category, place].filter(Boolean).join(" · ")
    || "大品类 → 小品类 → 位置 → 楼层";
}

function groupCards(cards, profiles = []) {
  const groups = new Map();
  cards.forEach((card) => {
    const isUnclassified = !card.storeName;
    const storeName = card.storeName || "未分类记录";
    const locationText = card.locationText === "地点待补" ? "" : card.locationText;
    const groupKey = isUnclassified ? "__unclassified__" : storeKey(storeName, locationText);
    if (!groups.has(groupKey)) {
      groups.set(groupKey, {
        groupId: `group-${groups.size + 1}`,
        storeName,
        locationText,
        storeRouteKey: isUnclassified ? "" : encodeURIComponent(groupKey),
        isUnclassified,
        majorCategory: isUnclassified ? "" : card.majorCategory,
        minorCategory: isUnclassified ? "" : card.minorCategory,
        venueType: isUnclassified ? "" : card.venueType,
        floorLevel: isUnclassified ? "" : card.floorLevel,
        categoryText: card.categoryText,
        venueText: card.venueText,
        recordCount: 0,
        records: [],
      });
    }
    const group = groups.get(groupKey);
    if (group.categoryText === "品类待补" && card.categoryText !== "品类待补") {
      group.categoryText = card.categoryText;
    }
    if (group.venueText === "位置待补" && card.venueText !== "位置待补") {
      group.venueText = card.venueText;
    }
    if (!group.isUnclassified) {
      ["majorCategory", "minorCategory", "venueType", "floorLevel"].forEach((key) => {
        if (!group[key] && card[key]) group[key] = card[key];
        else if (group[key] && card[key] && group[key] !== card[key]) group[key] = "多值";
      });
    }
    group.records.push(card);
    group.recordCount += 1;
  });
  profiles.forEach((profile) => {
    const groupKey = profile.storeKey || storeKey(profile.storeName, profile.locationText);
    if (!groupKey || groups.has(groupKey)) return;
    const classification = profile.classification || {};
    groups.set(groupKey, {
      groupId: `profile-${groupKey}`,
      storeName: profile.storeName,
      locationText: profile.locationText || "",
      storeRouteKey: encodeURIComponent(groupKey),
      isUnclassified: false,
      majorCategory: classification.majorCategory || "",
      minorCategory: classification.minorCategory || "",
      venueType: classification.venueType || "",
      floorLevel: classification.floorLevel || "",
      categoryText: [classification.majorCategory, classification.minorCategory]
        .filter(Boolean).join(" › ") || "品类待补",
      venueText: [classification.venueType, classification.floorLevel]
        .filter(Boolean).join(" · ") || "位置待补",
      recordCount: 0,
      records: [],
    });
  });
  return [...groups.values()];
}

function filterProfiles(profiles, filters) {
  const recordOnly = [
    ...(filters.types || []),
    ...(filters.statuses || []),
    ...(filters.tags || []),
    filters.startAt,
    filters.endAt,
    filters.deletedOnly,
  ].some(Boolean);
  if (recordOnly) return [];
  return (profiles || []).filter((profile) => {
    const classification = profile.classification || {};
    const selected = [
      ["majorCategories", classification.majorCategory],
      ["minorCategories", classification.minorCategory],
      ["venueTypes", classification.venueType],
      ["floorLevels", classification.floorLevel],
    ];
    if (selected.some(([key, value]) => (filters[key] || []).length && !filters[key].includes(value))) {
      return false;
    }
    const searchable = [
      profile.storeName,
      profile.locationText,
      classification.majorCategory,
      classification.minorCategory,
      classification.venueType,
      classification.floorLevel,
    ].filter(Boolean).join(" ").toLowerCase();
    if (filters.keyword && !searchable.includes(String(filters.keyword).toLowerCase())) return false;
    return !filters.location
      || String(profile.locationText || "").toLowerCase().includes(String(filters.location).toLowerCase());
  });
}

Page({
  data: {
    cards: [],
    archiveGroups: [],
    viewMode: "archive",
    classificationSummary: classificationSummary(emptyFilters()),
    types: RECORD_TYPES,
    statuses: STATUSES,
    tags: [],
    filterTypes: [],
    filterStatuses: [],
    filterTags: [],
    filterMajorCategories: [],
    filterMinorCategories: [],
    filterVenueTypes: [],
    filterFloorLevels: [],
    startDateLabel: "开始日期",
    endDateLabel: "结束日期",
    filters: emptyFilters(),
    draftFilters: emptyFilters(),
    filterOpen: false,
    activeFilterCount: 0,
    totalCount: 0,
    inboxCount: 0,
    toVerifyCount: 0,
    inboxShortcutActive: false,
    verifyShortcutActive: false,
    loading: true,
    loadError: "",
    keyboardOpen: false,
    emptyTitle: "还没有侦察记录",
    emptyCopy: "从一次灵感闪记或现场记录开始。",
  },

  onLoad() {
    this.repository = getApp().globalData.repository;
    this.keyboardHandler = ({ height }) => {
      this.setData({ keyboardOpen: Number(height || 0) > 0 });
    };
    if (wx.onKeyboardHeightChange) wx.onKeyboardHeightChange(this.keyboardHandler);
  },

  onUnload() {
    clearTimeout(this.searchTimer);
    if (this.keyboardHandler && wx.offKeyboardHeightChange) {
      wx.offKeyboardHeightChange(this.keyboardHandler);
    }
  },

  onShow() {
    this.refresh();
  },

  async onPullDownRefresh() {
    await this.refresh(true);
    if (wx.stopPullDownRefresh) wx.stopPullDownRefresh();
  },

  async refresh(reload = false) {
    this.setData({ loading: true, loadError: "" });
    try {
      if (typeof this.repository.ready === "function") {
        await this.repository.ready({ reload });
      }
      const all = this.repository.allRecords();
      const records = this.repository.list(this.data.filters);
      const tags = this.repository.tags();
      const profiles = typeof this.repository.storeProfiles === "function"
        ? filterProfiles(this.repository.storeProfiles(), this.data.filters)
        : [];
      const activeFilterCount = this.countFilters(this.data.filters);
      const cards = records.map(recordCard);
      this.setData({
        cards,
        archiveGroups: groupCards(cards, profiles),
        classificationSummary: classificationSummary(this.data.filters),
        tags,
        hiddenTags: this.repository.tags({ includeHidden: true }).filter((item) => item.hidden),
        totalCount: all.filter((item) => !item.deletedAt).length,
        inboxCount: all.filter((item) => !item.deletedAt && item.status === "inbox").length,
        toVerifyCount: all.filter((item) => !item.deletedAt && item.status === "to_verify").length,
        inboxShortcutActive: this.data.filters.statuses.length === 1
          && this.data.filters.statuses[0] === "inbox",
        verifyShortcutActive: this.data.filters.statuses.length === 1
          && this.data.filters.statuses[0] === "to_verify",
        activeFilterCount,
        emptyTitle: activeFilterCount ? "当前条件下没有记录" : "还没有侦察记录",
        emptyCopy: activeFilterCount
          ? "清除筛选，或换一组条件继续查找。"
          : "从一次灵感闪记或现场记录开始。",
        loading: false,
        ...filterControls(this.data.draftFilters, tags),
      });
    } catch (error) {
      this.setData({
        loading: false,
        loadError: `${error.message || "读取失败"}；本地数据没有被清空`,
      });
    }
  },

  retryLoad() {
    this.refresh();
  },

  quickStatus(event) {
    const status = event.currentTarget.dataset.status;
    const statuses = this.data.filters.statuses.length === 1
      && this.data.filters.statuses[0] === status
      ? []
      : [status];
    const filters = {
      ...this.data.filters,
      statuses,
      includeDeleted: false,
      deletedOnly: false,
    };
    const draftFilters = JSON.parse(JSON.stringify(filters));
    this.setData({
      filters,
      draftFilters,
      ...filterControls(draftFilters, this.data.tags),
    }, () => this.refresh());
  },

  countFilters(filters) {
    return filters.types.length
      + filters.statuses.length
      + filters.tags.length
      + filters.majorCategories.length
      + filters.minorCategories.length
      + filters.venueTypes.length
      + filters.floorLevels.length
      + ["keyword", "location", "startAt", "endAt"].filter((key) => Boolean(filters[key])).length
      + (filters.deletedOnly ? 1 : 0);
  },

  onKeywordInput(event) {
    const filters = { ...this.data.filters, keyword: event.detail.value };
    this.setData({ filters });
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.refresh(), 180);
  },

  clearKeyword() {
    const filters = { ...this.data.filters, keyword: "" };
    clearTimeout(this.searchTimer);
    this.setData({ filters }, () => this.refresh());
  },

  openFilters() {
    const draftFilters = JSON.parse(JSON.stringify(this.data.filters));
    this.setData({
      draftFilters,
      filterOpen: true,
      ...filterControls(draftFilters, this.data.tags),
    });
  },

  closeFilters() {
    this.setData({ filterOpen: false });
  },

  stopBubble() {},

  preventTouchMove() {},

  switchView(event) {
    const viewMode = event.currentTarget.dataset.view;
    if (["archive", "recent"].includes(viewMode)) this.setData({ viewMode });
  },

  toggleMajorCategory(event) {
    const value = event.currentTarget.dataset.value;
    const majorCategories = toggle(this.data.draftFilters.majorCategories, value);
    const allowedMinorCategories = majorCategories.flatMap(minorCategoriesFor);
    const draftFilters = {
      ...this.data.draftFilters,
      majorCategories,
      minorCategories: this.data.draftFilters.minorCategories
        .filter((item) => allowedMinorCategories.includes(item)),
    };
    this.setData({ draftFilters, ...filterControls(draftFilters, this.data.tags) });
  },

  toggleMinorCategory(event) {
    const value = event.currentTarget.dataset.value;
    const draftFilters = {
      ...this.data.draftFilters,
      minorCategories: toggle(this.data.draftFilters.minorCategories, value),
    };
    this.setData({ draftFilters, ...filterControls(draftFilters, this.data.tags) });
  },

  toggleVenueType(event) {
    const value = event.currentTarget.dataset.value;
    const draftFilters = {
      ...this.data.draftFilters,
      venueTypes: toggle(this.data.draftFilters.venueTypes, value),
    };
    this.setData({ draftFilters, ...filterControls(draftFilters, this.data.tags) });
  },

  toggleFloorLevel(event) {
    const value = event.currentTarget.dataset.value;
    const draftFilters = {
      ...this.data.draftFilters,
      floorLevels: toggle(this.data.draftFilters.floorLevels, value),
    };
    this.setData({ draftFilters, ...filterControls(draftFilters, this.data.tags) });
  },

  toggleType(event) {
    const value = event.currentTarget.dataset.value;
    const draftFilters = {
      ...this.data.draftFilters,
      types: toggle(this.data.draftFilters.types, value),
    };
    this.setData({ draftFilters, ...filterControls(draftFilters, this.data.tags) });
  },

  toggleStatus(event) {
    const value = event.currentTarget.dataset.value;
    const draftFilters = {
      ...this.data.draftFilters,
      statuses: toggle(this.data.draftFilters.statuses, value),
    };
    this.setData({ draftFilters, ...filterControls(draftFilters, this.data.tags) });
  },

  toggleTag(event) {
    const value = event.currentTarget.dataset.value;
    const draftFilters = {
      ...this.data.draftFilters,
      tags: toggle(this.data.draftFilters.tags, value),
    };
    this.setData({ draftFilters, ...filterControls(draftFilters, this.data.tags) });
  },

  hideTag(event) {
    const label = event.currentTarget.dataset.value;
    return new Promise((resolve) => {
      wx.showModal({
        title: `停止推荐 #${label}？`,
        content: "只从今后的标签建议中隐藏，不会批量修改历史记录。",
        confirmText: "停止推荐",
        success: async (result) => {
          if (!result.confirm) {
            resolve(false);
            return;
          }
          try {
            await this.repository.hideTag(label);
            const filters = {
              ...this.data.filters,
              tags: this.data.filters.tags.filter((item) => item !== label),
            };
            const draftFilters = {
              ...this.data.draftFilters,
              tags: this.data.draftFilters.tags.filter((item) => item !== label),
            };
            this.setData({
              filters,
              draftFilters,
              ...filterControls(draftFilters, this.data.tags),
            }, () => this.refresh());
            resolve(true);
          } catch (error) {
            wx.showToast({ title: error.message || "标签设置未保存", icon: "none" });
            resolve(false);
          }
        },
        fail: () => resolve(false),
      });
    });
  },

  async restoreTag(event) {
    try {
      await this.repository.restoreTag(event.currentTarget.dataset.value);
      this.refresh();
    } catch (error) {
      wx.showToast({ title: error.message || "标签设置未恢复", icon: "none" });
    }
  },

  onLocationInput(event) {
    this.setData({ "draftFilters.location": event.detail.value });
  },

  onStartDate(event) {
    const draftFilters = {
      ...this.data.draftFilters,
      startAt: `${event.detail.value}T00:00:00`,
    };
    this.setData({ draftFilters, ...filterControls(draftFilters, this.data.tags) });
  },

  onEndDate(event) {
    const draftFilters = {
      ...this.data.draftFilters,
      endAt: `${event.detail.value}T23:59:59.999`,
    };
    this.setData({ draftFilters, ...filterControls(draftFilters, this.data.tags) });
  },

  clearDate(event) {
    const key = event.currentTarget.dataset.key;
    const draftFilters = { ...this.data.draftFilters, [key]: "" };
    this.setData({ draftFilters, ...filterControls(draftFilters, this.data.tags) });
  },

  toggleTrash() {
    const active = !this.data.draftFilters.deletedOnly;
    const draftFilters = {
      ...this.data.draftFilters,
      deletedOnly: active,
      includeDeleted: active,
    };
    this.setData({ draftFilters, ...filterControls(draftFilters, this.data.tags) });
  },

  applyFilters() {
    if (
      this.data.draftFilters.startAt
      && this.data.draftFilters.endAt
      && new Date(this.data.draftFilters.startAt) > new Date(this.data.draftFilters.endAt)
    ) {
      wx.showToast({ title: "日期范围无效", icon: "none" });
      return;
    }
    this.setData({
      filters: JSON.parse(JSON.stringify(this.data.draftFilters)),
      filterOpen: false,
    }, () => this.refresh());
  },

  clearFilters() {
    const filters = emptyFilters();
    this.setData({
      filters,
      draftFilters: filters,
      filterOpen: false,
      ...filterControls(filters, this.data.tags),
    }, () => this.refresh());
  },

  createRecord() {
    wx.navigateTo({ url: "/pages/editor/index?type=site&quick=1&fresh=1" });
  },

  quickIdea() {
    wx.navigateTo({ url: "/pages/editor/index?type=idea" });
  },

  openRecord(event) {
    wx.navigateTo({ url: `/pages/detail/index?recordNo=${encodeURIComponent(event.currentTarget.dataset.recordNo)}` });
  },

  openStore(event) {
    const key = event.currentTarget.dataset.storeKey;
    if (key) wx.navigateTo({ url: `/pages/store/index?storeKey=${key}` });
  },

  exportCurrent() {
    getApp().globalData.exportFilters = JSON.parse(JSON.stringify(this.data.filters));
    wx.navigateTo({ url: "/pages/export/index" });
  },
});
