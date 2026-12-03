// Keeps the Gradle build within the memory of EAS's default Android worker.
// Native C++ libraries (Skia, Reanimated, expo-modules-core) compiled in parallel were getting OOM-killed.
const { withGradleProperties } = require('expo/config-plugins')

const PROPS = {
  'org.gradle.parallel': 'false',
  'org.gradle.workers.max': '2',
  'org.gradle.jvmargs': '-Xmx2g -XX:MaxMetaspaceSize=512m -XX:+UseSerialGC',
  'kotlin.daemon.jvmargs': '-Xmx1g',
}

module.exports = function withLowMemoryGradle(config) {
  return withGradleProperties(config, (cfg) => {
    cfg.modResults = cfg.modResults.filter((item) => !(item.type === 'property' && item.key in PROPS))
    for (const [key, value] of Object.entries(PROPS)) cfg.modResults.push({ type: 'property', key, value })
    return cfg
  })
}
