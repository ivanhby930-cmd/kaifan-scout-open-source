const {
  generateRecordNo,
  normalizeRecord,
  validateRecord,
  convertIdeaRecord,
} = require("../domain/record");
const { filterRecords, collectTags } = require("../domain/record-filter");
const { clone } = require("../domain/value-utils");
const {
  normalizeStoreProfile,
  profileFromRecord,
  recordLocationText,
  storeKey,
} = require("../domain/store-profile");
const { LocalRepository } = require("./local-repository");
const mediaService = require("../services/media-service");

function errorFrom(payload = {}) {
  const error = new Error(payload.message || "云端请求失败");
  error.code = payload.code || "CLOUD_REQUEST_FAILED";
  error.detailCode = payload.detailCode || "";
  return error;
}

function cloudRecord(record) {
  const value = clone(record);
  delete value._id;
  delete value._openid;
  delete value._cloudId;
  value.media = (value.media || []).map((media) => ({
    ...media,
    localPath: "",
    localThumbnailPath: "",
  }));
  return value;
}

function mergeLocalMedia(saved, local) {
  const paths = new Map((local.media || []).map((media) => [media.mediaId, media]));
  return {
    ...saved,
    media: (saved.media || []).map((media) => {
      const source = paths.get(media.mediaId) || {};
      return {
        ...media,
        localPath: source.localPath || "",
        localThumbnailPath: source.localThumbnailPath || "",
      };
    }),
  };
}

class CloudRepository {
  constructor(config = {}) {
    this.config = config;
    this.local = new LocalRepository({ demoMode: false });
    this.records = [];
    this.profiles = [];
    this.estimates = [];
    this.hidden = [];
    this.loaded = false;
    this.loading = null;
    this.invoke = config.callFunction || null;
  }

  assertEnabled() {
    if (!this.config.CLOUD_ENABLED || !this.config.CLOUD_ENV_ID) {
      const error = new Error("正式 CloudBase 环境尚未配置");
      error.code = "BLOCKED_EXTERNAL";
      throw error;
    }
  }

  assertReady() {
    this.assertEnabled();
    if (!this.loaded) {
      const error = new Error("云端档案仍在载入，请稍后重试");
      error.code = "CLOUD_REPOSITORY_LOADING";
      throw error;
    }
  }

  async call(action, data = {}) {
    if (this.config.DEMO_MODE) {
      const error = new Error("本地模式禁止调用云端仓库");
      error.code = "BLOCKED_EXTERNAL";
      throw error;
    }
    this.assertEnabled();
    const invoke = this.invoke || ((request) => wx.cloud.callFunction(request));
    const response = await invoke({
      name: "dataApi",
      data: { action, ...data },
    });
    const payload = response && response.result !== undefined ? response.result : response;
    if (!payload || payload.ok !== true) throw errorFrom(payload);
    return payload;
  }

  ready(options = {}) {
    if (options.reload) this.loading = null;
    if (!this.loading) {
      this.loading = this.call("bootstrap").then((payload) => {
        this.records = (payload.records || []).map((record) => ({
          ...normalizeRecord(record, { now: record.updatedAt || record.createdAt }),
          _cloudId: record._cloudId || record._id || "",
        }));
        this.profiles = (payload.storeProfiles || []).map((profile) => normalizeStoreProfile(
          profile,
          profile.updatedAt || profile.createdAt,
        ));
        this.estimates = clone(payload.businessEstimates || []);
        this.hidden = clone(payload.hiddenTags || []);
        this.loaded = true;
        return this;
      }).catch((error) => {
        this.loaded = false;
        this.loading = null;
        throw error;
      });
    }
    return this.loading;
  }

  allRecords() {
    this.assertReady();
    return clone(this.records);
  }

  list(filters = {}) {
    return filterRecords(this.allRecords(), filters);
  }

  get(recordNo, options = {}) {
    const record = this.allRecords().find((item) => item.recordNo === recordNo);
    if (!record || (!options.includeDeleted && record.deletedAt)) return null;
    return clone(record);
  }

  nextRecordNo(now = new Date()) {
    this.assertReady();
    const day = generateRecordNo(now, 1).slice(4, 12);
    const pattern = new RegExp(`^REC-${day}-(\\d+)$`);
    const maximum = this.records.reduce((value, record) => {
      const match = String(record.recordNo || "").match(pattern);
      return match ? Math.max(value, Number(match[1]) || 0) : value;
    }, 0);
    return generateRecordNo(now, maximum + 1);
  }

  async save(record, options = {}) {
    await this.ready();
    let normalized = normalizeRecord(record, { now: options.now || new Date() });
    const errors = validateRecord(normalized, { allowEmpty: Boolean(options.allowEmpty) });
    if (errors.length) {
      const error = new Error(errors[0]);
      error.validationErrors = errors;
      throw error;
    }
    normalized = await mediaService.uploadRecordMedia(normalized);
    const payload = await this.call("saveRecord", {
      record: cloudRecord(normalized),
      cloudId: record._cloudId || "",
      allowTypeChange: Boolean(options.allowTypeChange),
    });
    const saved = mergeLocalMedia({
      ...payload.record,
      _cloudId: payload.cloudId,
    }, normalized);
    const index = this.records.findIndex((item) => item._cloudId === saved._cloudId);
    if (index >= 0) this.records[index] = saved;
    else this.records.unshift(saved);
    this.clearDraft(record.recordNo);
    if (saved.recordNo !== record.recordNo) this.clearDraft(saved.recordNo);
    return clone(saved);
  }

