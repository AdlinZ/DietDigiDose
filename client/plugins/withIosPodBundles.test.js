/* global require, test, expect */
const { alignBundleTargets } = require('./withIosPodBundles');

test('installs the resource bundle adjustment only once and keeps React Native post-install', () => {
  const template = "target 'DDD' do\n  post_install do |installer|\n    react_native_post_install(installer)\n  end\nend\n";
  const result = alignBundleTargets(template);
  expect(alignBundleTargets(result)).toBe(result);
  expect(result).toContain('react_native_post_install(installer)');
  expect(result).toContain('Gem::Version.new(min_ios_version_supported)');
  expect(result).toContain("target.respond_to?(:product_type) && target.product_type == 'com.apple.product-type.bundle'");
  expect(result).toContain('Gem::Version.new(current.to_s) < ios_floor');
});

test('an unexpected Expo template cannot silently skip the adjustment', () => {
  expect(() => alignBundleTargets("target 'DDD' do\nend")).toThrow('post_install');
});

test('the installed audio module stays eligible for autolinking at the app deployment target', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const studio = path.dirname(require.resolve('@siteed/audio-studio/package.json'));
  const spec = fs.readFileSync(path.join(studio, 'ios/AudioStudio.podspec'), 'utf8');
  const modules = JSON.parse(fs.readFileSync(path.join(studio, 'expo-module.config.json'), 'utf8'));
  expect(modules.ios.modules).toContain('AudioStudioModule');
  expect(spec).toMatch(/:ios\s*=>\s*['"]15\.1['"]/);
});
