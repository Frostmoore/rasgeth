import Flutter
import NetworkExtension
import UIKit
import UniformTypeIdentifiers

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    if let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "RGSetupWifi") {
      SetupWifi.register(messenger: registrar.messenger())
    }
    if let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "RGNodeFolders") {
      NodeFolders.register(messenger: registrar.messenger())
    }
  }
}

/// The first start from the app (G40.8): Rasgeth OS's temporary network, Rasgeth-Setup-XXXX,
/// joined with NEHotspotConfiguration (the Hotspot Configuration entitlement). With the prefix
/// the system asks the person and joins the strongest match; `joinOnce` keeps the network only
/// while the app is in the foreground, and iOS keeps the phone's own connection for the rest.
enum SetupWifi {
  static let prefix = "Rasgeth-Setup-"
  private static var channel: FlutterMethodChannel?
  private static var joined: String?

  static func register(messenger: FlutterBinaryMessenger) {
    let ch = FlutterMethodChannel(name: "rgcompanion/setup_wifi", binaryMessenger: messenger)
    ch.setMethodCallHandler { call, result in
      switch call.method {
      case "join":
        join(call.arguments as? [String: Any] ?? [:], result)
      case "leave":
        leave()
        result(nil)
      default:
        result(FlutterMethodNotImplemented)
      }
    }
    channel = ch
  }

  private static func isSetupSsid(_ s: String) -> Bool {
    s.range(of: "^Rasgeth-Setup-[A-Za-z0-9]{1,16}$", options: .regularExpression) != nil
  }

  private static func answer(_ result: @escaping FlutterResult, _ state: String, ssid: String? = nil, message: String? = nil) {
    var m: [String: Any] = ["state": state]
    if let s = ssid { m["ssid"] = s }
    if let t = message { m["message"] = t }
    DispatchQueue.main.async { result(m) }
  }

  private static func join(_ a: [String: Any], _ result: @escaping FlutterResult) {
    let p = a["prefix"] as? String ?? prefix
    let passphrase = a["passphrase"] as? String ?? ""
    let ssid = a["ssid"] as? String
    // Only the temporary network's own names: nothing else is ever asked for.
    guard p == prefix, ssid == nil || isSetupSsid(ssid!) else {
      answer(result, "failed", message: "bad_name")
      return
    }
    let config: NEHotspotConfiguration
    if let s = ssid {
      config = NEHotspotConfiguration(ssid: s, passphrase: passphrase, isWEP: false)
    } else {
      config = NEHotspotConfiguration(ssidPrefix: p, passphrase: passphrase, isWEP: false)
    }
    config.joinOnce = true
    NEHotspotConfigurationManager.shared.apply(config) { error in
      guard let e = error as NSError? else {
        joined = ssid
        answer(result, "joined", ssid: ssid)
        return
      }
      if e.domain == NEHotspotConfigurationErrorDomain,
         let code = NEHotspotConfigurationError(rawValue: e.code) {
        switch code {
        case .alreadyAssociated:
          answer(result, "joined", ssid: ssid)
        case .userDenied:
          answer(result, "cancelled")
        default:
          answer(result, "failed", message: e.localizedDescription)
        }
        return
      }
      answer(result, "failed", message: e.localizedDescription)
    }
  }

  /// The configuration of the exact network goes; one made with the prefix leaves with the app
  /// (`joinOnce`).
  private static func leave() {
    if let s = joined {
      NEHotspotConfigurationManager.shared.removeConfiguration(forSSID: s)
    }
    joined = nil
  }
}

/// This device as a node (3.19, phase 3): files only. Apple forbids processes and screen control, so
/// the person chooses folders (the system's folder picker) and the app keeps security-scoped
/// bookmarks of them; the node serves only inside those folders and only while the app is open.
/// Every decision is in Dart (lib/node/phone/): this class picks, remembers, resolves, opens the
/// access and hands back real paths. Same channel as Android's: `rgcompanion/node`.
///
/// Untested here (the iOS build happens on the Mac): small on purpose.
final class NodeFolders: NSObject, UIDocumentPickerDelegate {
  static let shared = NodeFolders()
  private static let defaultsKey = "node.folder.bookmarks"

  /// Folders whose security scope is open now, by path.
  private var opened: [String: URL] = [:]
  private var pending: FlutterResult?

  static func register(messenger: FlutterBinaryMessenger) {
    let ch = FlutterMethodChannel(name: "rgcompanion/node", binaryMessenger: messenger)
    ch.setMethodCallHandler { call, result in
      switch call.method {
      case "grants":
        result(["allFiles": false, "accessibility": false, "sdk": 0, "manufacturer": "apple"])
      case "machine":
        result(machineFacts())
      case "folders":
        result(shared.resolveAll())
      case "pickFolder":
        shared.pick(result)
      case "removeFolder":
        let path = (call.arguments as? [String: Any])?["path"] as? String ?? ""
        shared.remove(path)
        result(nil)
      default:
        result(FlutterMethodNotImplemented)
      }
    }
  }