  async setDeleted(recordNo, deleted) {
    await this.ready();
    const payload = await this.call(deleted ? "softDeleteRecord" : "restoreRecord", { recordNo });
    const index = this.records.findIndex((item) => item.recordNo === recordNo);
    if (index >= 0) this.records[index] = { ...this.records[index], ...payload.record };
    return index >= 0;
  }

  softDelete(recordNo) { return this.setDeleted(recordNo, true); }
  restore(recordNo) { return this.setDeleted(recordNo, false); }

  related(recordNo) {
    const records = this.allRecords().filter((item) => !item.deletedAt);
    const source = records.find((item) => item.recordNo === recordNo);
    const ids = new Set(source && Array.isArray(source.relatedRecordIds)
      ? source.relatedRecordIds
      : []);
    records.forEach((record) => {
      if ((record.relatedRecordIds || []).includes(recordNo)) ids.add(record.recordNo);
    });
    return records.filter((record) => ids.has(record.recordNo));
  }

  storeProfiles() {
    this.assertReady();
    return clone(this.profiles);
  }

  getStoreProfile(profileKey) {
    this.assertReady();
    return clone(this.profiles.find((profile) => profile.storeKey === profileKey) || null);
  }

  async saveStoreProfile(profile, now = new Date()) {
    await this.ready();
    const normalized = normalizeStoreProfile(profile, now);
    const payload = await this.call("saveStoreProfile", { profile: normalized });
    const saved = normalizeStoreProfile(payload.profile, payload.profile.updatedAt);
    const index = this.profiles.findIndex((item) => item.storeKey === saved.storeKey);
    if (index >= 0) this.profiles[index] = saved;
    else this.profiles.unshift(saved);
    return clone(saved);
  }

  async syncStoreProfileFromRecord(record, now = new Date()) {
    const key = storeKey(
      record.classification && record.classification.storeName,
      recordLocationText(record),
    );
    if (!key) return null;
    return this.saveStoreProfile(profileFromRecord(record, this.getStoreProfile(key), now), now);
  }

  businessEstimates(profileKey = "") {
    this.assertReady();
    return clone(this.estimates)
      .filter((item) => !profileKey || item.storeKey === profileKey)
      .sort((left, right) => new Date(right.createdAt || 0) - new Date(left.createdAt || 0));
  }

  async saveBusinessEstimate(snapshot) {
    await this.ready();
    const payload = await this.call("saveBusinessEstimate", { estimate: snapshot });
    const index = this.estimates.findIndex((item) => item.estimateId === snapshot.estimateId);
    if (index >= 0) this.estimates[index] = payload.estimate;
    else this.estimates.unshift(payload.estimate);
    return clone(payload.estimate);
  }

  tags(options = {}) {
    const hidden = new Set(this.hiddenTags());
    const tags = collectTags(this.allRecords()).map((item) => ({
      ...item,
      hidden: hidden.has(item.label),
    }));
    hidden.forEach((label) => {
      if (!tags.some((item) => item.label === label)) tags.push({ label, count: 0, hidden: true });
    });
    return options.includeHidden ? tags : tags.filter((item) => !item.hidden);
  }

  hiddenTags() {
    this.assertReady();
    return clone(this.hidden);
  }

  async saveHiddenTags(tags) {
    await this.ready();
    const payload = await this.call("saveSettings", {
      settings: { hiddenTags: [...new Set(tags)].filter(Boolean) },
    });
    this.hidden = clone(payload.settings.hiddenTags || []);
  }

  hideTag(label) { return this.saveHiddenTags([...this.hiddenTags(), String(label || "")]); }
  restoreTag(label) { return this.saveHiddenTags(this.hiddenTags().filter((item) => item !== label)); }

  saveDraft(...args) { return this.local.saveDraft(...args); }
  rehomeDraft(...args) { return this.local.rehomeDraft(...args); }
  loadDraft(...args) { return this.local.loadDraft(...args); }
  clearDraft(...args) { return this.local.clearDraft(...args); }

  latestDraft(type) {
    const draft = this.local.latestDraft(type);
    if (!draft) return null;
    return this.records.some((record) => record.recordNo === draft.value.record.recordNo)
      ? null
      : draft;
  }

  referencedMediaPaths() {
    const paths = new Set(this.local.referencedMediaPaths());
    this.records.forEach((record) => (record.media || []).forEach((media) => {
      [media.localPath, media.localThumbnailPath].filter(Boolean).forEach((path) => paths.add(path));
    }));
    return paths;
  }

  async convertIdea(recordNo, targetType, now = new Date()) {
    const record = this.get(recordNo);
    return this.save(convertIdeaRecord(record, targetType, now), {
      now,
      allowTypeChange: true,
    });
  }
}

module.exports = {
  cloudRecord,
  mergeLocalMedia,
  CloudRepository,
};
