// What the web view is told on each phone. Those of the iPhone go to the iPhone alone: there, its library puts some of them
// into another form before handing them over. Android's hands them over as they come, and its own code takes a number for
// `decelerationRate` and a list for `dataDetectorTypes`: with a word in their place, the app closes as soon as it opens.
// test/ventana.test.mjs compares both with what the library's own code takes.
export const IPHONE = {
  contentInsetAdjustmentBehavior: "never", automaticallyAdjustContentInsets: false, allowsBackForwardNavigationGestures: true, bounces: true,
  allowsInlineMediaPlayback: true, allowsLinkPreview: false, dataDetectorTypes: "none", decelerationRate: "normal",
  keyboardDisplayRequiresUserAction: false, hideKeyboardAccessoryView: false,
} as const;
export const ANDROID = { overScrollMode: "never", allowFileAccess: false, mixedContentMode: "never", setBuiltInZoomControls: false, textZoom: 100 } as const;
