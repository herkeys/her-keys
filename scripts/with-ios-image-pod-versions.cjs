const { withPodfile } = require('@expo/config-plugins');

module.exports = (config) => withPodfile(config, (config) => {
  // Match Expo SDK 57's SwiftPM pins when its image manipulator is built by CocoaPods.
  const contents = config.modResults.contents;
  const anchor = /^([ \t]*)use_expo_modules![ \t]*$/gm;
  if ([...contents.matchAll(anchor)].length !== 1) {
    throw new Error('Expected one Expo modules declaration in the generated iOS Podfile');
  }
  config.modResults.contents = contents.replace(anchor, (line, indent) => [
    line,
    indent + "pod 'SDWebImage', '5.21.1'",
    indent + "pod 'SDWebImageWebPCoder', '0.14.6'",
  ].join('\n'));
  return config;
});
