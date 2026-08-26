const { clone } = require("./value-utils");

function text(value) {
  return String(value == null ? "" : value).toLowerCase();
}

function nestedText(value) {
  if (Array.isArray(value)) return value.map(nestedText).join(" ");
  if (value && typeof value === "object") return Object.values(value).map(nestedText).join(" ");
  return text(value);
}

function searchableText(record) {
  const mediaText = (Array.isArray(record.media) ? record.media : [])
    .filter((item) => item && typeof item === "object")
    .map((item) => `${item.caption || ""} ${item.transcript || ""}`)
    .join(" ");
  const tags = Array.isArray(record.tags) ? record.tags : [];
  const questions = Array.isArray(record.questions) ? record.questions : [];
  return [
    record.recordNo,
    record.title,
    record.facts,
    record.judgement,
    record.location && record.location.name,
    record.location && record.location.address,
    ...tags,
    ...questions,
    mediaText,
    nestedText(record.classification),
    nestedText(record.storeSnapshot),
    nestedText(record[record.type]),
  ].map(text).join(" ");
}

function dateValue(value) {
  const result = new Date(value || 0).getTime();
  return Number.isFinite(result) ? result : 0;
}

function matches(record, filters = {}) {
  if (filters.deletedOnly) {
    if (!record.deletedAt) return false;
  }
  if (!filters.includeDeleted && record.deletedAt) return false;
  if (filters.types && filters.types.length && !filters.types.includes(record.type)) return false;
  if (filters.statuses && filters.statuses.length && !filters.statuses.includes(record.status)) return false;
  const classification = record.classification || {};
  if (
    filters.majorCategories
    && filters.majorCategories.length
    && !filters.majorCategories.includes(classification.majorCategory)
  ) return false;
  if (
    filters.minorCategories
    && filters.minorCategories.length
    && !filters.minorCategories.includes(classification.minorCategory)
  ) return false;
  if (
    filters.venueTypes
    && filters.venueTypes.length
    && !filters.venueTypes.includes(classification.venueType)
  ) return false;
  if (
    filters.floorLevels
    && filters.floorLevels.length
    && !filters.floorLevels.includes(classification.floorLevel)
  ) return false;
  if (filters.tags && filters.tags.length) {
    const tags = Array.isArray(record.tags) ? record.tags : [];
    if (!filters.tags.every((tag) => tags.includes(tag))) return false;
  }
  const observed = dateValue(record.observedAt);
  if ((filters.startAt || filters.endAt) && !Number.isFinite(new Date(record.observedAt).getTime())) return false;
  if (filters.startAt && observed < dateValue(filters.startAt)) return false;
  if (filters.endAt && observed > dateValue(filters.endAt)) return false;
  if (filters.location) {
    const location = [
      record.location && record.location.name,
      record.location && record.location.address,
      classification.storeName,
      classification.venueType,
      classification.floorLevel,
    ].map(text).join(" ");
    if (!location.includes(text(filters.location))) return false;
  }
  if (filters.keyword && !searchableText(record).includes(text(filters.keyword).trim())) return false;
  return true;
}

function filterRecords(records, filters = {}) {
  return clone((records || []).filter((record) => matches(record, filters)))
    .sort((left, right) => dateValue(right.observedAt) - dateValue(left.observedAt));
}

function collectTags(records) {
  const counts = new Map();
  (records || []).forEach((record) => {
    if (record.deletedAt) return;
    (Array.isArray(record.tags) ? record.tags : []).forEach((tag) => {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    });
  });
  return [...counts]
    .map(([label, count]) => ({ label, count }))
    .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, "zh-CN"));
}

module.exports = {
  searchableText,
  matches,
  filterRecords,
  collectTags,
};
