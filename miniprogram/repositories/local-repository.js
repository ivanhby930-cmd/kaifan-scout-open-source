const {
  SCHEMA_VERSION,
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
const { assertSafeFileToken } = require("../utils/file-token");

const KEYS = {
  records: "kaifan-scout:records:v1",
  drafts: "kaifan-scout:drafts:v1",
  counters: "kaifan-scout:counters:v1",
  seedVersion: "kaifan-scout:seed-version",
  hiddenTags: "kaifan-scout:hidden-tags:v1",
  storeProfiles: "kaifan-scout:store-profiles:v1",
  businessEstimates: "kaifan-scout:business-estimates:v1",
};

function memoryStorage(initial = {}) {
  const state = clone(initial);
  return {
    get(key) { return clone(state[key]); },
    has(key) { return Object.prototype.hasOwnProperty.call(state, key); },
    set(key, value) { state[key] = clone(value); },
    remove(key) { delete state[key]; },
    snapshot() { return clone(state); },
  };
}

function wxStorage() {
  if (typeof wx === "undefined" || !wx.getStorageSync) return memoryStorage();
  return {
    get(key) { return wx.getStorageSync(key); },
    has(key) { return wx.getStorageInfoSync().keys.includes(key); },
    set(key, value) { wx.setStorageSync(key, value); },
    remove(key) { wx.removeStorageSync(key); },
  };
}

class LocalRepository {
  constructor(options = {}) {
    this.storage = options.storage || wxStorage();
    this.demoMode = options.demoMode !== false;
    this.seedRecords = Array.isArray(options.seedRecords) ? clone(options.seedRecords) : [];
  }

  readObjectStore(key, label, code) {
    const exists = this.storage.has
      ? this.storage.has(key)
      : this.storage.get(key) !== undefined;
    if (!exists) return {};
    const value = this.storage.get(key);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
    const error = new Error(`${label}结构异常，已停止读写以防覆盖原数据`);
    error.code = code;
    throw error;
  }

  readArrayStore(key, label, code) {
    const exists = this.storage.has
      ? this.storage.has(key)
      : this.storage.get(key) !== undefined;
    if (!exists) return [];
    const value = this.storage.get(key);
    if (Array.isArray(value)) return value;
    const error = new Error(`${label}结构异常，已停止读写以防覆盖原数据`);
    error.code = code;
    throw error;
  }

  seedIfNeeded() {
    if (!this.demoMode || !this.seedRecords.length) return;
    if (this.storage.has && this.storage.has(KEYS.records)) return;
    const existing = this.storage.get(KEYS.records);
    if (existing !== undefined && existing !== "") return;
    this.storage.set(KEYS.records, clone(this.seedRecords));
    this.storage.set(KEYS.seedVersion, 1);
  }

  allRecords() {
    this.seedIfNeeded();
    const records = this.storage.get(KEYS.records);
    if (records === undefined || records === "") return [];
    if (!Array.isArray(records)) {
      const error = new Error("本地记录容器结构异常，已停止读写以防覆盖原数据");
      error.code = "INVALID_RECORD_STORE";
      throw error;
    }
    let migrated = false;
    const result = records.map((record) => {
      const version = record && record.schemaVersion === undefined
        ? 1
        : Number(record && record.schemaVersion);
      if (!Number.isInteger(version) || version >= SCHEMA_VERSION) return record;
      try {
        const normalized = normalizeRecord(record, {
          now: record.updatedAt || record.createdAt,
        });
        migrated = true;
        return normalized;
      } catch (_error) {
        return record;
      }
    });
    if (migrated) this.storage.set(KEYS.records, result);
    return result;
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
    const day = generateRecordNo(now, 1).slice(4, 12);
    const counters = this.readObjectStore(KEYS.counters, "本地编号计数器", "INVALID_COUNTER_STORE");
    const drafts = this.readObjectStore(KEYS.drafts, "本地草稿容器", "INVALID_DRAFT_STORE");
    const recordNos = [
      ...this.allRecords().map((record) => record.recordNo),
      ...Object.values(drafts)
        .map((draft) => draft && draft.value && (draft.value.record || draft.value))
        .filter(Boolean)
        .map((record) => record.recordNo),
    ];
    const pattern = new RegExp(`^REC-${day}-(\\d+)$`);
    const stored = Object.prototype.hasOwnProperty.call(counters, day) ? counters[day] : 0;
    if (typeof stored !== "number" || !Number.isSafeInteger(stored) || stored < 0) {
      const error = new Error("本地编号计数器数值异常，已停止生成以防记录互相覆盖");
      error.code = "INVALID_COUNTER_STORE";
      throw error;
    }
    const maxExisting = recordNos.reduce((maximum, recordNo) => {
      const match = String(recordNo || "").match(pattern);
      if (!match) return maximum;
      const sequence = Number(match[1]);
      return Number.isSafeInteger(sequence) && sequence >= 1
        ? Math.max(maximum, sequence)
        : maximum;
    }, 0);
    const sequence = Math.max(stored, maxExisting) + 1;
    if (!Number.isSafeInteger(sequence)) {
      const error = new Error("本地编号序号已超出安全范围，已停止生成以防记录互相覆盖");
      error.code = "INVALID_COUNTER_STORE";
      throw error;
    }
    const recordNo = generateRecordNo(now, sequence);
    if (recordNos.includes(recordNo)) {
      const error = new Error("本地编号发生冲突，已停止生成以防记录互相覆盖");
      error.code = "INVALID_COUNTER_STORE";
      throw error;
    }
    counters[day] = sequence;
    this.storage.set(KEYS.counters, counters);
    return recordNo;
  }

  save(record, options = {}) {
    const normalized = normalizeRecord(record, { now: options.now || new Date() });
    const errors = validateRecord(normalized, { allowEmpty: Boolean(options.allowEmpty) });
    if (errors.length) {
      const error = new Error(errors[0]);
      error.validationErrors = errors;
      throw error;
    }
    this.readObjectStore(KEYS.drafts, "本地草稿容器", "INVALID_DRAFT_STORE");
    const records = this.allRecords();
    const index = records.findIndex((item) => item.recordNo === normalized.recordNo);
    if (index >= 0) {
      if (
        records[index].type !== normalized.type
        && (
          !options.allowTypeChange
          || records[index].type !== "idea"
          || !normalized.origin
          || normalized.origin.type !== "idea"
        )
      ) {
        const error = new Error("已保存记录不能直接改类型；灵感必须走保留原文的正式转换");
        error.code = "TYPE_CHANGE_REQUIRES_CONVERSION";
        throw error;
      }
      normalized.createdAt = records[index].createdAt;
      records[index] = normalized;
    } else {
      records.unshift(normalized);
    }
    this.storage.set(KEYS.records, records);
    this.clearDraft(normalized.recordNo);
    return clone(normalized);
  }

  softDelete(recordNo, now = new Date()) {
    const records = this.allRecords();
    const index = records.findIndex((item) => item.recordNo === recordNo);
    if (index < 0) return false;
    records[index] = { ...records[index], deletedAt: now.toISOString(), updatedAt: now.toISOString() };
    this.storage.set(KEYS.records, records);
    return true;
  }

  restore(recordNo, now = new Date()) {
    const records = this.allRecords();
    const index = records.findIndex((item) => item.recordNo === recordNo);
    if (index < 0) return false;
    records[index] = { ...records[index], deletedAt: null, updatedAt: now.toISOString() };
    this.storage.set(KEYS.records, records);
    return true;
  }

  related(recordNo) {
    const records = this.allRecords().filter((item) => !item.deletedAt);
    const source = records.find((item) => item.recordNo === recordNo);
    const direct = new Set(source && Array.isArray(source.relatedRecordIds)
      ? source.relatedRecordIds
      : []);
    records.forEach((item) => {
      if (Array.isArray(item.relatedRecordIds) && item.relatedRecordIds.includes(recordNo)) {
        direct.add(item.recordNo);
      }
    });
    return records.filter((item) => direct.has(item.recordNo)).map(clone);
  }

  storeProfiles() {
    return Object.values(
      this.readObjectStore(KEYS.storeProfiles, "店铺档案容器", "INVALID_STORE_PROFILE_STORE"),
    ).map(clone);
  }

  getStoreProfile(profileKey) {
    const profiles = this.readObjectStore(
      KEYS.storeProfiles,
      "店铺档案容器",
      "INVALID_STORE_PROFILE_STORE",
    );
    return clone(Object.prototype.hasOwnProperty.call(profiles, profileKey)
      ? profiles[profileKey]
      : null);
  }

  saveStoreProfile(profile, now = new Date()) {
    const normalized = normalizeStoreProfile(profile, now);
    const profiles = this.readObjectStore(
      KEYS.storeProfiles,
      "店铺档案容器",
      "INVALID_STORE_PROFILE_STORE",
    );
    const existing = profiles[normalized.storeKey];
    if (existing && existing.createdAt) normalized.createdAt = existing.createdAt;
    profiles[normalized.storeKey] = normalized;
    this.storage.set(KEYS.storeProfiles, profiles);
    return clone(normalized);
  }

  syncStoreProfileFromRecord(record, now = new Date()) {
    const classification = record && record.classification;
    const profileKey = storeKey(
      classification && classification.storeName,
      recordLocationText(record),
    );
    if (!profileKey) return null;
    const existing = this.getStoreProfile(profileKey);
    return this.saveStoreProfile(profileFromRecord(record, existing, now), now);
  }

  businessEstimates(profileKey = "") {
    return this.readArrayStore(
      KEYS.businessEstimates,
      "经营测算历史",
      "INVALID_BUSINESS_ESTIMATE_STORE",
    )
      .filter((item) => !profileKey || item.storeKey === profileKey)
      .sort((left, right) => new Date(right.createdAt || 0) - new Date(left.createdAt || 0))
      .map(clone);
  }

  saveBusinessEstimate(snapshot) {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
      throw new Error("经营测算结果无效");
    }
    if (!snapshot.estimateId || !snapshot.storeKey || !snapshot.createdAt) {
      throw new Error("经营测算结果缺少编号、店铺或时间");
    }
    if (
      typeof snapshot.formulaVersion !== "string"
      || !snapshot.formulaVersion.trim()
      || !snapshot.input
      || typeof snapshot.input !== "object"
      || Array.isArray(snapshot.input)
      || !snapshot.result
      || typeof snapshot.result !== "object"
      || Array.isArray(snapshot.result)
    ) {
      throw new Error("经营测算结果缺少公式版本、输入快照或结果");
    }
    if (!["formula_only", "ai_assisted"].includes(snapshot.source)) {
      throw new Error("经营测算来源无效");
    }
    if (!Number.isFinite(new Date(snapshot.createdAt).getTime())) {
      throw new Error("经营测算时间无效");
    }
    const estimates = this.readArrayStore(
      KEYS.businessEstimates,
      "经营测算历史",
      "INVALID_BUSINESS_ESTIMATE_STORE",
    );
    const index = estimates.findIndex((item) => item.estimateId === snapshot.estimateId);
    if (index >= 0) estimates[index] = clone(snapshot);
    else estimates.unshift(clone(snapshot));
    this.storage.set(KEYS.businessEstimates, estimates);
    return clone(snapshot);
  }

  tags(options = {}) {
    const hidden = new Set(this.hiddenTags());
    const tags = collectTags(this.allRecords()).map((item) => ({
      ...item,
      hidden: hidden.has(item.label),
    }));
    const known = new Set(tags.map((item) => item.label));
    hidden.forEach((label) => {
      if (!known.has(label)) tags.push({ label, count: 0, hidden: true });
    });
    return options.includeHidden ? tags : tags.filter((item) => !item.hidden);
  }

  hiddenTags() {
    return this.readArrayStore(KEYS.hiddenTags, "隐藏标签容器", "INVALID_HIDDEN_TAG_STORE");
  }

  hideTag(label) {
    const tags = new Set(this.hiddenTags());
    tags.add(String(label || ""));
    tags.delete("");
    this.storage.set(KEYS.hiddenTags, [...tags]);
  }

  restoreTag(label) {
    this.storage.set(KEYS.hiddenTags, this.hiddenTags().filter((item) => item !== label));
  }

  saveDraft(recordNo, value) {
    const safeRecordNo = assertSafeFileToken(recordNo, "草稿记录编号");
    const drafts = this.readObjectStore(KEYS.drafts, "本地草稿容器", "INVALID_DRAFT_STORE");
    drafts[safeRecordNo] = { value: clone(value), savedAt: new Date().toISOString() };
    this.storage.set(KEYS.drafts, drafts);
    return clone(drafts[safeRecordNo]);
  }

  rehomeDraft(recordNo, nextRecordNo) {
    const sourceKey = assertSafeFileToken(recordNo, "原草稿记录编号");
    const targetKey = assertSafeFileToken(nextRecordNo, "新草稿记录编号");
    const drafts = this.readObjectStore(KEYS.drafts, "本地草稿容器", "INVALID_DRAFT_STORE");
    if (!Object.prototype.hasOwnProperty.call(drafts, sourceKey)) return null;
    if (Object.prototype.hasOwnProperty.call(drafts, targetKey)) {
      const error = new Error("新草稿编号已存在，已停止隔离以防覆盖");
      error.code = "DRAFT_RECORD_NO_CONFLICT";
      throw error;
    }
    const moved = clone(drafts[sourceKey]);
    const payload = moved && moved.value;
    const updateRecordNo = (record) => {
      if (record && typeof record === "object" && record.recordNo === sourceKey) {
        record.recordNo = targetKey;
      }
    };
    if (payload && typeof payload === "object") {
      updateRecordNo(payload.record || payload);
      Object.values(payload.typeSnapshots || {}).forEach(updateRecordNo);
    }
    moved.savedAt = new Date().toISOString();
    delete drafts[sourceKey];
    drafts[targetKey] = moved;
    this.storage.set(KEYS.drafts, drafts);
    return clone(moved);
  }

  loadDraft(recordNo) {
    const drafts = this.readObjectStore(KEYS.drafts, "本地草稿容器", "INVALID_DRAFT_STORE");
    return clone(Object.prototype.hasOwnProperty.call(drafts, recordNo) ? drafts[recordNo] : null);
  }

  latestDraft(type) {
    const savedRecordNos = new Set(this.allRecords().map((record) => record.recordNo));
    const drafts = this.readObjectStore(KEYS.drafts, "本地草稿容器", "INVALID_DRAFT_STORE");
    const matches = Object.values(drafts)
      .map((draft) => {
        if (!draft || !draft.value) return null;
        return draft.value.record
          ? draft
          : { ...draft, value: { record: draft.value } };
      })
      .filter(Boolean)
      .filter((draft) => draft.value.record.type === type)
      .filter((draft) => !savedRecordNos.has(draft.value.record.recordNo))
      .sort((left, right) => new Date(right.savedAt) - new Date(left.savedAt));
    return clone(matches[0] || null);
  }

  referencedMediaPaths() {
    const paths = new Set();
    const collect = (record) => {
      if (!record || typeof record !== "object") return;
      if (Array.isArray(record.media)) {
        record.media.forEach((item) => {
          if (!item || typeof item !== "object") return;
          [item.localPath, item.localThumbnailPath].filter(Boolean).forEach((path) => paths.add(path));
        });
      }
      if (record.origin && record.origin.originalContent) {
        collect(record.origin.originalContent);
      }
    };
    this.allRecords().forEach(collect);
    Object.values(this.readObjectStore(KEYS.drafts, "本地草稿容器", "INVALID_DRAFT_STORE"))
      .forEach((draft) => {
        const value = draft && draft.value;
        if (!value || typeof value !== "object") return;
        collect(value.record || value);
        Object.values(value.typeSnapshots || {}).forEach(collect);
      });
    return paths;
  }

  clearDraft(recordNo) {
    const drafts = this.readObjectStore(KEYS.drafts, "本地草稿容器", "INVALID_DRAFT_STORE");
    if (!Object.prototype.hasOwnProperty.call(drafts, recordNo)) return;
    delete drafts[recordNo];
    this.storage.set(KEYS.drafts, drafts);
  }

  convertIdea(recordNo, targetType, now = new Date()) {
    const record = this.get(recordNo);
    const converted = convertIdeaRecord(record, targetType, now);
    return this.save(converted, { now, allowTypeChange: true });
  }
}

module.exports = {
  KEYS,
  memoryStorage,
  wxStorage,
  LocalRepository,
};
