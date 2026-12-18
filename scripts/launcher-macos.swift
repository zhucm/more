import AppKit

private struct LaunchError: LocalizedError {
    let message: String
    var errorDescription: String? { message }

    init(_ message: String) {
        self.message = message
    }
}

private func isInstalled(_ app: URL) -> Bool {
    FileManager.default.isExecutableFile(atPath: app.appendingPathComponent("Contents/MacOS/more").path)
}

private func unpackedSize(of archive: URL) throws -> Double {
    let zipinfo = Process()
    let output = Pipe()
    zipinfo.executableURL = URL(fileURLWithPath: "/usr/bin/unzip")
    zipinfo.arguments = ["-Z", "-t", archive.path]
    zipinfo.environment = ProcessInfo.processInfo.environment.merging(["LC_ALL": "C"]) { _, value in value }
    zipinfo.standardOutput = output
    try zipinfo.run()
    let data = output.fileHandleForReading.readDataToEndOfFile()
    zipinfo.waitUntilExit()
    let summary = String(decoding: data, as: UTF8.self)
    guard zipinfo.terminationStatus == 0,
          let range = summary.range(of: #"[0-9]+(?= bytes uncompressed)"#, options: .regularExpression),
          let size = Double(summary[range]), size > 0 else {
        throw LaunchError("无法读取核心压缩包，请检查 ZIP 是否完整。")
    }
    return size
}

private func install(_ app: URL, from archive: URL, reportProgress: (Int) -> Void) throws {
    let files = FileManager.default
    guard files.fileExists(atPath: archive.path) else {
        throw LaunchError("请将 \(archive.lastPathComponent) 与启动器放在同一目录。")
    }

    let total = try unpackedSize(of: archive)
    let installDirectory = app.deletingLastPathComponent()
    let staging = installDirectory.appendingPathComponent(".extract-\(UUID().uuidString)")
    try files.createDirectory(at: staging, withIntermediateDirectories: true)
    defer { try? files.removeItem(at: staging) }

    let ditto = Process()
    ditto.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
    ditto.arguments = ["-x", "-k", archive.path, staging.path]
    try ditto.run()
    var lastPercent = 0
    let keys: Set<URLResourceKey> = [.isRegularFileKey, .fileSizeKey]
    while ditto.isRunning {
        Thread.sleep(forTimeInterval: 0.1)
        let entries = files.enumerator(at: staging, includingPropertiesForKeys: Array(keys))
        var written = 0
        while let item = entries?.nextObject() as? URL {
            if let values = try? item.resourceValues(forKeys: keys), values.isRegularFile == true {
                written += values.fileSize ?? 0
            }
        }
        let percent = min(99, Int(Double(written) / total * 100))
        if percent > lastPercent {
            lastPercent = percent
            reportProgress(percent)
        }
    }
    ditto.waitUntilExit()

    let extractedApp = staging.appendingPathComponent("more.app")
    guard ditto.terminationStatus == 0, isInstalled(extractedApp) else {
        throw LaunchError("核心压缩包解压失败，请检查 ZIP 是否完整。")
    }
    do {
        try files.moveItem(at: extractedApp, to: app)
    } catch {
        if !isInstalled(app) { throw error }
    }
    reportProgress(100)
}

private final class Launcher: NSObject, NSApplicationDelegate {
    private let window = NSWindow(
        contentRect: NSRect(x: 0, y: 0, width: 440, height: 236),
        styleMask: .borderless, backing: .buffered, defer: false
    )
    private let progress = NSView(frame: NSRect(x: 38, y: 53, width: 364, height: 12))
    private let progressFill = NSView()
    private let status = NSTextField(labelWithString: "正在解压核心文件…")
    private let percentage = NSTextField(labelWithString: "0%")
    private let accentColor = NSColor(srgbRed: 53/255, green: 224/255, blue: 111/255, alpha: 1)

    func applicationDidFinishLaunching(_ notification: Notification) {
        guard let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String else {
            fail(LaunchError("启动器缺少版本号。"))
            return
        }
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let app = support.appendingPathComponent("MORE/\(version)/more.app")
        showSplash()
        if isInstalled(app) {
            status.stringValue = "正在启动工作台…"
            for step in 1...10 {
                DispatchQueue.main.asyncAfter(deadline: .now() + Double(step) * 0.05) {
                    self.updateProgress(step * 10)
                    if step == 10 {
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { self.open(app) }
                    }
                }
            }
            return
        }

        let archive = Bundle.main.bundleURL.deletingLastPathComponent()
            .appendingPathComponent("core-\(version)-mac-x64.zip")
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                try install(app, from: archive) { percent in
                    DispatchQueue.main.async {
                        self.updateProgress(percent)
                        if percent == 100 { self.status.stringValue = "解压完成，正在启动…" }
                    }
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { self.open(app) }
            } catch {
                DispatchQueue.main.async { self.fail(error) }
            }
        }
    }

    private func updateProgress(_ percent: Int) {
        progressFill.frame.size.width = progress.bounds.width * CGFloat(percent) / 100
        percentage.stringValue = "\(percent)%"
    }

    private func showSplash() {
        window.title = "MORE"
        window.appearance = NSAppearance(named: .darkAqua)
        window.center()
        let content = window.contentView!
        content.wantsLayer = true
        content.layer?.backgroundColor = NSColor(srgbRed: 17/255, green: 20/255, blue: 25/255, alpha: 1).cgColor
        content.layer?.borderColor = NSColor(srgbRed: 42/255, green: 48/255, blue: 57/255, alpha: 1).cgColor
        content.layer?.borderWidth = 1

        // AppKit frames are measured from the bottom of the splash.
        let accent = NSView(frame: NSRect(x: 0, y: 233, width: 440, height: 3))
        accent.wantsLayer = true
        accent.layer?.backgroundColor = accentColor.cgColor
        content.addSubview(accent)

        for (index, letter) in ["M", "O", "R", "E"].enumerated() {
            let image = NSImageView(frame: NSRect(x: 76 + index * 72, y: 134, width: 72, height: 66))
            image.image = Bundle.main.image(forResource: NSImage.Name(letter))
            image.imageScaling = .scaleProportionallyUpOrDown
            content.addSubview(image)
        }

        let textColor = NSColor(srgbRed: 161/255, green: 173/255, blue: 188/255, alpha: 1)
        status.frame = NSRect(x: 38, y: 79, width: 364, height: 24)
        status.font = .systemFont(ofSize: 14)
        status.textColor = textColor
        progress.wantsLayer = true
        progress.layer?.backgroundColor = NSColor(srgbRed: 42/255, green: 48/255, blue: 57/255, alpha: 1).cgColor
        progressFill.frame.size.height = progress.bounds.height
        progressFill.wantsLayer = true
        progressFill.layer?.backgroundColor = accentColor.cgColor
        progress.addSubview(progressFill)
        percentage.frame = NSRect(x: 38, y: 22, width: 364, height: 22)
        percentage.alignment = .center
        percentage.font = .monospacedDigitSystemFont(ofSize: 12, weight: .regular)
        percentage.textColor = textColor
        for view in [status, progress, percentage] as [NSView] { content.addSubview(view) }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func open(_ app: URL) {
        NSWorkspace.shared.openApplication(at: app, configuration: NSWorkspace.OpenConfiguration()) { _, error in
            DispatchQueue.main.async {
                if let error = error {
                    self.fail(error)
                } else {
                    NSApp.terminate(nil)
                }
            }
        }
    }

    private func fail(_ error: Error) {
        NSApp.activate(ignoringOtherApps: true)
        let alert = NSAlert(error: error)
        alert.messageText = "MORE 启动失败"
        alert.informativeText = error.localizedDescription
        alert.runModal()
        NSApp.terminate(nil)
    }
}

let app = NSApplication.shared
private let launcher = Launcher()
app.setActivationPolicy(.regular)
app.delegate = launcher
app.run()
