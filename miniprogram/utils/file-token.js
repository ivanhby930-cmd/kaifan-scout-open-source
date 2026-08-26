const TOKEN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/;

function isSafeFileToken(value) {
  return TOKEN_PATTERN.test(String(value || ""));
}

function safeFileToken(value, fallback = "file") {
  const source = String(value || "");
  if (isSafeFileToken(source)) return source;
  const cleaned = source
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 96);
  return isSafeFileToken(cleaned) ? cleaned : fallback;
}

function assertSafeFileToken(value, label = "文件标识") {
  if (isSafeFileToken(value)) return String(value);
  const error = new Error(`${label}无效，已停止文件写入`);
  error.code = "UNSAFE_FILE_TOKEN";
  throw error;
}

module.exports = {
  isSafeFileToken,
  safeFileToken,
  assertSafeFileToken,
};
