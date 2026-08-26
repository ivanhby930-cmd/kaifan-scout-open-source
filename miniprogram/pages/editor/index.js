const {
  COMMON_SECTIONS,
  DINING_CATEGORIES,
  RECORD_TYPES,
  minorCategoriesFor,
  propertyTypeFromVenue,
  schemaFor,
  venueTypeFromProperty,
} = require("../../domain/record-schema");
const {
  createEmptyRecord,
  validateRecord,
  normalizeRecord,
  switchRecordType,
} = require("../../domain/record");
const { getByPath, setByPath, clone } = require("../../domain/value-utils");
const mediaService = require("../../services/media-service");
const audioService = require("../../services/audio-service");
const locationService = require("../../services/location-service");
const { recordCard } = require("../../utils/presentation");
const { RECORDING_MAX_DURATION_MS } = require("../../config");
const { markTranscript } = audioService;

const QUICK_IMAGE_CAPTIONS = {
  storefront: "门头照片",
  menu: "菜单照片",
};


function pad(value) {
  return String(value).padStart(2, "0");
}

function localDate(value) {
  const date = new Date(value || Date.now());
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function localTime(value) {
  const date = new Date(value || Date.now());
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function composeLocalDateTime(dateText, timeText) {
  const date = new Date(`${dateText}T${timeText || "00:00"}:00`);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function optionItems(field) {
  const labels = field.optionLabels || [];
  return (field.options || []).map((option) => {
    if (option && typeof option === "object" && Object.prototype.hasOwnProperty.call(option, "value")) {
      return {
        value: option.value,
        label: option.label || option.value || "暂不选择",
      };
    }
    const value = option;
    const match = labels.find((item) => item.value === value);
    return { value, label: match ? match.label : value || "暂不选择" };
  });
}

function fieldView(field, record, tagSuggestions = []) {
  const resolvedField = field.path === "classification.minorCategory"
    ? {
      ...field,
      options: minorCategoriesFor(getByPath(record, "classification.majorCategory")),
      disabled: !getByPath(record, "classification.majorCategory"),
    }
    : field;
  const sourceValue = getByPath(record, resolvedField.path);
  const value = resolvedField.control === "traffic-samples"
    ? (sourceValue || []).map((item) => ({
      ...item,
      observedDate: localDate(item.observedAt),
      dayTypeIndex: Math.max(0, ["工作日", "周末", "节假日"].indexOf(item.dayType)),
    }))
    : sourceValue;
  const selectedValues = Array.isArray(value) ? value : [];
  const options = optionItems(resolvedField).map((option) => ({
    ...option,
    selected: selectedValues.includes(option.value),
  }));
  const selectedIndex = options.findIndex((item) => item.value === value);
  return {
    ...resolvedField,
    unit: resolvedField.unit || (resolvedField.control === "money" ? "元" : ""),
    value,
    options,
    optionLabelsText: options.map((item) => item.label),
    pickerIndex: Math.max(0, selectedIndex),
    selectedLabel: selectedIndex >= 0
      ? options[selectedIndex].label
      : resolvedField.disabled
        ? "请先选择大品类"
        : "请选择",
    suggestions: resolvedField.control === "tags"
      ? tagSuggestions.filter((tag) => !selectedValues.includes(tag))
      : [],
    dateValue: resolvedField.control === "datetime" ? localDate(value) : "",
    timeValue: resolvedField.control === "datetime" ? localTime(value) : "",
    draftKey: resolvedField.path.replace(/\./g, "__"),
  };
}

function mediaView(media) {
  const transcriptLabels = {
    pending: "待转写",
    done: "已转写",
    failed: "转写失败",
    edited: "人工校对",
  };
  const saveLabels = {
    saving: "保存中",
    saved: "已保存",
    failed: "保存失败",
  };
  return {
    ...media,
    displayPath: mediaService.displayPath(media, true),
    isSample: String(media.localPath || "").startsWith("sample://"),
    durationText: media.duration ? `${media.duration} 秒` : "时长未知",
    transcriptStatusLabel: transcriptLabels[media.transcriptStatus] || "状态未知",
    saveStatusLabel: saveLabels[media.saveStatus] || "状态未知",
  };
}

function locationStatusLabel(state) {
  return {
    idle: "待选择",
    loading: "选择中",
    success: "已定位",
    denied: "不可用",
    manual: "手工填写",
  }[state] || "状态未知";
}

function defaultTrafficSample() {
  const now = new Date();
  return {
    sampleId: `TRAFFIC-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    observedAt: now.toISOString(),
    timeSlot: `${localTime(now)}—`,
    dayType: "工作日",
    weather: "",
    description: "",
    audience: "",
    counted: false,
    durationMinutes: "",
    peopleCount: "",
  };
}

function areaFromDimensions(width, depth) {
  const widthNumber = Number(width);
  const depthNumber = Number(depth);
  if (
    !Number.isFinite(widthNumber)
    || !Number.isFinite(depthNumber)
    || widthNumber <= 0
    || depthNumber <= 0
  ) return "";
  return String(Math.round(widthNumber * depthNumber * 10) / 10);
}

Page({
  data: {
    title: "新建侦察",
    typeLabel: "",
    typeCode: "",
    activeType: "",
    typeOptions: RECORD_TYPES,
    sections: [],
    media: [],
    imageCount: 0,
    recordingState: "idle",
    recordingElapsed: 0,
    recordingElapsedText: "00:00",
    saveStatus: "尚未修改",
    isSaving: false,
    asyncBusy: false,
    asyncBusyMessage: "",
    imageSelectionState: "idle",
    listDrafts: {},
    relationPicker: {
      open: false,
      path: "",
      multiple: true,
      relationType: "",
      keyword: "",
      options: [],
    },
    demoMode: true,
    dayTypeOptions: ["工作日", "周末", "节假日"],
    typePickerOpen: false,
    locationState: "idle",
    locationStateLabel: "待选择",
    locationMessage: "可选择微信位置，也可直接手工填写",
    audioPermissionState: "idle",
    audioPermissionMessage: "",
    keyboardHeight: 0,
    keyboardOpen: false,
    canSwitchType: true,
    quickMode: false,
    advancedOpen: true,
    quickMeasurements: {
      frontageWidthM: "",
      depthM: "",
      ceilingHeightM: "",
    },
    quickAreaText: "填写面宽和纵深后自动估算",
    majorCategoryOptions: DINING_CATEGORIES.map((item) => item.value),
    minorCategoryOptions: [],
    quickCapture: {
      completedCount: 0,
      locationComplete: false,
      locationText: "尚未选择位置",
      storefrontCount: 0,
      majorCategory: "",
      minorCategory: "",
      menuCount: 0,
    },
  },

  async onLoad(options) {
    this.repository = getApp().globalData.repository;
    this.pendingMediaCleanup = new Set();
    try {
      if (typeof this.repository.ready === "function") await this.repository.ready();
      const existing = options.recordNo
        ? this.repository.get(decodeURIComponent(options.recordNo), { includeDeleted: true })
        : null;
      this.editingExisting = Boolean(existing);
      const type = existing ? existing.type : options.type;
      const requestedType = RECORD_TYPES.find((item) => item.value === type);
      if (!requestedType || (existing && existing.deletedAt)) {
        wx.showToast({ title: "记录不可编辑", icon: "none" });
        setTimeout(() => wx.navigateBack(), 500);
        return;
      }
      this.tagSuggestions = this.repository.tags().map((item) => item.label);
      const recoveredNewDraft = existing || options.fresh === "1"
        ? null
        : this.repository.latestDraft(type);
      const recordNo = existing
        ? existing.recordNo
        : recoveredNewDraft
          ? recoveredNewDraft.value.record.recordNo
          : this.repository.nextRecordNo(new Date());
      let draft = recoveredNewDraft || this.repository.loadDraft(recordNo);
      let draftPayload = draft && draft.value && draft.value.record
        ? draft.value
        : draft && draft.value
          ? { record: draft.value }
          : null;
      let isolatedDraftNo = "";
      if (existing && draftPayload && draftPayload.record.type !== existing.type) {
        isolatedDraftNo = this.repository.nextRecordNo(new Date());
        this.repository.rehomeDraft(existing.recordNo, isolatedDraftNo);
        draft = null;
        draftPayload = null;
      }
      this.record = draftPayload
        ? normalizeRecord(draftPayload.record, { now: draftPayload.record.updatedAt || new Date() })
        : existing || createEmptyRecord(type, { recordNo });
      if (!existing && !draftPayload && options.review === "1" && this.record.type === "idea") {
        this.record.title = "下一轮侦察任务";
        this.record.status = "to_verify";
        this.record.idea.temporaryTags = ["AI复盘"];
      }
      this.typeSnapshots = draftPayload && draftPayload.typeSnapshots
        ? clone(draftPayload.typeSnapshots)
        : { [this.record.type]: clone(this.record) };
      this.sectionExpanded = draftPayload && draftPayload.sectionExpanded
        ? clone(draftPayload.sectionExpanded)
        : { quick: true };
      const typeMeta = RECORD_TYPES.find((item) => item.value === this.record.type);
      const quickMode = !existing && options.quick === "1" && this.record.type === "site";
      this.setData({
        title: existing ? "编辑侦察" : quickMode ? "快速考察" : "新建侦察",
        typeLabel: typeMeta.label,
        typeCode: typeMeta.code,
        activeType: this.record.type,
        canSwitchType: !existing,
        quickMode,
        advancedOpen: !quickMode,
        demoMode: getApp().globalData.env.DEMO_MODE,
        listDrafts: draftPayload && draftPayload.listDrafts
          ? clone(draftPayload.listDrafts)
          : {},
        saveStatus: draft ? `已恢复本地草稿 · ${localTime(draft.savedAt)}` : "本地草稿已就绪",
      });
      this.keyboardHandler = ({ height }) => {
        const keyboardHeight = Number(height || 0);
        this.setData({
          keyboardHeight,
          keyboardOpen: keyboardHeight > 0,
        });
      };
      if (wx.onKeyboardHeightChange) wx.onKeyboardHeightChange(this.keyboardHandler);
      this.render();
      if (isolatedDraftNo) {
        wx.showModal({
          title: "旧版跨类型草稿已安全隔离",
          content: `正式记录未被改写；旧草稿已转存为 ${isolatedDraftNo}，可从“新建侦察”对应类型继续恢复。`,
          showCancel: false,
        });
      }
    } catch (error) {
      wx.showModal({
        title: "记录无法安全编辑",
        content: `${error.message || "记录结构异常"}。原数据没有被覆盖，请先返回。`,
        showCancel: false,
        success: () => {
          if (getCurrentPages().length > 1) wx.navigateBack();
          else wx.reLaunch({ url: "/pages/home/index" });
        },
      });
    }
  },

  onHide() {
    this.flushDraft();
  },

  onUnload() {
    this.unloading = true;
    this.stopTimer();
    this.flushDraft();
    if (this.data.recordingState === "running" || this.data.recordingState === "paused") {
      audioService.stopRecording().catch(() => {});
    }
    if (this.keyboardHandler && wx.offKeyboardHeightChange) {
      wx.offKeyboardHeightChange(this.keyboardHandler);
    }
    if (this.audioContext) this.audioContext.destroy();
    this.cleanupRemovedMedia();
  },

  render() {
    const typeSchema = schemaFor(this.record.type);
    const allSections = [...COMMON_SECTIONS, ...typeSchema.sections].map((section) => {
      const quickSection = this.data.quickMode && section.id === "quick";
      return {
        ...section,
        title: quickSection ? "补一句现场观察（可选）" : section.title,
        description: quickSection
          ? "不方便录音时再输入；标题会根据地点或这句话自动生成。"
          : section.description,
        expanded: this.sectionExpanded[section.id] === undefined
          ? section.id === "quick"
          : this.sectionExpanded[section.id],
        fields: section.fields
          .filter((field) => !quickSection || field.path === "facts")
          .map((field) => fieldView(field, this.record, this.tagSuggestions)),
      };
    });
    const sections = this.data.quickMode && !this.data.advancedOpen
      ? allSections.filter((section) => section.id === "quick")
      : allSections;
    const media = (this.record.media || []).map(mediaView);
    const space = this.record.storeSnapshot.space;
    const area = areaFromDimensions(space.frontageWidthM, space.depthM);
    const location = this.record.location || {};
    const classification = this.record.classification || {};
    const storefrontCount = media.filter((item) => (
      item.kind === "image" && item.caption === QUICK_IMAGE_CAPTIONS.storefront
    )).length;
    const menuCount = media.filter((item) => (
      item.kind === "image" && item.caption === QUICK_IMAGE_CAPTIONS.menu
    )).length;
    const locationComplete = Boolean(location.name || location.address);
    const categoryComplete = Boolean(classification.majorCategory);
    this.setData({
      sections,
      media,
      imageCount: media.filter((item) => item.kind === "image").length,
      quickMeasurements: {
        frontageWidthM: space.frontageWidthM,
        depthM: space.depthM,
        ceilingHeightM: space.ceilingHeightM,
      },
      quickAreaText: area ? `近似面积约 ${area} ㎡` : "填写面宽和纵深后自动估算",
      minorCategoryOptions: minorCategoriesFor(classification.majorCategory),
      quickCapture: {
        completedCount: [locationComplete, storefrontCount > 0, categoryComplete, menuCount > 0]
          .filter(Boolean).length,
        locationComplete,
        locationText: [location.name, location.address].filter(Boolean).join(" · ") || "尚未选择位置",
        storefrontCount,
        majorCategory: classification.majorCategory || "",
        minorCategory: classification.minorCategory || "",
        menuCount,
      },
    });
  },

  toggleAdvanced() {
    this.setData({ advancedOpen: !this.data.advancedOpen });
    this.render();
  },

  onQuickMeasurementInput(event) {
    const field = event.currentTarget.dataset.field;
    if (!["frontageWidthM", "depthM", "ceilingHeightM"].includes(field)) return;
    const value = event.detail.value;
    this.record.storeSnapshot.space[field] = value;
    const measurements = { ...this.data.quickMeasurements, [field]: value };
    const area = areaFromDimensions(measurements.frontageWidthM, measurements.depthM);
    if (area) {
      this.record.storeSnapshot.space.areaMinSqm = area;
      this.record.storeSnapshot.space.areaMaxSqm = area;
      this.record.site.area.min = area;
      this.record.site.area.max = area;
      this.quickAreaAuto = true;
    } else if (this.quickAreaAuto) {
      this.record.storeSnapshot.space.areaMinSqm = "";
      this.record.storeSnapshot.space.areaMaxSqm = "";
      this.record.site.area.min = "";
      this.record.site.area.max = "";
      this.quickAreaAuto = false;
    }
    this.setData({
      quickMeasurements: measurements,
      quickAreaText: area ? `近似面积约 ${area} ㎡` : "填写面宽和纵深后自动估算",
    });
    this.scheduleDraft();
  },

  onQuickCategoryChange(event) {
    const field = event.currentTarget.dataset.field;
    const options = field === "major"
      ? this.data.majorCategoryOptions
      : this.data.minorCategoryOptions;
    const value = options[Number(event.detail.value)] || "";
    if (!value) return;
    this.writeField(
      field === "major" ? "classification.majorCategory" : "classification.minorCategory",
      value,
    );
    this.render();
  },

  syncField(path) {
    const sections = this.data.sections.map((section) => ({
      ...section,
      fields: section.fields.map((field) => (
        field.path === path
          ? fieldView(field, this.record, this.tagSuggestions)
          : field
      )),
    }));
    this.setData({ sections });
  },

  writeField(path, value) {
    setByPath(this.record, path, value);
    if (path === "classification.majorCategory") {
      const minorCategory = getByPath(this.record, "classification.minorCategory");
      if (!minorCategoriesFor(value).includes(minorCategory)) {
        setByPath(this.record, "classification.minorCategory", "");
      }
      this.syncField("classification.minorCategory");
    } else if (this.record.mode && path === "classification.storeName") {
      this.record.mode.storeName = value;
      this.syncField("mode.storeName");
    } else if (this.record.mode && path === "mode.storeName") {
      this.record.classification.storeName = value;
      this.syncField("classification.storeName");
    } else if (this.record.site && path === "classification.venueType") {
      this.record.site.propertyType = propertyTypeFromVenue(value);
      this.syncField("site.propertyType");
    } else if (this.record.site && path === "site.propertyType") {
      this.record.classification.venueType = venueTypeFromProperty(value);
      this.syncField("classification.venueType");
    } else if (this.record.site && path === "location.address") {
      this.record.site.address = value;
      this.syncField("site.address");
    } else if (this.record.site && path === "site.address") {
      this.record.location.address = value;
      this.syncField("location.address");
    }
    this.syncField(path);
    this.scheduleDraft();
  },

  toggleSection(event) {
    const sectionId = event.currentTarget.dataset.sectionId;
    this.sectionExpanded[sectionId] = !this.sectionExpanded[sectionId];
    this.render();
    this.scheduleDraft();
  },

  openTypePicker() {
    if (this.editingExisting) {
      wx.showToast({ title: "已保存记录不能直接改类型；灵感请从详情页转换", icon: "none" });
      return;
    }
    if (this.data.recordingState !== "idle") {
      wx.showToast({ title: "请先结束并保存当前录音", icon: "none" });
      return;
    }
    this.setData({ typePickerOpen: true });
  },

  closeTypePicker() {
    this.setData({ typePickerOpen: false });
  },

  preventTouchMove() {},

  chooseType(event) {
    if (this.editingExisting) {
      this.closeTypePicker();
      wx.showToast({ title: "已保存记录不能直接改类型", icon: "none" });
      return;
    }
    const targetType = event.currentTarget.dataset.type;
    if (targetType === this.record.type) {
      this.closeTypePicker();
      return;
    }
    const targetMeta = RECORD_TYPES.find((item) => item.value === targetType);
    wx.showModal({
      title: `切换为${targetMeta.label}？`,
      content: "未正式保存前，当前类型的专属字段会留在本地草稿，切回即可恢复；正式保存只提交最终选中的类型。通用事实、媒体、标签和关联继续保留。",
      confirmText: "安全切换",
      success: (result) => {
        if (!result.confirm) return;
        const recordNo = this.record.recordNo;
        this.typeSnapshots[this.record.type] = clone(this.record);
        const restored = this.typeSnapshots[targetType];
        const next = switchRecordType(this.record, targetType);
        if (restored && restored[targetType]) {
          next[targetType] = clone(restored[targetType]);
        }
        this.record = next;
        this.record.recordNo = recordNo;
        this.typeSnapshots[targetType] = clone(this.record);
        this.typeCommitConfirmed = false;
        this.sectionExpanded = { quick: true };
        this.setData({
          typePickerOpen: false,
          typeLabel: targetMeta.label,
          typeCode: targetMeta.code,
          activeType: targetType,
          quickMode: false,
          advancedOpen: true,
          title: "新建侦察",
        });
        this.render();
        this.scheduleDraft();
      },
    });
  },

  onFieldInput(event) {
    this.writeField(event.currentTarget.dataset.path, event.detail.value);
  },

  onSelectChange(event) {
    const { path, sectionIndex, fieldIndex } = event.currentTarget.dataset;
    const field = this.data.sections[sectionIndex].fields[fieldIndex];
    const selected = field.options[Number(event.detail.value)];
    this.writeField(path, selected ? selected.value : "");
  },

  onMultiToggle(event) {
    const { path, value } = event.currentTarget.dataset;
    const current = Array.isArray(getByPath(this.record, path)) ? getByPath(this.record, path) : [];
    this.writeField(path, current.includes(value)
      ? current.filter((item) => item !== value)
      : [...current, value]);
  },

  onDateChange(event) {
    const path = event.currentTarget.dataset.path;
    this.writeField(path, composeLocalDateTime(event.detail.value, localTime(getByPath(this.record, path))));
  },

  onTimeChange(event) {
    const path = event.currentTarget.dataset.path;
    this.writeField(path, composeLocalDateTime(localDate(getByPath(this.record, path)), event.detail.value));
  },

  onListDraftInput(event) {
    this.setData({ [`listDrafts.${event.currentTarget.dataset.key}`]: event.detail.value });
    this.scheduleDraft();
  },

  addListItem(event) {
    const { path, key } = event.currentTarget.dataset;
    const value = String(this.data.listDrafts[key] || "").trim();
    if (!value) return;
    const current = Array.isArray(getByPath(this.record, path)) ? getByPath(this.record, path) : [];
    this.setData({ [`listDrafts.${key}`]: "" });
    this.writeField(path, current.includes(value) ? current : [...current, value]);
  },

  removeListItem(event) {
    const { path, value } = event.currentTarget.dataset;
    const current = Array.isArray(getByPath(this.record, path)) ? getByPath(this.record, path) : [];
    this.writeField(path, current.filter((item) => item !== value));
  },

  addSuggestedTag(event) {
    const { path, value } = event.currentTarget.dataset;
    const current = Array.isArray(getByPath(this.record, path))
      ? getByPath(this.record, path)
      : [];
    this.writeField(path, current.includes(value) ? current : [...current, value]);
  },

  beginAsyncOperation(message, data = {}) {
    if (this.data.asyncBusy) {
      wx.showToast({ title: this.data.asyncBusyMessage || "请等待当前操作完成", icon: "none" });
      return false;
    }
    this.setData({ asyncBusy: true, asyncBusyMessage: message, ...data });
    return true;
  },

  endAsyncOperation(data = {}) {
    if (this.unloading) {
      this.data.asyncBusy = false;
      return;
    }
    this.setData({ asyncBusy: false, asyncBusyMessage: "", ...data });
  },

  async chooseLocation() {
    if (this.data.recordingState !== "idle") {
      wx.showToast({ title: "请先结束并保存当前录音", icon: "none" });
      return;
    }
    if (!this.beginAsyncOperation("正在选择位置", {
      locationState: "loading",
      locationStateLabel: locationStatusLabel("loading"),
      locationMessage: "正在打开微信位置选择…",
    })) return;
    try {
      const location = await locationService.chooseLocation(this.record.location);
      this.record.location = location;
      if (!this.record.classification.storeName && location.name) {
        this.record.classification.storeName = location.name;
      }
      if (this.record.site) {
        if (!this.record.site.name) this.record.site.name = location.name;
        this.record.site.address = location.address || this.record.site.address;
      }
      if (this.unloading) {
        this.flushDraft();
        return;
      }
      this.setData({
        locationState: "success",
        locationStateLabel: locationStatusLabel("success"),
        locationMessage: "位置已写入，地址仍可手工修正",
      });
      this.render();
      this.scheduleDraft();
    } catch (error) {
      if (this.unloading) return;
      const cancelled = error.code === "LOCATION_CANCELLED";
      this.setData({
        locationState: cancelled ? "manual" : "denied",
        locationStateLabel: locationStatusLabel(cancelled ? "manual" : "denied"),
        locationMessage: cancelled
          ? "已取消位置选择，继续手工填写即可"
          : `${error.message}；现有地点和草稿均已保留`,
      });
    } finally {
      this.endAsyncOperation();
    }
  },

  useManualLocation() {
    if (this.data.asyncBusy) return;
    this.setData({
      locationState: "manual",
      locationStateLabel: locationStatusLabel("manual"),
      locationMessage: "手工填写模式：定位权限不会阻止保存",
    });
  },

  openPermissionSettings() {
    if (this.data.asyncBusy || !wx.openSetting) return;
    if (this.data.recordingState !== "idle") {
      wx.showToast({ title: "请先结束并保存当前录音", icon: "none" });
      return;
    }
    wx.openSetting({
      success: () => {
        this.setData({
          locationState: "idle",
          locationStateLabel: locationStatusLabel("idle"),
          audioPermissionState: "idle",
          locationMessage: "权限设置已返回，可重新选择位置",
          audioPermissionMessage: "",
        });
      },
    });
  },

  async addImages(event = {}) {
    if (this.data.recordingState !== "idle") {
      wx.showToast({ title: "请先结束并保存当前录音", icon: "none" });
      return;
    }
    if (this.data.imageCount >= mediaService.MAX_IMAGES) {
      wx.showToast({ title: "最多 9 张图片", icon: "none" });
      return;
    }
    if (!this.beginAsyncOperation("正在选择并保存图片", { imageSelectionState: "working" })) return;
    try {
      const choice = await new Promise((resolve, reject) => {
        wx.showActionSheet({
          itemList: ["拍照", "从相册选择"],
          success: (result) => resolve(result.tapIndex === 0 ? ["camera"] : ["album"]),
          fail: reject,
        });
      });
      const additions = await mediaService.chooseImages(this.record.media, choice);
      const purpose = event.currentTarget && event.currentTarget.dataset
        ? event.currentTarget.dataset.purpose
        : "";
      const caption = QUICK_IMAGE_CAPTIONS[purpose] || "";
      if (caption) additions.forEach((item) => { item.caption = caption; });
      this.record.media = [...this.record.media, ...additions];
      if (this.unloading) {
        this.flushDraft();
        return;
      }
      this.render();
      this.scheduleDraft();
    } catch (error) {
      if (!this.unloading && !/cancel/i.test(String(error.errMsg || error.message))) {
        wx.showToast({ title: error.message || "图片添加失败", icon: "none" });
      }
    } finally {
      this.endAsyncOperation({ imageSelectionState: "idle" });
    }
  },

  previewImage(event) {
    mediaService.previewImages(this.record.media, event.currentTarget.dataset.mediaId)
      .catch(() => wx.showToast({ title: "本地示例图不可预览", icon: "none" }));
  },

  onMediaCaption(event) {
    const media = this.record.media.find((item) => item.mediaId === event.currentTarget.dataset.mediaId);
    if (!media) return;
    media.caption = event.detail.value;
    this.renderMedia();
    this.scheduleDraft();
  },

  async retryMediaSave(event) {
    const media = this.record.media.find((item) => item.mediaId === event.currentTarget.dataset.mediaId);
    if (!media || !media.localPath) return;
    if (!this.beginAsyncOperation("正在重新保存媒体")) return;
    media.saveStatus = "saving";
    if (!this.unloading) this.renderMedia();
    try {
      media.localPath = await mediaService.saveTempFile(media.localPath, media.mediaId);
      media.saveStatus = "saved";
      if (!this.unloading) wx.showToast({ title: "媒体文件已重新保存", icon: "success" });
    } catch (_error) {
      media.saveStatus = "failed";
      if (!this.unloading) wx.showToast({ title: "仍未保存成功，记录草稿未丢失", icon: "none" });
    } finally {
      if (this.unloading) this.flushDraft();
      else {
        this.renderMedia();
        this.scheduleDraft();
      }
      this.endAsyncOperation();
    }
  },

  moveMedia(event) {
    const { index, direction } = event.currentTarget.dataset;
    const target = Number(index) + Number(direction);
    this.record.media = mediaService.reorderMedia(this.record.media, Number(index), target);
    this.renderMedia();
    this.scheduleDraft();
  },

  removeMedia(event) {
    const mediaId = event.currentTarget.dataset.mediaId;
    wx.showModal({
      title: "移除这项媒体？",
      content: "只从当前记录移除，不影响其他记录。",
      confirmText: "移除",
      confirmColor: "#A52F2F",
      success: (result) => {
        if (!result.confirm) return;
        const removed = this.record.media.find((item) => item.mediaId === mediaId);
        if (removed) {
          [removed.localPath, removed.localThumbnailPath]
            .filter(Boolean)
            .forEach((path) => this.pendingMediaCleanup.add(path));
        }
        this.record.media = mediaService.removeMedia(this.record.media, mediaId);
        this.renderMedia();
        this.scheduleDraft();
      },
    });
  },

  renderMedia() {
    const media = (this.record.media || []).map(mediaView);
    this.setData({
      media,
      imageCount: media.filter((item) => item.kind === "image").length,
    });
  },

  startRecording() {
    if (this.data.asyncBusy) {
      wx.showToast({ title: this.data.asyncBusyMessage || "请等待当前操作完成", icon: "none" });
      return;
    }
    try {
      if (this.audioContext) {
        this.audioContext.destroy();
        this.audioContext = null;
      }
      this.recordingPromise = audioService.startRecording((state, message) => {
        this.syncRecordingState(state, message);
      });
      this.recordingPromise.then(
        (media) => this.finishRecording(media),
        (error) => this.failRecording(error),
      );
      this.recordingStartedAt = Date.now();
      this.setData({
        recordingState: "running",
        recordingElapsed: 0,
        recordingElapsedText: "00:00",
        audioPermissionState: "ready",
        audioPermissionMessage: "录音进行中；结束后先保存原文件，再处理转写",
      });
      this.startRecordingTimer();
    } catch (error) {
      this.setData({
        audioPermissionState: "denied",
        audioPermissionMessage: `${error.message}；文字、图片和已有草稿均未丢失`,
      });
    }
  },

  finishRecording(media) {
    if (this.data.demoMode) media.transcriptStatus = "failed";
    this.record.media = [...this.record.media, media];
    this.stopTimer();
    this.recordingPromise = null;
    if (this.unloading) {
      this.typeSnapshots[this.record.type] = clone(this.record);
      this.flushDraft();
      return;
    }
    this.renderMedia();
    this.scheduleDraft();
    const saved = media.saveStatus === "saved";
    this.setData({
      recordingState: "idle",
      recordingElapsed: 0,
      recordingElapsedText: "00:00",
      audioPermissionState: saved ? "ready" : "error",
      audioPermissionMessage: saved
        ? "原录音已保存，转写失败也不影响本条记录"
        : "原录音尚未持久保存，请在媒体列表点“重试保存”后再保存记录",
    });
    wx.showToast({
      title: saved
        ? (this.data.demoMode ? "录音已保存，可手工补录" : "录音已保存")
        : "录音保存失败，请重试",
      icon: "none",
    });
  },

  failRecording(error) {
    this.stopTimer();
    this.recordingPromise = null;
    if (this.unloading) return;
    this.setData({
      recordingState: "idle",
      recordingElapsed: 0,
      recordingElapsedText: "00:00",
      audioPermissionState: "denied",
      audioPermissionMessage: `${error.message || "录音保存失败"}；其他输入仍保存在本地草稿`,
    });
  },

  pauseRecording() {
    audioService.pauseRecording();
    this.syncRecordingState("paused", "录音已暂停，可继续或结束并保留");
  },

  resumeRecording() {
    audioService.resumeRecording();
    this.syncRecordingState("running", "录音已继续");
  },

  syncRecordingState(state, message) {
    if (this.unloading || this.data.recordingState === "saving") return;
    if (state === "paused") this.stopTimer();
    if (state === "running" && this.data.recordingState !== "running") {
      this.startRecordingTimer();
    }
    this.setData({
      recordingState: state,
      audioPermissionState: "ready",
      audioPermissionMessage: message,
    });
  },

  startRecordingTimer() {
    this.stopTimer();
    this.recordingStartedAt = Date.now() - this.data.recordingElapsed * 1000;
    this.timer = setInterval(() => {
      const seconds = Math.min(
        Math.round(RECORDING_MAX_DURATION_MS / 1000),
        Math.floor((Date.now() - this.recordingStartedAt) / 1000),
      );
      this.setData({
        recordingElapsed: seconds,
        recordingElapsedText: `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`,
      });
    }, 1000);
  },

  stopRecording() {
    if (!this.recordingPromise || this.data.recordingState === "saving") return;
    this.setData({ recordingState: "saving" });
    audioService.stopRecording().catch(() => {});
  },

  stopTimer() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  },

  onTranscriptInput(event) {
    const media = this.record.media.find((item) => item.mediaId === event.currentTarget.dataset.mediaId);
    if (!media) return;
    Object.assign(media, markTranscript(media, event.detail.value));
    this.renderMedia();
    this.scheduleDraft();
  },

  retryTranscript(event) {
    const media = this.record.media.find((item) => item.mediaId === event.currentTarget.dataset.mediaId);
    if (!media) return;
    if (this.data.demoMode) {
      media.transcriptStatus = "failed";
      this.renderMedia();
      this.scheduleDraft();
      wx.showToast({ title: "本地模式未接入自动转写", icon: "none" });
      return;
    }
    if (!this.beginAsyncOperation("正在重试转写")) return;
    const previousTranscript = media.transcript;
    const previousStatus = media.transcriptStatus;
    media.transcriptStatus = "pending";
    this.renderMedia();
    wx.cloud.callFunction({
      name: "transcribeAudio",
      data: { recordNo: this.record.recordNo, mediaId: media.mediaId },
    }).then((result) => {
      const payload = result.result || {};
      if (!payload.ok) throw new Error(payload.message || "转写服务未返回成功结果");
      media.transcript = String(payload.transcript || "");
      media.transcriptStatus = media.transcript ? "done" : "failed";
      if (this.unloading) this.flushDraft();
      else {
        this.renderMedia();
        this.scheduleDraft();
      }
    }).catch(() => {
      media.transcript = previousTranscript;
      media.transcriptStatus = previousTranscript ? previousStatus : "failed";
      if (this.unloading) this.flushDraft();
      else {
        this.renderMedia();
        this.scheduleDraft();
        wx.showToast({ title: "转写失败，原文已保留", icon: "none" });
      }
    }).finally(() => this.endAsyncOperation());
  },

  async playAudio(event) {
    if (this.data.recordingState !== "idle") {
      wx.showToast({ title: "录音进行中，不能播放其他音频", icon: "none" });
      return;
    }
    const media = this.record.media.find((item) => item.mediaId === event.currentTarget.dataset.mediaId);
    if (!media || String(media.localPath || "").startsWith("sample://")) {
      wx.showToast({ title: "示例录音没有真实音频文件", icon: "none" });
      return;
    }
    if (this.audioContext) this.audioContext.destroy();
    let context;
    try {
      const source = media.localPath || await mediaService.downloadCloudFile(media.fileID);
      context = audioService.playAudio(source, () => {
        if (this.audioContext === context) this.audioContext = null;
        wx.showToast({ title: "录音播放失败，原记录未修改", icon: "none" });
      });
      this.audioContext = context;
    } catch (error) {
      wx.showToast({ title: error.message || "录音播放失败", icon: "none" });
    }
  },

  addTrafficSample() {
    const path = "site.trafficSamples";
    const current = getByPath(this.record, path) || [];
    this.writeField(path, [...current, defaultTrafficSample()]);
  },

  updateTraffic(event) {
    const { index, key } = event.currentTarget.dataset;
    const path = "site.trafficSamples";
    const samples = [...(getByPath(this.record, path) || [])];
    samples[index] = { ...samples[index], [key]: event.detail.value };
    this.writeField(path, samples);
  },

  updateTrafficDayType(event) {
    const index = event.currentTarget.dataset.index;
    const values = ["工作日", "周末", "节假日"];
    const path = "site.trafficSamples";
    const samples = [...(getByPath(this.record, path) || [])];
    samples[index] = { ...samples[index], dayType: values[Number(event.detail.value)] };
    this.writeField(path, samples);
  },

  updateTrafficCounted(event) {
    const index = event.currentTarget.dataset.index;
    const path = "site.trafficSamples";
    const samples = [...(getByPath(this.record, path) || [])];
    samples[index] = { ...samples[index], counted: event.detail.value };
    this.writeField(path, samples);
  },

  removeTrafficSample(event) {
    const path = "site.trafficSamples";
    const samples = [...(getByPath(this.record, path) || [])];
    samples.splice(Number(event.currentTarget.dataset.index), 1);
    this.writeField(path, samples);
  },

  openRelationPicker(event) {
    const { path, relationType, multiple } = event.currentTarget.dataset;
    const isMultiple = multiple === true || multiple === "true";
    this.relationTarget = {
      path,
      relationType: relationType || "",
      multiple: isMultiple,
    };
    this.setData({
      relationPicker: {
        open: true,
        path,
        relationType: relationType || "",
        multiple: isMultiple,
        keyword: "",
        options: this.relationOptions(""),
      },
    });
  },

  relationOptions(keyword) {
    const target = this.relationTarget;
    if (!target) return [];
    const current = getByPath(this.record, target.path);
    const selected = target.multiple ? (current || []) : [current].filter(Boolean);
    const query = String(keyword || "").toLowerCase();
    return this.repository.allRecords()
      .filter((item) => item.recordNo !== this.record.recordNo)
      .filter((item) => !item.deletedAt)
      .filter((item) => !target.relationType || item.type === target.relationType)
      .filter((item) => !query || `${item.title} ${item.recordNo} ${(item.tags || []).join(" ")}`.toLowerCase().includes(query))
      .map((item) => ({ ...recordCard(item), selected: selected.includes(item.recordNo) }));
  },

  onRelationSearch(event) {
    const keyword = event.detail.value;
    this.setData({
      "relationPicker.keyword": keyword,
      "relationPicker.options": this.relationOptions(keyword),
    });
  },

  toggleRelation(event) {
    const recordNo = event.currentTarget.dataset.recordNo;
    const target = this.relationTarget;
    if (target.multiple) {
      const current = getByPath(this.record, target.path) || [];
      this.writeField(target.path, current.includes(recordNo)
        ? current.filter((item) => item !== recordNo)
        : [...current, recordNo]);
      this.setData({ "relationPicker.options": this.relationOptions(this.data.relationPicker.keyword) });
    } else {
      this.writeField(target.path, recordNo);
      this.closeRelationPicker();
    }
  },

  removeRelation(event) {
    const { path, recordNo } = event.currentTarget.dataset;
    const current = getByPath(this.record, path);
    this.writeField(
      path,
      Array.isArray(current)
        ? current.filter((item) => item !== recordNo)
        : "",
    );
  },

  closeRelationPicker() {
    this.setData({ "relationPicker.open": false });
  },

  scheduleDraft() {
    this.setData({ saveStatus: "正在保存本地草稿…" });
    clearTimeout(this.draftTimer);
    this.draftTimer = setTimeout(() => this.flushDraft(), 350);
  },

  flushDraft() {
    if (!this.record || this.committed) return true;
    clearTimeout(this.draftTimer);
    this.typeSnapshots[this.record.type] = clone(this.record);
    try {
      this.repository.saveDraft(this.record.recordNo, {
        record: this.record,
        typeSnapshots: this.typeSnapshots,
        sectionExpanded: this.sectionExpanded,
        listDrafts: this.data.listDrafts,
      });
      if (!this.unloading) {
        this.setData({ saveStatus: `本地草稿已保存 · ${localTime(new Date())}` });
      }
      return true;
    } catch (_error) {
      if (!this.unloading) {
        this.setData({ saveStatus: "草稿保存失败：本机存储空间可能不足" });
        wx.showToast({ title: "草稿未保存，请先释放空间", icon: "none" });
      }
      return false;
    }
  },

  async saveRecord() {
    if (this.data.isSaving) return;
    if (this.data.asyncBusy) {
      wx.showToast({ title: `${this.data.asyncBusyMessage}，完成后再保存`, icon: "none" });
      return;
    }
    if (this.data.recordingState !== "idle") {
      wx.showToast({ title: "请先结束并保存当前录音", icon: "none" });
      return;
    }
    const alternateTypes = Object.keys(this.typeSnapshots || {})
      .filter((type) => type !== this.record.type);
    if (!this.editingExisting && alternateTypes.length && !this.typeCommitConfirmed) {
      return new Promise((resolve) => {
        wx.showModal({
          title: "只保存当前记录类型？",
          content: "正式档案只会提交当前类型；其他类型的专属草稿快照不会进入正式记录。若还要保留，请取消并先切回整理。",
          confirmText: "保存当前类型",
          success: async (result) => {
            if (!result.confirm) {
              resolve(false);
              return;
            }
            this.typeCommitConfirmed = true;
            await this.saveRecord();
            resolve(true);
          },
          fail: () => resolve(false),
        });
      });
    }
    let normalized;
    try {
      this.commitListDrafts();
      normalized = normalizeRecord(this.record, { now: new Date() });
    } catch (error) {
      this.flushDraft();
      wx.showModal({
        title: "已停止覆盖",
        content: error.message || "记录结构异常，原数据和草稿仍保留",
        showCancel: false,
      });
      return;
    }
    const errors = validateRecord(normalized);
    if (errors.length) {
      wx.showModal({
        title: "还不能保存",
        content: errors.slice(0, 3).join("\n"),
        showCancel: false,
        confirmText: "继续填写",
      });
      return;
    }
    const unresolvedMedia = normalized.media.filter((item) => (
      item && ["saving", "failed"].includes(item.saveStatus)
    ));
    if (unresolvedMedia.length) {
      wx.showModal({
        title: "媒体原文件尚未保存",
        content: `有 ${unresolvedMedia.length} 个图片或录音仍在保存中或保存失败。请先点“重试保存”，避免临时文件失效。`,
        showCancel: false,
      });
      return;
    }
    this.setData({
      isSaving: true,
      saveStatus: this.data.demoMode ? "正在写入本地档案…" : "正在上传媒体并写入云端档案…",
    });
    try {
      const saved = await this.repository.save(normalized);
      let profileSyncFailed = false;
      try {
        await this.repository.syncStoreProfileFromRecord(saved);
      } catch (_error) {
        profileSyncFailed = true;
      }
      this.record = saved;
      this.committed = true;
      this.cleanupRemovedMedia();
      const detailUrl = `/pages/detail/index?recordNo=${encodeURIComponent(saved.recordNo)}&saved=1`;
      if (this.editingExisting) {
        wx.showToast({
          title: profileSyncFailed ? "记录已保存，店铺档案同步待重试" : "修改已保存",
          icon: profileSyncFailed ? "none" : "success",
        });
        wx.navigateBack({
          fail: () => wx.redirectTo({ url: detailUrl }),
        });
      } else {
        if (profileSyncFailed) {
          wx.showToast({ title: "记录已保存，店铺档案同步待重试", icon: "none" });
        }
        wx.redirectTo({ url: detailUrl });
      }
    } catch (error) {
      this.setData({ isSaving: false, saveStatus: "保存失败，草稿仍在本地" });
      this.flushDraft();
      wx.showToast({ title: error.message || "保存失败", icon: "none" });
    }
  },

  cleanupRemovedMedia() {
    if (!this.pendingMediaCleanup || !this.pendingMediaCleanup.size) return;
    try {
      mediaService.cleanupUnreferenced(
        [...this.pendingMediaCleanup],
        this.repository.referencedMediaPaths(),
      ).forEach((path) => this.pendingMediaCleanup.delete(path));
    } catch (_error) {
      // 保留候选路径，下次保存或退出时重试；绝不影响记录保存。
    }
  },

  commitListDrafts() {
    const drafts = { ...this.data.listDrafts };
    this.data.sections
      .flatMap((section) => section.fields)
      .filter((field) => field.control === "tags" || field.control === "string-list")
      .forEach((field) => {
        const value = String(drafts[field.draftKey] || "").trim();
        if (!value) return;
        const current = Array.isArray(getByPath(this.record, field.path))
          ? getByPath(this.record, field.path)
          : [];
        setByPath(this.record, field.path, current.includes(value) ? current : [...current, value]);
        drafts[field.draftKey] = "";
      });
    this.setData({ listDrafts: drafts });
  },
});
