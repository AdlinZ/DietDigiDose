/* global module, require */

// Backport a single scene for the Expo 54 Swift template. Remove this bridge
// when DDD adopts an Expo template with native scene lifecycle support.
const sceneClass = 'DDDSceneDelegate';
const oldStart = `#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif`;

const scene = `
@objc(DDDSceneDelegate)
final class DDDSceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  private var app: AppDelegate? { UIApplication.shared.delegate as? AppDelegate }

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
             options: UIScene.ConnectionOptions) {
    guard let windowScene = scene as? UIWindowScene, let app,
          let factory = app.reactNativeFactory else { return }
    let window = UIWindow(windowScene: windowScene)
    self.window = window
    app.window = window

    // Set the initial URL before React loads and Expo Router reads it.
    var launchOptions = app.sceneLaunchOptions ?? [:]
    if let context = options.urlContexts.first {
      launchOptions[.url] = context.url
      open(context)
    } else if let activity = options.userActivities.first(where: { $0.webpageURL != nil }) {
      launchOptions[.userActivityDictionary] = [
        UIApplication.LaunchOptionsKey.userActivityType.rawValue: activity.activityType,
        "UIApplicationLaunchOptionsUserActivityKey": activity,
      ]
      self.scene(scene, continue: activity)
    }
    factory.startReactNative(withModuleName: "main", in: window, launchOptions: launchOptions)
  }

  private func open(_ context: UIOpenURLContext) {
    var options: [UIApplication.OpenURLOptionsKey: Any] = [.openInPlace: context.options.openInPlace]
    options[.sourceApplication] = context.options.sourceApplication
    options[.annotation] = context.options.annotation
    _ = app?.application(UIApplication.shared, open: context.url, options: options)
  }

  func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
    contexts.forEach(open)
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    _ = app?.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
  }

  // Expo 54 subscribers handle these application callbacks; DDD is single-scene.
  func sceneDidBecomeActive(_ scene: UIScene) { app?.applicationDidBecomeActive(UIApplication.shared) }
  func sceneWillResignActive(_ scene: UIScene) { app?.applicationWillResignActive(UIApplication.shared) }
  func sceneWillEnterForeground(_ scene: UIScene) { app?.applicationWillEnterForeground(UIApplication.shared) }
  func sceneDidEnterBackground(_ scene: UIScene) { app?.applicationDidEnterBackground(UIApplication.shared) }
}
`;

function migrateAppDelegate(source) {
  if (source.includes(`@objc(${sceneClass})`)) return source;
  source = source.replace(/\r\n/g, '\n');
  const window = '  var window: UIWindow?';
  if (source.split(oldStart).length !== 2 || source.split(window).length !== 2) {
    throw new Error('iOS scene bridge expected the Expo 54 Swift AppDelegate template; review before prebuild.');
  }
  return source
    .replace(window, `${window}\n  fileprivate var sceneLaunchOptions: [UIApplication.LaunchOptionsKey: Any]?`)
    .replace(oldStart, '    sceneLaunchOptions = launchOptions')
    .trimEnd() + '\n' + scene;
}

function setSceneManifest(plist) {
  const role = 'UIWindowSceneSessionRoleApplication';
  const manifest = plist.UIApplicationSceneManifest || {};
  const configs = manifest.UISceneConfigurations || {};
  const existing = configs[role];
  if (existing && (existing.length !== 1 || existing[0].UISceneDelegateClassName !== sceneClass)) {
    throw new Error('iOS scene configuration already exists; review this Expo 54 bridge before prebuild.');
  }
  return {
    ...plist,
    UIApplicationSceneManifest: {
      ...manifest,
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        ...configs,
        [role]: [{ UISceneConfigurationName: 'Default Configuration', UISceneDelegateClassName: sceneClass }],
      },
    },
  };
}

module.exports = function withIosSceneLifecycle(config) {
  const { withAppDelegate, withInfoPlist } = require('expo/config-plugins');
  config = withInfoPlist(config, (result) => {
    result.modResults = setSceneManifest(result.modResults);
    return result;
  });
  return withAppDelegate(config, (result) => {
    if (result.modResults.language !== 'swift') throw new Error('The iOS scene bridge requires a Swift AppDelegate.');
    result.modResults.contents = migrateAppDelegate(result.modResults.contents);
    return result;
  });
};
module.exports.migrateAppDelegate = migrateAppDelegate;
module.exports.setSceneManifest = setSceneManifest;
