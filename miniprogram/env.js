const defaults = {
  DEMO_MODE: true,
  CLOUD_ENABLED: false,
  CLOUD_ENV_ID: "",
  TRANSCRIBE_PROVIDER: "",
  ESTIMATOR_AI_ENABLED: false,
};

let privateEnv = {};
try {
  privateEnv = require("./env.private");
} catch (error) {
  if (error && error.code !== "MODULE_NOT_FOUND") throw error;
}

module.exports = {
  ...defaults,
  ...privateEnv,
};
