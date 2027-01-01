# #107 · iOS 模拟器构建复验

在独立的干净 checkout 运行。沿用仓库固定的 Node 和 pnpm 版本。需要带 iOS Simulator 的 Xcode 和 CocoaPods 1.16.2。设置 QA_SIMULATOR_UDID 为已启动的专用模拟器编号。首次运行要能读取 npm、Pods 和 React Native 的构建依赖，缓存完整时可为 pnpm 增加 `--offline`。

```sh
pnpm --filter ./client --filter ./server --filter ./packages/contracts install --frozen-lockfile
cd client
pnpm run lint
pnpm exec jest --runInBand --watchman=false --silent

# 确认 127.0.0.1:19417 只连接独立的合成数据服务。
# 以下环境变量只在本地模拟器测试的 shell 中使用，运行上面的测试前不要设置。
export EXPO_PUBLIC_APP_NAME=DDD
export EXPO_PUBLIC_IOS_BUNDLE_IDENTIFIER=com.dietdigidose.app.simqa1230
export EXPO_PUBLIC_BACKEND_BASE_URL=http://127.0.0.1:19417
export EXPO_PUBLIC_ALLOW_INSECURE_HTTP=1
pnpm exec expo prebuild --platform ios --no-install --template ./node_modules/expo/template.tgz
(cd ios && pod install --no-repo-update)
grep AudioStudioModule 'ios/Pods/Target Support Files/Pods-DDD/ExpoModulesProvider.swift'
# 仅写入本次预构建生成的本地环境文件，隔离 Metro 缓存并固定回环地址。
printf '\nexport TMPDIR="%s"\nexport EXPO_PUBLIC_BACKEND_BASE_URL="%s"\n' "$(mktemp -d)" "$EXPO_PUBLIC_BACKEND_BASE_URL" >> ios/.xcode.env.local
xcodebuild -workspace ios/DDD.xcworkspace -scheme DDD -configuration Release \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$PWD/../sim-derived" -jobs 2 ONLY_ACTIVE_ARCH=YES ARCHS=arm64 \
  CODE_SIGN_IDENTITY=- COMPILER_INDEX_STORE_ENABLE=NO DEBUG_INFORMATION_FORMAT=dwarf \
  GCC_GENERATE_DEBUGGING_SYMBOLS=NO 'OTHER_SWIFT_FLAGS=$(inherited) -num-threads 1' build
app="$PWD/../sim-derived/Build/Products/Release-iphonesimulator/DDD.app"
plutil -extract MinimumOSVersion raw "$app/Info.plist"
xcrun vtool -show-build "$app/DDD"
# 隔离联调不用线上更新。为指定专用模拟器安装关闭更新的临时副本，保留构建原件。
test -n "$QA_SIMULATOR_UDID" || exit 1
qa_app="$(mktemp -d)/DDD.app"
cp -R "$app" "$qa_app"
plutil -replace EXUpdatesEnabled -bool NO "$qa_app/Expo.plist"
codesign --force --sign - "$qa_app"
# 检查 Hermes 实际嵌入的回环地址。若不符，停止安装并独立重打 JS 包。
test "$(LC_ALL=C grep -aoE 'http://127[.]0[.]0[.]1:[0-9]+' "$qa_app/main.jsbundle" | sort -u)" = "$EXPO_PUBLIC_BACKEND_BASE_URL" || exit 1
xcrun simctl install "$QA_SIMULATOR_UDID" "$qa_app"
```

- Expo SDK 54 与 React Native 0.81.5 的默认最低版本为 iOS 15.1。现有 pnpm 补丁让 AudioStudio 3.2.1 的 iOS Pod 参与解析，保留 tvOS 及 Android 的原有配置。升级时复查上游 Podspec 和 Swift API 可用性。
- Xcode 27 会拒绝仍指定 9.0、12.0、12.4 或 13.4 的资源包。Expo 插件只对齐低于 React Native 下限且显式指定数值的资源包，不覆盖更高的依赖要求。无需排除音频模块、手改生成目录或给 xcodebuild 传全局部署版本。
- 检查产物的 MinimumOSVersion 和 arm64 模拟器二进制的 minos 都是 15.1。只在隔离模拟器及独立 SQLite 上操作合成账户，核对密码登录切换焦点、备料、缺货改选后重试、待吃餐半份食用。确认只扣一次库存，制作不自动记餐。
- Expo 预构建可能改写 client/package.json。不要提交这些生成变更。回环地址、HTTP 和模拟器标识只用于本地复验。生产候选仍需按正式配置使用 HTTPS、签名及真机验证，尤其是最低支持系统的录音授权和录音回放。