  /// What this iPhone or iPad is, as raw facts (machine.dart puts the words together). Untested here.
  private static func machineFacts() -> [String: Any] {
    var info = utsname()
    uname(&info)
    let identifier = withUnsafePointer(to: &info.machine) {
      $0.withMemoryRebound(to: CChar.self, capacity: 1) { String(cString: $0) }
    }
    let device = UIDevice.current
    var facts: [String: Any] = [
      "model": identifier,
      "systemName": device.systemName,
      "release": device.systemVersion,
      "totalMb": Int(ProcessInfo.processInfo.physicalMemory / (1024 * 1024)),
      "cores": ProcessInfo.processInfo.processorCount,
    ]
    if let attrs = try? FileManager.default.attributesOfFileSystem(forPath: NSHomeDirectory()) {
      if let total = attrs[.systemSize] as? NSNumber { facts["diskTotalBytes"] = total.int64Value }
      if let free = attrs[.systemFreeSize] as? NSNumber { facts["diskFreeBytes"] = free.int64Value }
    }
    let screen = UIScreen.main
    facts["width"] = Int(screen.nativeBounds.width)
    facts["height"] = Int(screen.nativeBounds.height)
    facts["density"] = Double(screen.scale)
    device.isBatteryMonitoringEnabled = true
    if device.batteryLevel >= 0 {
      facts["batteryPercent"] = Int((device.batteryLevel * 100).rounded())
      facts["charging"] = device.batteryState == .charging || device.batteryState == .full
    }
    return facts
  }

  private var bookmarks: [Data] {
    get { UserDefaults.standard.array(forKey: NodeFolders.defaultsKey) as? [Data] ?? [] }
    set { UserDefaults.standard.set(newValue, forKey: NodeFolders.defaultsKey) }
  }

  /// The bookmarks resolved, their access started (kept open while the app runs); a bookmark that
  /// no longer resolves (the folder was deleted) is dropped.
  private func resolveAll() -> [String] {
    var kept: [Data] = []
    var paths: [String] = []
    for data in bookmarks {
      var stale = false
      guard let url = try? URL(resolvingBookmarkData: data, options: [], relativeTo: nil, bookmarkDataIsStale: &stale) else {
        continue
      }
      if opened[url.path] == nil {
        guard url.startAccessingSecurityScopedResource() else { continue }
        opened[url.path] = url
      }
      kept.append(stale ? ((try? url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)) ?? data) : data)
      paths.append(url.path)
    }
    bookmarks = kept
    return paths
  }

  private func pick(_ result: @escaping FlutterResult) {
    guard pending == nil else {
      result(FlutterError(code: "busy", message: "The folder picker is already open", details: nil))
      return
    }
    guard let top = NodeFolders.topController() else {
      result(FlutterError(code: "no_window", message: "No window to show the folder picker", details: nil))
      return
    }
    pending = result
    let picker = UIDocumentPickerViewController(forOpeningContentTypes: [UTType.folder])
    picker.delegate = self
    picker.allowsMultipleSelection = false
    top.present(picker, animated: true)
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    let done = pending
    pending = nil
    guard let url = urls.first, url.startAccessingSecurityScopedResource() else {
      done?(nil)
      return
    }
    do {
      let data = try url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
      if opened[url.path] == nil {
        opened[url.path] = url
        bookmarks = bookmarks + [data]
      } else {
        url.stopAccessingSecurityScopedResource()
      }
      done?(url.path)
    } catch {
      url.stopAccessingSecurityScopedResource()
      done?(FlutterError(code: "bookmark", message: error.localizedDescription, details: nil))
    }
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    let done = pending
    pending = nil
    done?(nil)
  }

  private func remove(_ path: String) {
    var kept: [Data] = []
    for data in bookmarks {
      var stale = false
      if let url = try? URL(resolvingBookmarkData: data, options: [], relativeTo: nil, bookmarkDataIsStale: &stale),
         url.path == path {
        opened[path]?.stopAccessingSecurityScopedResource()
        opened[path] = nil
      } else {
        kept.append(data)
      }
    }
    bookmarks = kept
  }

  private static func topController() -> UIViewController? {
    let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    var top = scene?.windows.first(where: { $0.isKeyWindow })?.rootViewController
    while let presented = top?.presentedViewController { top = presented }
    return top
  }
}
