const { RECORD_TYPES, STATUSES } = require("../domain/record-schema");

const TYPE_MAP = Object.fromEntries(RECORD_TYPES.map((item) => [item.value, item]));
const STATUS_MAP = Object.fromEntries(STATUSES.map((item) => [item.value, item.label]));

function formatDate(value, withTime = false) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "时间待补";
  const dateText = `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, "0")}.${String(date.getDate()).padStart(2, "0")}`;
  if (!withTime) return dateText;
  return `${dateText} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function recordCard(record) {
  const type = TYPE_MAP[record.type] || { label: record.type, shortLabel: record.type, code: "录" };
  const media = Array.isArray(record.media) ? record.media : [];
  const classification = record.classification || {};
  const categoryText = [
    classification.majorCategory,
    classification.minorCategory,
  ].filter(Boolean).join(" › ") || "品类待补";
  const venueText = [
    classification.venueType,
    classification.floorLevel,
  ].filter(Boolean).join(" · ") || "位置待补";
  const thumbnail = media.find((item) => {
    if (!item || typeof item !== "object") return false;
    const source = item.localThumbnailPath || item.localPath || "";
    return item.kind === "image" && source && !String(source).startsWith("sample://");
  });
  return {
    recordNo: record.recordNo,
    type: record.type,
    status: record.status,
    title: record.title,
    storeName: classification.storeName || "",
    majorCategory: classification.majorCategory || "",
    minorCategory: classification.minorCategory || "",
    venueType: classification.venueType || "",
    floorLevel: classification.floorLevel || "",
    categoryText,
    venueText,
    classificationText: `${categoryText} · ${venueText}`,
    facts: record.facts,
    judgement: record.judgement,
    tags: Array.isArray(record.tags) ? record.tags : [],
    deletedAt: record.deletedAt || null,
    typeLabel: type.shortLabel,
    typeLongLabel: type.label,
    typeCode: type.code,
    typeClass: `type-${record.type}`,
    statusLabel: STATUS_MAP[record.status] || record.status,
    observedText: formatDate(record.observedAt, true),
    locationText: (record.location && (record.location.name || record.location.address)) || "地点待补",
    imageCount: media.filter((item) => item && item.kind === "image").length,
    audioCount: media.filter((item) => item && item.kind === "audio").length,
    questionCount: Array.isArray(record.questions) ? record.questions.length : 0,
    thumbnailPath: thumbnail ? thumbnail.localThumbnailPath || thumbnail.localPath : "",
  };
}

function displayValue(value) {
  if (Array.isArray(value)) {
    if (!value.length) return "";
    return value.map((item) => typeof item === "object" ? JSON.stringify(item) : String(item)).join("；");
  }
  if (value && typeof value === "object") {
    return Object.entries(value)
      .filter(([, item]) => item !== "" && item !== null && item !== undefined)
      .map(([key, item]) => `${key}: ${Array.isArray(item) ? item.join("、") : item}`)
      .join("；");
  }
  return String(value == null ? "" : value);
}

module.exports = {
  TYPE_MAP,
  STATUS_MAP,
  formatDate,
  recordCard,
  displayValue,
};
