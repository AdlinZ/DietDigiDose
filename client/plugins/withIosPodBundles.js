/* global module, require */

// Xcode 27 rejects legacy deployment targets on resource bundles too.
// React Native aligns the library targets, but skips these bundles.
const marker = '# DDD: align iOS pod resource bundles';
function alignBundleTargets(source) {
  if (source.includes(marker)) return source;
  const hook = /^([ \t]*)post_install do \|installer\|[ \t]*$/m;
  if (!hook.test(source)) throw new Error('Expected the Expo iOS post_install hook');
  return source.replace(hook, (line, indent) => {
    const block = `${marker}
ios_floor = Gem::Version.new(min_ios_version_supported)
installer.pods_project.targets.each do |target|
  next unless target.respond_to?(:product_type) && target.product_type == 'com.apple.product-type.bundle'
  target.build_configurations.each do |config|
    current = config.build_settings['IPHONEOS_DEPLOYMENT_TARGET']
    next unless current && Gem::Version.correct?(current.to_s)
    if Gem::Version.new(current.to_s) < ios_floor
      config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = ios_floor.to_s
    end
  end
end`;
    return [line, ...block.split('\n').map(row => indent + '  ' + row)].join('\n');
  });
}

module.exports = config => require('expo/config-plugins').withPodfile(config, mod => {
  mod.modResults.contents = alignBundleTargets(mod.modResults.contents);
  return mod;
});
module.exports.alignBundleTargets = alignBundleTargets;
