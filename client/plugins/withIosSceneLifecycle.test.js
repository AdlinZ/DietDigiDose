/* global require, test, expect */
const { migrateAppDelegate, setSceneManifest } = require('./withIosSceneLifecycle');

const expo54 = `import Expo
public class AppDelegate: ExpoAppDelegate {
  var window: UIWindow?

  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    bindReactNativeFactory(factory)

#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
}
`;

test('prebuild moves the sole React start into the scene and preserves linking', () => {
  const migrated = migrateAppDelegate(expo54);
  expect(migrateAppDelegate(expo54.replace(/\n/g, "\r\n"))).toBe(migrated);
  expect(migrateAppDelegate(migrated)).toBe(migrated);
  expect(migrated).toContain('UIWindow(windowScene: windowScene)');
  expect(migrated).not.toContain('UIWindow(frame:');
  expect(migrated.match(/startReactNative\(/g)).toHaveLength(1);
  expect(migrated.indexOf('open(context)')).toBeLessThan(migrated.indexOf('factory.startReactNative'));
  expect(migrated).toContain('continue userActivity:');
  expect(migrated).toContain('applicationDidEnterBackground');
  expect(() => migrateAppDelegate('unexpected template')).toThrow(/Expo 54/);
});

test('scene registration is idempotent and does not overwrite another delegate', () => {
  const result = setSceneManifest({ CustomKey: true });
  expect(setSceneManifest(result)).toEqual(result);
  expect(result).toEqual({
    CustomKey: true,
    UIApplicationSceneManifest: {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [{ UISceneConfigurationName: 'Default Configuration', UISceneDelegateClassName: 'DDDSceneDelegate' }],
      },
    },
  });
  expect(() => setSceneManifest({ UIApplicationSceneManifest: {
    UISceneConfigurations: { UIWindowSceneSessionRoleApplication: [{ UISceneDelegateClassName: 'ExistingDelegate' }] },
  } })).toThrow(/already exists/);
});
