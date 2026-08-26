const { COMMON_SECTIONS, schemaFor, RECORD_TYPES } = require("../../domain/record-schema");
const { recordLocationText, storeKey } = require("../../domain/store-profile");
const { getByPath } = require("../../domain/value-utils");
const { recordCard, displayValue, formatDate } = require("../../utils/presentation");
const mediaService = require("../../services/media-service");
const audioService = require("../../services/audio-service");

function fieldDisplay(field, value) {
  if (field.control === "traffic-samples") {
    return (value || []).map((sample, index) => ({
      label: `样本 ${index + 1}`,
      value: [
        formatDate(sample.observedAt),
        sample.timeSlot,
        sample.dayType,
        sample.weather,
        sample.description,
        sample.audience,
        sample.counted ? `计数 ${sample.durationMinutes} 分钟 / ${sample.peopleCount} 人` : "未实际计数",
      ].filter(Boolean).join(" · "),
    }));
  }
  const displayed = displayValue(value);
  const unit = field.unit || (field.control === "money" ? "元" : "");
  return displayed && unit ? `${displayed} ${unit}` : displayed;
}

function typeFieldGroups(record) {
  const typeSchema = schemaFor(record.type);
  if (!typeSchema) return [];
  const sections = [
    ...COMMON_SECTIONS.filter((section) => section.id === "store-snapshot"),
    ...typeSchema.sections,
  ];
  return sections.map((section) => ({
    id: section.id,
    title: section.title,
    fields: section.fields.map((field) => {
      const value = getByPath(record, field.path);
      return {
        path: field.path,
        label: field.label,
        control: field.control,
        value: fieldDisplay(field, value),
        empty: Array.isArray(value) ? value.length === 0 : !String(value == null ? "" : value).trim(),
      };
    }).filter((field) => !field.empty),
  })).filter((section) => section.fields.length);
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

function locationView(record) {
  const location = record.location && typeof record.location === "object"
    ? record.location
    : {};
  return {
    name: String(location.name || ""),
    address: String(location.address || ""),
    latitude: location.latitude === "" || location.latitude == null ? "" : String(location.latitude),
    longitude: location.longitude === "" || location.longitude == null ? "" : String(location.longitude),
  };
}

function originView(record) {
  if (!record.origin || typeof record.origin !== "object") return null;
  const original = record.origin.originalContent || {};
  return {
    text: record.origin.text
      || (original.idea && original.idea.text)
      || original.facts
      || "原始闪记未填写文字",
    convertedAt: formatDate(record.origin.convertedAt, true),
  };
}

Page({
  data: {
    record: null,
    card: null,
    typeGroups: [],
    media: [],
    relations: [],
    reverseRelations: [],
    missingRelations: [],
    locationDetails: {},
    originDetails: null,
    storeRouteKey: "",
    deleted: false,
    loading: true,
    loadError: "",
  },

  onLoad(options) {
    this.recordNo = decodeURIComponent(options.recordNo || "");
    this.saved = options.saved === "1";
  },

  async onShow() {
    this.repository = getApp().globalData.repository;
    this.setData({ loading: true, loadError: "" });
    try {
      if (typeof this.repository.ready === "function") await this.repository.ready();
      this.loadRecord();
    } catch (error) {
      this.setData({
        loading: false,
        loadError: `${error.message || "请检查网络后重试"}；本地草稿不会被清除。`,
      });
      return;
    }
    if (this.saved) {
      this.saved = false;
      wx.showToast({ title: "已保存到本地档案", icon: "success" });
    }
  },

  onUnload() {
    if (this.audioContext) this.audioContext.destroy();
  },

  goHome() {
    wx.reLaunch({ url: "/pages/home/index" });
  },

  loadRecord() {
    try {
      const record = this.repository.get(this.recordNo, { includeDeleted: true });
      if (!record) {
        this.setData({
          loading: false,
          loadError: this.recordNo
            ? "这条记录不存在或当前账号无权读取。"
            : "缺少记录编号，请从首页打开一条记录。",
        });
        return;
      }
      const all = this.repository.allRecords();
      const directIds = new Set(Array.isArray(record.relatedRecordIds) ? record.relatedRecordIds : []);
      if (record.site) {
        (Array.isArray(record.site.competitorRecordIds) ? record.site.competitorRecordIds : [])
          .forEach((id) => directIds.add(id));
      }
      if (record.mode && record.mode.siteRecordId) directIds.add(record.mode.siteRecordId);
      const byId = new Map(all.map((item) => [item.recordNo, item]));
      const relations = [];
      const missingRelations = [];
      directIds.forEach((id) => {
        if (byId.has(id)) relations.push(recordCard(byId.get(id)));
        else missingRelations.push(id);
      });
      const reverseRelations = all
        .filter((item) => item.recordNo !== record.recordNo)
        .filter((item) => {
          if (Array.isArray(item.relatedRecordIds) && item.relatedRecordIds.includes(record.recordNo)) return true;
          if (
            item.site
            && Array.isArray(item.site.competitorRecordIds)
            && item.site.competitorRecordIds.includes(record.recordNo)
          ) return true;
          return Boolean(item.mode && item.mode.siteRecordId === record.recordNo);
        })
        .map(recordCard);
      this.record = record;
      const viewRecord = {
        ...record,
        questions: Array.isArray(record.questions) ? record.questions : [],
        tags: Array.isArray(record.tags) ? record.tags : [],
        media: Array.isArray(record.media) ? record.media : [],
      };
      this.setData({
        record: viewRecord,
        card: recordCard(record),
        typeGroups: typeFieldGroups(record),
        media: viewRecord.media.map(mediaView),
        relations,
        reverseRelations,
        missingRelations,
        locationDetails: locationView(record),
        originDetails: originView(record),
        storeRouteKey: record.classification && record.classification.storeName
          ? encodeURIComponent(storeKey(
            record.classification.storeName,
            recordLocationText(record),
          ))
          : "",
        deleted: Boolean(record.deletedAt),
        loading: false,
        loadError: "",
      });
    } catch (error) {
      this.setData({
        loading: false,
        loadError: `${error.message || "本地数据结构异常"}；原数据没有被覆盖。`,
      });
    }
  },

  editRecord() {
    wx.navigateTo({ url: `/pages/editor/index?recordNo=${encodeURIComponent(this.record.recordNo)}` });
  },

  openStore() {
    if (!this.data.storeRouteKey) return;
    wx.navigateTo({ url: `/pages/store/index?storeKey=${this.data.storeRouteKey}` });
  },

  deleteRecord() {
    if (this.redirectPendingDraft("移到回收站前")) return Promise.resolve(false);
    return new Promise((resolve) => {
      wx.showModal({
        title: "移到回收站？",
        content: "记录和关联编号会保留，可从首页筛选“只看回收站”恢复。",
        confirmText: "移到回收站",
        confirmColor: "#A52F2A",
        success: async (result) => {
          if (!result.confirm) {
            resolve(false);
            return;
          }
          try {
            if (!await this.repository.softDelete(this.record.recordNo)) throw new Error("记录不存在");
            this.loadRecord();
            wx.showToast({ title: "已移到回收站", icon: "none" });
            resolve(true);
          } catch (error) {
            wx.showToast({ title: error.message || "移入回收站失败，原记录未修改", icon: "none" });
            resolve(false);
          }
        },
        fail: () => resolve(false),
      });
    });
  },

  async restoreRecord() {
    try {
      if (!await this.repository.restore(this.record.recordNo)) throw new Error("记录不存在");
      this.loadRecord();
      wx.showToast({ title: "记录已恢复", icon: "success" });
    } catch (error) {
      wx.showToast({ title: error.message || "恢复失败，原记录未修改", icon: "none" });
    }
  },

  archiveRecord() {
    if (this.redirectPendingDraft("归档前")) return Promise.resolve(false);
    return new Promise((resolve) => {
      wx.showModal({
        title: "归档这条记录？",
        content: "记录和关联仍会保留，可随时恢复为待整理。",
        confirmText: "归档",
        success: async (result) => {
          resolve(result.confirm
            ? this.updateRecordStatus("archived", "已归档")
            : false);
        },
        fail: () => resolve(false),
      });
    });
  },

  unarchiveRecord() {
    if (this.redirectPendingDraft("恢复状态前")) return Promise.resolve(false);
    return this.updateRecordStatus("inbox", "已恢复为待整理");
  },

  redirectPendingDraft(action) {
    try {
      if (!this.repository.loadDraft(this.record.recordNo)) return false;
      wx.showModal({
        title: "这条记录有未保存草稿",
        content: `${action}请先继续编辑并保存，避免未提交内容被旧版本覆盖。`,
        showCancel: false,
        confirmText: "继续编辑",
        success: () => this.editRecord(),
      });
      return true;
    } catch (error) {
      wx.showToast({ title: error.message || "草稿读取失败", icon: "none" });
      return true;
    }
  },

  async updateRecordStatus(status, message) {
    try {
      await this.repository.save({ ...this.record, status });
      this.loadRecord();
      wx.showToast({ title: message, icon: "success" });
      return true;
    } catch (error) {
      wx.showToast({ title: error.message || "状态更新失败", icon: "none" });
      return false;
    }
  },

  convertIdea() {
    if (this.redirectPendingDraft("转换类型前")) return Promise.resolve(false);
    const targets = RECORD_TYPES.filter((item) => item.value !== "idea");
    return new Promise((resolve) => {
      wx.showActionSheet({
        itemList: targets.map((item) => item.label),
        success: async (result) => {
          const target = targets[result.tapIndex];
          if (!target) {
            resolve(false);
            return;
          }
          try {
            const converted = await this.repository.convertIdea(this.record.recordNo, target.value);
            if (!converted || !converted.recordNo) throw new Error("转换未完成");
            this.recordNo = converted.recordNo;
            this.loadRecord();
            wx.showToast({ title: `已整理为${target.shortLabel}`, icon: "success" });
            resolve(true);
          } catch (error) {
            wx.showToast({ title: error.message || "转换失败，原记录未修改", icon: "none" });
            resolve(false);
          }
        },
        fail: () => resolve(false),
      });
    });
  },

  openRelation(event) {
    wx.navigateTo({ url: `/pages/detail/index?recordNo=${encodeURIComponent(event.currentTarget.dataset.recordNo)}` });
  },

  previewImage(event) {
    mediaService.previewImages(this.record.media, event.currentTarget.dataset.mediaId)
      .catch(() => wx.showToast({ title: "示例图片没有真实文件", icon: "none" }));
  },

  async playAudio(event) {
    const media = this.record.media.find((item) => item.mediaId === event.currentTarget.dataset.mediaId);
    if (!media || String(media.localPath || "").startsWith("sample://")) {
      wx.showToast({ title: "示例录音没有真实文件", icon: "none" });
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
});
