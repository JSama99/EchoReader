# EchoReader website integration

The current EchoReader source is the public repository https://github.com/JSama99/EchoReader, inspected at `917858cac238fa6e5f624eda5ff1c71011b40eff` on 2026-11-28. It is a separate Expo/React Native app targeting iOS and Android. The app repository describes a free reader and complete free Prologue and Chapter One; those claims and its recorded tests have not been independently validated in this website workspace. The owner states that the app is built but is not yet in the app stores.

## Website download links

The EchoReader area identifies the app as free and lists both stores as coming soon. The browser-based Prologue remains available. `src/content/echoreader-downloads.ts` holds the two official listing URLs; both are intentionally null. Once the owner provides the actual published listings, replace each null with its HTTPS URL. The website only renders a link for the expected exact official store hostname; no placeholder links or fake store badges are used. Test the links, run the site checks, and publish to protected staging under the existing deployment approval process before making any public changes.

## App release and account integration

The app repository's release notes say physical iOS/Android testing, privacy information and store setup remain open. Its backend is described as undeployed and its commerce provider is sandbox-only. Do not imply that accounts, cross-device reading-position sync, payments or purchases are connected. The mobile package identifies the app as `com.talonsight.echoreader` on both platforms, but a package identifier is not an actual store listing. No listing URLs or release date were verified.

A deeper connection between website and app is a separate integration: verify actual app routing and universal links, map website and reader publication IDs, agree reading-position and account behavior, and validate access on the server. Preserve the free app and existing web readers, and keep this site's local demonstration Embers separate until a verified service exists.

## EchoReader-inspired web reading

The Prologue and Chapter One web readers offer Scroll, Pages, and panel-by-panel Sigil View, with reading-width and background controls. The existing browser-local page position is retained; panel position and settings are not synced to the native app or between devices. The website continues to use its existing publication images and page-level draft text alternatives.

Sigil View uses the numeric panel rectangles authored in the EchoReader source at the commit above: 32 Prologue panels and 83 Chapter One panels. Chapter One source artwork matched the website files byte for byte. The Prologue uses web-optimized images with matching dimensions, rather than the native app's PNGs. Panel framing and draft text alternatives still need creator and human screen-reader review, especially against the web-optimized Prologue artwork. These modes do not imply native app feature parity, offline reading, or account synchronization.
