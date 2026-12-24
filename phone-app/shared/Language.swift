import Foundation

/// The mobile clients and host use the same catalog. Only presentation text
/// is localized. Command identifiers and saved pairing records stay unchanged.
enum AppLanguage {
    static let key="appLanguage"
    static let choices=["system","zh","en"]
    static var selection:String {UserDefaults.standard.string(forKey:key) ?? "system"}
    static var english:Bool {
        switch selection {
        case "zh": return false
        case "en": return true
        default: return Locale.preferredLanguages.first?.hasPrefix("zh") != true
        }
    }
    static func choose(_ language:String) {
        guard choices.contains(language) else {return}
        UserDefaults.standard.set(language,forKey:key)
    }
    static let catalog:[String:String] = {
        guard let url=Bundle.main.url(forResource:"English",withExtension:"json",subdirectory:"guide"),
              let data=try? Data(contentsOf:url),
              let values=try? JSONDecoder().decode([String:String].self,from:data) else {return [:]}
        return values
    }()
    static func text(_ source:String,english:Bool) -> String {
        guard english else {return source}
        if let translated=catalog[source] {return translated}
        // The helper includes the actual port and local address in some errors.
        if source.hasPrefix("Tailscale 的 "),source.hasSuffix(" 端口正在使用。请确认没有重复启动主机。"),
           let port=source.split(separator:" ").compactMap({Int($0)}).first {
            return "Tailscale port \(port) is in use. Check for another host."
        }
        if source.hasPrefix("未检测到 "),source.contains("。请检查安装") {
            return "Audio driver unavailable. Check the installation and refresh the audio service."
        }
        if source.hasPrefix("请用 --lan") {
            return "Select an active local network interface on this Mac and try again."
        }
        return source
    }
}

func tr(_ source:String) -> String {
    AppLanguage.text(source,english:AppLanguage.english)
}

/// Resolve messages from both native clients and the Mac helper. Destinations
/// are local, stable guide topic IDs, independent of the current UI locale.
enum GuideRoute {
    private static let index:[String:String] = {
        guard let url=Bundle.main.url(forResource:"Issues",withExtension:"json",subdirectory:"guide"),
              let data=try? Data(contentsOf:url),
              let topics=try? JSONDecoder().decode([String:[String]].self,from:data) else {return [:]}
        var routes=[String:String]()
        for (topic,keys) in topics {
            for key in keys {
                routes[key]=topic
                if let english=AppLanguage.catalog[key] {routes[english]=topic}
            }
        }
        return routes
    }()

    static func topic(_ message:String) -> String? {
        if let topic=index[message] {return topic}
        if message.hasPrefix("Tailscale 的 ") || message.hasPrefix("Tailscale port ") {return "port"}
        if message.hasPrefix(tr("打开系统设置，选择")) {
            for (path,key) in [("网络 → 防火墙 → 选项","firewall"),("通用 → 共享","sharing"),
                               ("声音 → 输入","sound"),("隐私与安全性 → 本地网络","local"),
                               ("隐私与安全性 → 辅助功能","access"),("隐私与安全性 → 屏幕与系统音频录制","screen")] {
                if message.hasSuffix(tr(path)) {return key}
            }
        }
        if message.hasPrefix("请用 --lan") || message.hasPrefix("Select an active local network") {return "local"}
        if message.hasPrefix("未检测到 ") || message.hasPrefix("Audio driver unavailable") {return "driver"}
        if message.hasPrefix(tr("已关闭登录会话。")) {return "login"}
        return nil
    }
}
