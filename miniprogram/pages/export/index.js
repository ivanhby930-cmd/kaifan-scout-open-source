const {
  writeExportPackage,
  shareExport,
  removeExportPackage,
  estimateMediaBytes,
} = require("../../services/export-service");
const { RECORD_TYPES, STATUSES } = require("../../domain/record-schema");
const { mediaManifest } = require("../../domain/export-builder");

const PACKAGE_TYPES = [
  {
    value: "ai_light",
    label: "AI 轻量侦察包",
    description: "完整 JSON、可读 Markdown、AI 使用说明和媒体映射；可选择媒体范围。",
  },
  {
    value: "full_backup",
    label: "本机完整备份包",
    description: "忽略首页筛选，备份全库（含回收站）与可读取原始媒体；本机安全上限 32 MB，超限不生成假完整包。",
  },
];

const MEDIA_MODES = [
  { value: "text", label: "仅文字", description: "体积最小，保留媒体映射和 fileID" },
  { value: "thumbnails", label: "文字＋缩略图", description: "仅复制已有缩略图，不复制音频" },
  { value: "all", label: "包含全部媒体", description: "复制当前设备可读取的图片与音频" },
];

function humanBytes(value) {
  const bytes = Number(value || 0);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function filterSummary(filters) {
  const items = [];
  const typeLabels = new Map(RECORD_TYPES.map((item) => [item.value, item.shortLabel]));
  const statusLabels = new Map(STATUSES.map((item) => [item.value, item.label]));
  if ((filters.types || []).length) {
    items.push(`类型 ${filters.types.map((value) => typeLabels.get(value) || value).join("、")}`);
  }
  if ((filters.statuses || []).length) {
    items.push(`状态 ${filters.statuses.map((value) => statusLabels.get(value) || value).join("、")}`);
  }
  if ((filters.majorCategories || []).length) items.push(`大品类 ${filters.majorCategories.join("、")}`);
  if ((filters.minorCategories || []).length) items.push(`小品类 ${filters.minorCategories.join("、")}`);
  if ((filters.venueTypes || []).length) items.push(`位置 ${filters.venueTypes.join("、")}`);
  if ((filters.floorLevels || []).length) items.push(`楼层 ${filters.floorLevels.join("、")}`);
  if ((filters.tags || []).length) items.push(`标签 ${filters.tags.join("、")}`);
  if (filters.keyword) items.push(`关键词「${filters.keyword}」`);
  if (filters.location) items.push(`地点「${filters.location}」`);
  if (filters.startAt || filters.endAt) items.push(`${(filters.startAt || "").slice(0, 10) || "不限"} 至 ${(filters.endAt || "").slice(0, 10) || "不限"}`);
  if (filters.deletedOnly) items.push("只看回收站");
  return items.length ? items : ["全部未删除记录"];
}

Page({
  data: {
    packageTypes: PACKAGE_TYPES,
    mediaModes: MEDIA_MODES,
    packageType: "ai_light",
    mediaMode: "text",
    filters: {},
    filterSummary: [],
    recordCount: 0,
    imageCount: 0,
    audioCount: 0,
    estimatedTextSize: "0 B",
    mediaEstimateText: "正在估算…",
    generating: false,
    result: null,
    error: "",
    history: [],
    cloudMode: false,
  },

  async onLoad() {
    const globalData = getApp().globalData || {};
    this.repository = globalData.repository;
    const filters = globalData.exportFilters || {};
    const env = globalData.env || {};
    this.env = env;
    let storedHistory = [];
    try {
      const stored = wx.getStorageSync("kaifan-scout:exports:v1");
      storedHistory = Array.isArray(stored) ? stored : [];
    } catch (_error) {
      // Exporting fresh data must remain available when optional history is unreadable.
    }
    try {
      if (typeof this.repository.ready === "function") await this.repository.ready();
      this.filteredRecords = this.repository.list(filters);
      this.backupRecords = this.repository.allRecords();
      this.setData({
        filters,
        history: storedHistory,
        cloudMode: env.DEMO_MODE === false && env.CLOUD_ENABLED === true,
      }, () => this.applyRecordScope("ai_light"));
    } catch (error) {
      this.filteredRecords = [];
      this.backupRecords = [];
      this.records = [];
      this.setData({
        filters,
        history: storedHistory,
        filterSummary: filterSummary(filters),
        error: `${error.message || "本地记录读取失败"}；原数据没有被覆盖`,
      });
    }
  },

  applyRecordScope(packageType) {
    this.records = packageType === "full_backup"
      ? this.backupRecords
      : this.filteredRecords;
    const media = mediaManifest(this.records, { mediaMode: "text" });
    this.setData({
      filterSummary: packageType === "full_backup"
        ? ["全部记录（包含回收站，不受首页筛选影响）"]
        : filterSummary(this.data.filters),
      recordCount: this.records.length,
      imageCount: media.filter((item) => item.kind === "image").length,
      audioCount: media.filter((item) => item.kind === "audio").length,
      estimatedTextSize: humanBytes(JSON.stringify(this.records).length * 2),
    }, () => this.updateMediaEstimate());
  },

  choosePackage(event) {
    const packageType = event.currentTarget.dataset.value;
    this.setData({
      packageType,
      mediaMode: packageType === "full_backup" ? "all" : this.data.mediaMode,
      mediaModes: MEDIA_MODES.map((item) => ({
        ...item,
        disabled: packageType === "full_backup" && item.value !== "all",
      })),
      result: null,
      error: "",
    }, () => this.applyRecordScope(packageType));
  },

  chooseMediaMode(event) {
    if (this.data.packageType === "full_backup") return;
    this.setData({
      mediaMode: event.currentTarget.dataset.value,
      result: null,
      error: "",
    }, () => this.updateMediaEstimate());
  },

  async updateMediaEstimate() {
    const packageType = this.data.packageType;
    const mediaMode = this.data.mediaMode;
    this.setData({ mediaEstimateText: "正在估算…" });
    const estimate = await estimateMediaBytes(this.records, packageType, mediaMode);
    if (packageType !== this.data.packageType || mediaMode !== this.data.mediaMode) return;
    const known = estimate.bytes ? `可读取约 ${humanBytes(estimate.bytes)}` : "";
    const unknown = estimate.unknownCount ? `${estimate.unknownCount} 个媒体体积未知` : "";
    this.setData({
      mediaEstimateText: [known, unknown].filter(Boolean).join("，") || "0 B",
    });
  },

  async generateExport() {
    if (this.data.generating || !this.records.length) return;
    this.setData({ generating: true, result: null, error: "" });
    try {
      if (this.data.cloudMode && this.data.packageType === "ai_light") {
        if (this.env.DEMO_MODE) throw new Error("本地模式禁止调用云端导出");
        const response = await wx.cloud.callFunction({
          name: "buildExport",
          data: { filters: this.data.filters },
        });
        const payload = response.result || {};
        if (!payload.ok) throw new Error(payload.message || "云端导出失败");
        const finished = {
          cloud: true,
          status: "success",
          generatedAt: payload.exportedAt,
          recordCount: payload.recordCount,
          files: payload.files || [],
          filesText: (payload.files || []).map((file) => file.name),
          linksText: (payload.files || []).map((file) => file.tempFileURL).filter(Boolean).join("\n"),
          includedMediaCount: 0,
          includedSizeText: "媒体以 fileID 映射",
          missingMediaCount: 0,
          historySaved: true,
          packageType: "ai_light",
        };
        const history = [finished, ...this.data.history].slice(0, 2);
        wx.setStorageSync("kaifan-scout:exports:v1", history);
        this.setData({ result: finished, history });
        return;
      }
      const result = await writeExportPackage(
        this.records,
        this.data.packageType === "full_backup"
          ? { scope: "all_records", includeDeleted: true }
          : this.data.filters,
        {
          packageType: this.data.packageType,
          mediaMode: this.data.mediaMode,
          storeProfiles: this.data.packageType === "full_backup"
            ? this.repository.storeProfiles()
            : [],
          businessEstimates: this.data.packageType === "full_backup"
            ? this.repository.businessEstimates()
            : [],
        },
        new Date(),
      );
      const finished = {
        ...result,
        status: "success",
        generatedAt: new Date().toISOString(),
        includedSizeText: humanBytes(result.includedBytes),
        filesText: result.files.map((file) => file.split("/").pop()),
      };
      const history = [finished, ...this.data.history].slice(0, 2);
      const expired = this.data.history.slice(1);
      try {
        wx.setStorageSync("kaifan-scout:exports:v1", history);
        finished.historySaved = true;
      } catch (_error) {
        finished.historySaved = false;
      }
      this.setData({ result: finished, history });
      if (finished.historySaved) {
        await Promise.all(expired.map((item) => removeExportPackage(item)));
      }
    } catch (error) {
      this.setData({ error: error.message || "导出生成失败" });
    } finally {
      this.setData({ generating: false });
    }
  },

  async shareResult() {
    if (!this.data.result) return;
    if (this.data.result.cloud) {
      wx.setClipboardData({
        data: this.data.result.linksText,
        success: () => wx.showToast({ title: "下载链接已复制", icon: "success" }),
      });
      return;
    }
    try {
      await shareExport(this.data.result.zipPath);
    } catch (error) {
      wx.showModal({
        title: "当前环境不能直接分享",
        content: `${error.message}\n\nZIP 已真实保存在小程序用户目录，可稍后在真机或支持文件分享的微信中重试。`,
        showCancel: false,
      });
    }
  },

  copyPath() {
    if (!this.data.result) return;
    wx.setClipboardData({
      data: this.data.result.cloud ? this.data.result.linksText : this.data.result.zipPath,
    });
  },

  createFollowUp() {
    wx.redirectTo({ url: "/pages/editor/index?type=idea&fresh=1&review=1" });
  },
});
