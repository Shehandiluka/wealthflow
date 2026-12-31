# Adds the WealthFlow home-screen widget to the Capacitor iOS project that CI
# generates with `npx cap add ios`. Run from ios/App after the Swift files are
# copied in (see .github/workflows/ios-ipa.yml).
require 'xcodeproj'

project = Xcodeproj::Project.open('App.xcodeproj')
app = project.targets.find { |t| t.name == 'App' } or abort('App target not found')

# 1. App target: WidgetBridge plugin, the view controller that registers it,
#    and the shared App Group helper.
app_group = project.main_group.find_subpath('App', false) or abort('App group not found')
(Dir.children('App').grep(/\.swift\z/) & (Dir.children('../../ios-widget/App') + %w[Shared.swift QuickAdd.swift])).sort.each do |name|
  next if app_group.files.any? { |f| f.path == name }
  app.add_file_references([app_group.new_reference(name)])
end
app.add_system_framework('WidgetKit')
# Privacy manifests (required-reason APIs: UserDefaults for the shared App Group).
unless app_group.files.any? { |f| f.path == 'PrivacyInfo.xcprivacy' }
  app.resources_build_phase.add_file_reference(app_group.new_reference('PrivacyInfo.xcprivacy'))
end

# 2. Widget extension target.
widget = project.new_target(:app_extension, 'WealthFlowWidget', :ios, '14.0', nil, :swift)
group = project.main_group.new_group('WealthFlowWidget', 'WealthFlowWidget')
widget.add_file_references([
  group.new_reference('WealthFlowWidget.swift'),
  group.new_reference('Shared.swift'),
  group.new_reference('QuickAdd.swift'),
])
group.new_reference('Info.plist')
widget.resources_build_phase.add_file_reference(group.new_reference('PrivacyInfo.xcprivacy'))
group.new_reference('WealthFlowWidget.entitlements')
widget.add_system_framework(%w[WidgetKit SwiftUI])

app_settings = app.build_configurations.first.build_settings
widget.build_configurations.each do |config|
  s = config.build_settings
  s['PRODUCT_BUNDLE_IDENTIFIER'] = 'com.swiftlk.wealthflow.widget'
  s['PRODUCT_NAME'] = '$(TARGET_NAME)'
  s['INFOPLIST_FILE'] = 'WealthFlowWidget/Info.plist'
  s['GENERATE_INFOPLIST_FILE'] = 'NO'
  s['SWIFT_VERSION'] = app_settings['SWIFT_VERSION'] || '5.0'
  s['IPHONEOS_DEPLOYMENT_TARGET'] = '14.0'
  s['TARGETED_DEVICE_FAMILY'] = '1,2'
  s['SKIP_INSTALL'] = 'YES'
  s['APPLICATION_EXTENSION_API_ONLY'] = 'YES'
  s['LD_RUNPATH_SEARCH_PATHS'] = ['$(inherited)', '@executable_path/Frameworks', '@executable_path/../../Frameworks']
  s['CODE_SIGN_ENTITLEMENTS'] = 'WealthFlowWidget/WealthFlowWidget.entitlements'
  s['ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME'] = ''
  s['ASSETCATALOG_COMPILER_WIDGET_BACKGROUND_COLOR_NAME'] = ''
end

# 3. Build the widget with the app and embed it in App.app/PlugIns.
app.add_dependency(widget)
embed = app.new_copy_files_build_phase('Embed Foundation Extensions')
embed.symbol_dst_subfolder_spec = :plug_ins
build_file = embed.add_file_reference(widget.product_reference, true)
build_file.settings = { 'ATTRIBUTES' => ['RemoveHeaderOnCopy'] }
# Keep it next to the other copy phases, before CocoaPods' script phases, so
# Xcode doesn't report a build cycle.
app.build_phases.delete(embed)
app.build_phases.insert(app.build_phases.index(app.resources_build_phase) + 1, embed)

project.save
puts 'Widget target added'
