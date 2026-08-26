const env = require("../env");
const { LocalRepository } = require("./local-repository");
const { CloudRepository } = require("./cloud-repository");

let instance;

function repository() {
  if (instance) return instance;
  instance = env.DEMO_MODE
    ? new LocalRepository({ demoMode: true })
    : new CloudRepository(env);
  return instance;
}

module.exports = {
  repository,
};
