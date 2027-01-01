/* global module, require */
const { URL } = require('node:url');

function parseDownloadOrigins(value = '') {
  if (!value.trim()) return [];
  return [...new Set(value.split(',').map((item) => item.trim()).map((item) => {
    // Check the original input before URL normalizes paths like /folder/..
    if (!/^https:\/\/[^/?#@\\\s]+\/?$/i.test(item) || !URL.canParse(item)) {
      throw new Error('EXPO_PUBLIC_APK_DOWNLOAD_ORIGINS must contain comma-separated HTTPS origins, without paths or credentials');
    }
    return new URL(item).origin;
  }))];
}

function channelForProfile(profile) {
  if (['preview', 'china-preview', 'global-preview'].includes(profile)) return 'preview';
  if (profile === 'candidate') return 'candidate';
  if (['production', 'china-production', 'global-production'].includes(profile)) return 'production';
  return '';
}

function withApkUpdates(config, { channel, origins, snapshot }) {
  const { withAndroidManifest, AndroidConfig } = require('expo/config-plugins');
  return withAndroidManifest(config, (result) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(result.modResults);
    for (const [name, value] of Object.entries({ channel, origins: origins.join(','), snapshot })) {
      AndroidConfig.Manifest.addMetaDataItemToMainApplication(application, `com.dietdigidose.updates.${name}`, value);
    }
    return result;
  });
}

module.exports = withApkUpdates;
module.exports.parseDownloadOrigins = parseDownloadOrigins;
module.exports.channelForProfile = channelForProfile;
