function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function getByPath(source, path) {
  return String(path || "")
    .split(".")
    .filter(Boolean)
    .reduce((value, key) => (value == null ? undefined : value[key]), source);
}

function setByPath(source, path, value) {
  const keys = String(path || "").split(".").filter(Boolean);
  if (!keys.length) return source;
  let cursor = source;
  keys.forEach((key, index) => {
    if (index === keys.length - 1) {
      cursor[key] = value;
      return;
    }
    if (!cursor[key] || typeof cursor[key] !== "object" || Array.isArray(cursor[key])) {
      cursor[key] = {};
    }
    cursor = cursor[key];
  });
  return source;
}

function mergeDefaults(defaults, value) {
  if (Array.isArray(defaults)) return Array.isArray(value) ? clone(value) : clone(defaults);
  if (!defaults || typeof defaults !== "object") {
    return value === undefined || value === null ? defaults : value;
  }
  const result = {};
  const candidate = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  Object.keys(defaults).forEach((key) => {
    result[key] = mergeDefaults(defaults[key], candidate[key]);
  });
  Object.keys(candidate).forEach((key) => {
    if (!(key in result)) result[key] = clone(candidate[key]);
  });
  return result;
}

module.exports = {
  clone,
  getByPath,
  setByPath,
  mergeDefaults,
};

